-- pastry-pilot#114: pop-up items ↔ work sessions. Runs on the throwaway CI database
-- (scripts/sql-tests.sh) after the migrations. Everything is rolled back at the end.
begin;
-- CI stub tables are minimal; add only the columns these functions read, inside this transaction.
alter table public.work_sessions add column if not exists name text, add column if not exists status text default 'PLANNED',
  add column if not exists started_at timestamptz, add column if not exists completed_at timestamptz,
  add column if not exists notes text, add column if not exists product_id uuid, add column if not exists product_size_id uuid,
  add column if not exists target_unit_count numeric, add column if not exists scheduled_date date;
alter table public.work_session_formula_versions add column if not exists planner_task_id uuid;
create table if not exists public.work_session_progress(id uuid primary key default gen_random_uuid(), user_id uuid, work_session_id uuid references public.work_sessions on delete cascade, status text);
create table if not exists public.work_session_tasks(id uuid primary key default gen_random_uuid(), user_id uuid, work_session_id uuid references public.work_sessions on delete cascade,
  status text default 'PLANNED', actual_started_at timestamptz, completed_at timestamptz, timers jsonb);
create table if not exists public.stock_movements(id uuid primary key default gen_random_uuid(), user_id uuid, work_session_id uuid references public.work_sessions on delete set null);
create table if not exists public.work_blocks(id uuid primary key default gen_random_uuid(), user_id uuid,
  work_session_formula_version_id uuid references public.work_session_formula_versions on delete cascade, planner_task_id uuid);
create table if not exists public.products(id uuid primary key, user_id uuid);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b2',true);
grant select,insert,update,delete on public.orders,public.work_sessions,public.work_session_progress,public.work_session_tasks,
  public.stock_movements,public.work_blocks,public.work_session_formula_versions,public.order_production_sync_log,public.pilot_settings,public.products,public.cake_sizes to authenticated;
set local role authenticated;
do $$
declare uid uuid:=auth.uid(); o public.orders%rowtype; r jsonb; plan jsonb;
  s_empty uuid:=gen_random_uuid(); s_work uuid:=gen_random_uuid(); s_timer uuid:=gen_random_uuid(); s_del uuid:=gen_random_uuid();
  s_src uuid:=gen_random_uuid(); s_dst uuid:=gen_random_uuid(); sel uuid:=gen_random_uuid(); ptask uuid:=gen_random_uuid();
  item jsonb:='{"label":"x","quantity":10,"ready_quantity":0,"unit":"개","product_id":"","standard_id":""}';
begin
  insert into public.work_sessions(id,user_id,name) values(s_empty,uid,'empty'),(s_work,uid,'weighed'),(s_timer,uid,'timer'),(s_del,uid,'del'),(s_src,uid,'src'),(s_dst,uid,'dst');
  insert into public.work_session_formula_versions(id,user_id,work_session_id,formula_version_id,multiplier,planner_task_id) values(sel,uid,s_empty,gen_random_uuid(),1,ptask);
  insert into public.work_blocks(user_id,work_session_formula_version_id,planner_task_id) values(uid,sel,gen_random_uuid());
  insert into public.work_session_progress(user_id,work_session_id,status) values(uid,s_empty,'NOT_STARTED'),(uid,s_work,'DONE');
  insert into public.work_session_tasks(user_id,work_session_id,timers) values(uid,s_timer,'[{"started_at":"2026-12-15T01:00:00Z"}]');

  if public.work_session_has_recorded_work(s_empty) or not public.work_session_has_recorded_work(s_work)
    or not public.work_session_has_recorded_work(s_timer) then raise exception 'recorded-work detection wrong'; end if;

  plan:=jsonb_build_object('title','SYNC TEST','items',jsonb_build_array(
    item||jsonb_build_object('id',gen_random_uuid(),'label','empty','work_session_id',s_empty),
    item||jsonb_build_object('id',gen_random_uuid(),'label','weighed','work_session_id',s_work),
    item||jsonb_build_object('id',gen_random_uuid(),'label','timer','work_session_id',s_timer),
    item||jsonb_build_object('id',gen_random_uuid(),'label','del','work_session_id',s_del),
    item||jsonb_build_object('id',gen_random_uuid(),'label','src','work_session_id',s_src)),'checklist','[]'::jsonb);
  insert into public.orders(id,user_id,order_kind,popup_plan) values(gen_random_uuid(),uid,'POPUP',plan) returning * into o;

  -- 1) Remove the three items "empty", "weighed", "timer".
  plan:=jsonb_set(o.popup_plan,'{items}',(select jsonb_agg(v) from jsonb_array_elements(o.popup_plan->'items') v where v->>'label' in ('del','src')));
  r:=public.save_popup_order_details(o.id,o.updated_at,plan,null,o.status,o.order_number);
  if exists(select 1 from public.work_sessions where id=s_empty) then raise exception 'empty session not deleted'; end if;
  if not exists(select 1 from public.work_sessions where id=s_work) or not exists(select 1 from public.work_sessions where id=s_timer) then
    raise exception 'session with recorded work was deleted'; end if;
  if (select notes from public.work_sessions where id=s_work) not like '%제거됨%' then raise exception 'kept session has no note'; end if;
  if jsonb_array_length(r->'session_sync'->'deleted')<>1 or jsonb_array_length(r->'session_sync'->'kept')<>2 then raise exception 'session_sync summary: %',r->'session_sync'; end if;
  if jsonb_array_length(r->'session_sync'->'planner_task_ids')<>2 then raise exception 'planner ids not returned: %',r->'session_sync'; end if;

  -- 2) Delete a linked session → the item stays, link cleared, pop-up still saveable.
  delete from public.work_sessions where id=s_del;
  select * into o from public.orders where id=o.id;
  if not exists(select 1 from jsonb_array_elements(o.popup_plan->'items') v where v->>'label'='del' and v->>'work_session_id'='') then
    raise exception 'deleted session link not cleared: %',o.popup_plan; end if;
  perform public.save_popup_order_details(o.id,o.updated_at,o.popup_plan,null,o.status,o.order_number);

  -- 3) Merge: link moves to a free target before the source is deleted.
  if not public.move_popup_item_session(s_src,s_dst) then raise exception 'merge relink refused'; end if;
  delete from public.work_sessions where id=s_src;
  select * into o from public.orders where id=o.id;
  if not exists(select 1 from jsonb_array_elements(o.popup_plan->'items') v where v->>'label'='src' and v->>'work_session_id'=s_dst::text) then
    raise exception 'merge did not relink: %',o.popup_plan; end if;
  -- A target already linked to an item is never taken over.
  if public.move_popup_item_session(s_work,s_dst) then raise exception 'relinked onto an already-linked session'; end if;
end $$;
reset role;
-- 4) SQL-editor delete (no signed-in user) still clears the link instead of failing.
select set_config('request.jwt.claim.sub','',true);
do $$
declare dst uuid; o public.orders%rowtype;
begin
  select (v->>'work_session_id')::uuid into dst from public.orders, jsonb_array_elements(popup_plan->'items') v
    where popup_plan->>'title'='SYNC TEST' and v->>'label'='src';
  delete from public.work_sessions where id=dst;
  select * into o from public.orders where popup_plan->>'title'='SYNC TEST';
  if exists(select 1 from jsonb_array_elements(o.popup_plan->'items') v where v->>'work_session_id'=dst::text) then
    raise exception 'editor delete left a stale link'; end if;
end $$;
rollback;
