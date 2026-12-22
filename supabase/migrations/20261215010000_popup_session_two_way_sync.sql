-- pastry-pilot#114: pop-up items ↔ work sessions, both ways.
--  1) Removing a pop-up item deletes its session only when the session has no recorded work.
--     A session with recorded work is kept and gets a note line instead (never deleted).
--  2) Deleting a session (production list DELETE, merge) clears the pop-up item's link, so the
--     pop-up stays saveable and shows "생산 세션 만들기" again.
--  3) Merging a pop-up session into an unlinked session moves the item's link to the merge target.
-- Idempotent: create or replace / drop trigger if exists.

-- "Recorded work" uses the same signals as the #108 version lock, plus stock movements and the
-- session's own start/complete markers. Planning rows (components, multipliers, blocks) are not work.
create or replace function public.work_session_has_recorded_work(p_session_id uuid)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare s public.work_sessions%rowtype;
begin
  select * into s from public.work_sessions where id=p_session_id and user_id=auth.uid();
  if not found then return null; end if;
  if s.status in ('IN_PROGRESS','COMPLETED') or s.started_at is not null or s.completed_at is not null then return true; end if;
  if exists(select 1 from public.work_session_progress p where p.work_session_id=s.id and p.status<>'NOT_STARTED') then return true; end if;
  if exists(select 1 from public.work_session_tasks t where t.work_session_id=s.id and (
      t.status in ('IN_PROGRESS','DONE') or t.actual_started_at is not null or t.completed_at is not null
      or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(t.timers)='array' then t.timers else '[]'::jsonb end) e
        where jsonb_typeof(e->'started_at')='string'))) then return true; end if;
  if exists(select 1 from public.stock_movements m where m.work_session_id=s.id) then return true; end if;
  return false;
end $$;
revoke all on function public.work_session_has_recorded_work(uuid) from public,anon;
grant execute on function public.work_session_has_recorded_work(uuid) to authenticated;

-- Session deleted → clear the link on whichever pop-up item pointed at it. Item, quantities and
-- pre-orders stay. Runs for app deletes and SQL-editor deletes alike.
create or replace function public.unlink_deleted_popup_session()
returns trigger language plpgsql security invoker set search_path='' as $$
declare o record; acting boolean:=false;
begin
  if old.order_id is not null then return old; end if;
  -- A delete without a signed-in user (SQL editor cleanup) acts as the session owner for this
  -- update only, because the pop-up triggers require auth.uid() to be the owner.
  if auth.uid() is null then
    perform set_config('request.jwt.claim.sub',old.user_id::text,true);
    acting:=true;
  end if;
  for o in select id, popup_plan from public.orders
      where user_id=old.user_id and order_kind='POPUP'
        and popup_plan->'items' @> jsonb_build_array(jsonb_build_object('work_session_id',old.id::text)) loop
    update public.orders set popup_plan=jsonb_set(o.popup_plan,'{items}',
      (select coalesce(jsonb_agg(case when v->>'work_session_id'=old.id::text then jsonb_set(v,'{work_session_id}','""') else v end order by n),'[]'::jsonb)
         from jsonb_array_elements(o.popup_plan->'items') with ordinality x(v,n)))
      where id=o.id;
    insert into public.order_production_sync_log(user_id,order_id,source,before_value,after_value)
      values(old.user_id,o.id,'popup_session_deleted',jsonb_build_object('session_id',old.id,'name',old.name),null);
  end loop;
  if acting then perform set_config('request.jwt.claim.sub','',true); end if;
  return old;
end $$;
revoke all on function public.unlink_deleted_popup_session() from public,anon;
drop trigger if exists unlink_deleted_popup_session on public.work_sessions;
create trigger unlink_deleted_popup_session after delete on public.work_sessions
for each row execute function public.unlink_deleted_popup_session();

-- Merge: move a pop-up item's link from the absorbed session to the merge target when the target
-- is a free session (no order, not linked to another item). Otherwise the delete trigger unlinks.
create or replace function public.move_popup_item_session(p_from uuid,p_to uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o record;
begin
  if p_from is null or p_to is null or p_from=p_to then return false; end if;
  if not exists(select 1 from public.work_sessions where id=p_to and user_id=auth.uid() and order_id is null) then return false; end if;
  if exists(select 1 from public.orders where user_id=auth.uid() and order_kind='POPUP'
      and popup_plan->'items' @> jsonb_build_array(jsonb_build_object('work_session_id',p_to::text))) then return false; end if;
  select id, popup_plan into o from public.orders where user_id=auth.uid() and order_kind='POPUP'
    and popup_plan->'items' @> jsonb_build_array(jsonb_build_object('work_session_id',p_from::text)) for update;
  if not found then return false; end if;
  update public.orders set popup_plan=jsonb_set(o.popup_plan,'{items}',
    (select jsonb_agg(case when v->>'work_session_id'=p_from::text then jsonb_set(v,'{work_session_id}',to_jsonb(p_to::text)) else v end order by n)
       from jsonb_array_elements(o.popup_plan->'items') with ordinality x(v,n)))
    where id=o.id and user_id=auth.uid();
  insert into public.order_production_sync_log(user_id,order_id,source,before_value,after_value)
    values(auth.uid(),o.id,'popup_session_merged',jsonb_build_object('session_id',p_from),jsonb_build_object('session_id',p_to));
  return true;
end $$;
revoke all on function public.move_popup_item_session(uuid,uuid) from public,anon;
grant execute on function public.move_popup_item_session(uuid,uuid) to authenticated;

-- Pop-up save: same as the live #71 version (name/quantity/date sync), plus cleanup of the
-- sessions of items that were removed. The result carries session_sync so the app can tell the
-- person what happened and clear Planner tasks of deleted sessions.
create or replace function public.save_popup_order(p_order_id uuid,p_expected_updated_at timestamptz,p_plan jsonb,p_start timestamptz,p_status text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare old_order public.orders%rowtype; saved public.orders%rowtype; i jsonb; profile_id uuid;
  sid uuid; s public.work_sessions%rowtype; deleted jsonb:='[]'::jsonb; kept jsonb:='[]'::jsonb; planner jsonb:='[]'::jsonb;
begin
  select * into old_order from public.orders where id=p_order_id and user_id=auth.uid() and order_kind='POPUP' for update;
  if not found then raise exception '팝업에 접근할 수 없습니다'; end if;
  if p_expected_updated_at is null or old_order.updated_at<>p_expected_updated_at then raise exception '다른 화면에서 변경되었습니다. 최신 값을 불러오세요'; end if;
  if p_status is null or p_status not in ('INTAKE','CONFIRMED','DESIGN','PRODUCTION','FINAL_TOUCH','DELIVERY','COMPLETED','REJECTED') then raise exception '팝업 상태를 확인하세요'; end if;
  if p_start is not null and not isfinite(p_start) then raise exception '시작 시각을 확인하세요'; end if;
  update public.orders set popup_plan=p_plan,pickup_at=p_start,
    event_date=(p_start at time zone 'Australia/Sydney')::date,status=p_status where id=p_order_id and user_id=auth.uid() returning * into saved;
  for i in select value from jsonb_array_elements(p_plan->'items') loop
    if nullif(i->>'work_session_id','') is not null then
      profile_id:=null;
      if nullif(i->>'product_id','') is not null and nullif(i->>'standard_id','') is not null then
        profile_id:=public.ensure_product_standard_profile((i->>'product_id')::uuid,(i->>'standard_id')::uuid);
      end if;
      update public.work_sessions set product_id=nullif(i->>'product_id','')::uuid,
        product_size_id=profile_id,cake_size_id=nullif(i->>'standard_id','')::uuid,
        target_unit_count=(i->>'quantity')::numeric,scheduled_date=saved.event_date,
        name='POP UP · '||(p_plan->>'title')||' · '||(i->>'label')
        where id=(i->>'work_session_id')::uuid and user_id=auth.uid();
    end if;
  end loop;
  -- #114: sessions of removed items. The new plan no longer references them (saved above).
  for i in select value from jsonb_array_elements(coalesce(old_order.popup_plan->'items','[]'::jsonb)) loop
    sid:=nullif(i->>'work_session_id','')::uuid;
    continue when sid is null;
    continue when exists(select 1 from jsonb_array_elements(p_plan->'items') v where v->>'work_session_id'=sid::text);
    select * into s from public.work_sessions where id=sid and user_id=auth.uid() and order_id is null for update;
    continue when not found;
    if public.work_session_has_recorded_work(sid) then
      update public.work_sessions set notes=concat_ws(E'\n',nullif(btrim(notes),''),
        '[팝업 '||saved.order_number||'에서 품목 "'||(i->>'label')||'" 제거됨 — 기록이 있어 세션 보존 · '||to_char(now() at time zone 'Australia/Sydney','YYYY-MM-DD')||']')
        where id=sid and user_id=auth.uid();
      kept:=kept||jsonb_build_object('session_id',sid,'item_label',i->>'label');
    else
      planner:=planner||coalesce((select jsonb_agg(t) from (
          select f.planner_task_id t from public.work_session_formula_versions f where f.work_session_id=sid and f.planner_task_id is not null
          union select b.planner_task_id from public.work_blocks b join public.work_session_formula_versions f on f.id=b.work_session_formula_version_id
            where f.work_session_id=sid and b.planner_task_id is not null) x),'[]'::jsonb);
      delete from public.work_sessions where id=sid and user_id=auth.uid();
      deleted:=deleted||jsonb_build_object('session_id',sid,'item_label',i->>'label');
    end if;
  end loop;
  insert into public.order_production_sync_log(user_id,order_id,source,before_value,after_value)
    values(auth.uid(),p_order_id,'popup_plan',to_jsonb(old_order),to_jsonb(saved)||
      case when jsonb_array_length(deleted)+jsonb_array_length(kept)>0 then jsonb_build_object('session_sync',jsonb_build_object('deleted',deleted,'kept',kept)) else '{}'::jsonb end);
  return to_jsonb(saved)||jsonb_build_object('session_sync',jsonb_build_object('deleted',deleted,'kept',kept,'planner_task_ids',planner));
end; $$;
revoke all on function public.save_popup_order(uuid,timestamptz,jsonb,timestamptz,text) from public,anon;
grant execute on function public.save_popup_order(uuid,timestamptz,jsonb,timestamptz,text) to authenticated;

-- Details save: unchanged (#71) except the session_sync summary survives a number rename.
create or replace function public.save_popup_order_details(p_order_id uuid,p_expected_updated_at timestamptz,p_plan jsonb,p_start timestamptz,p_status text,p_order_number text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare saved jsonb; renamed public.orders%rowtype; number text:=btrim(p_order_number); before_number text;
begin
  if number is null or length(number)=0 or length(number)>200 then
    raise exception '오더 번호를 1–200자로 입력하세요';
  end if;
  select order_number into before_number from public.orders where id=p_order_id and user_id=auth.uid() and order_kind='POPUP';
  saved:=public.save_popup_order(p_order_id,p_expected_updated_at,p_plan,p_start,p_status);
  -- Rename only when the person typed a different number. A reject/restore recode during the save
  -- changes the number on the server; the client's (older) number must not undo it.
  if number is distinct from before_number and saved->>'order_number' is distinct from number then
    if exists(select 1 from public.orders where user_id=auth.uid() and id<>p_order_id and lower(order_number)=lower(number)) then
      raise exception '이미 사용 중인 오더 번호입니다';
    end if;
    update public.orders set order_number=number where id=p_order_id and user_id=auth.uid() and order_kind='POPUP' returning * into renamed;
    if not found then raise exception '팝업에 접근할 수 없습니다'; end if;
    insert into public.order_production_sync_log(user_id,order_id,source,before_value,after_value)
      values(auth.uid(),p_order_id,'popup_order_number',saved-'session_sync',to_jsonb(renamed));
    saved:=to_jsonb(renamed)||jsonb_build_object('session_sync',saved->'session_sync');
  end if;
  return saved;
end; $$;
revoke all on function public.save_popup_order_details(uuid,timestamptz,jsonb,timestamptz,text,text) from public,anon;
grant execute on function public.save_popup_order_details(uuid,timestamptz,jsonb,timestamptz,text,text) to authenticated;
