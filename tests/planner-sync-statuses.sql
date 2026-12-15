-- wann-planner#1 follow-up: cake orders reach Planner from CONFIRMED through DELIVERY, edits after
-- CONFIRMED are pushed, COMPLETED only updates an existing project, INTAKE never syncs, every request
-- is logged, ids are kept, and the link points at the live Pilot app. Rolled back at the end.
begin;
insert into vault.decrypted_secrets values('wann_os_secret_key','test-key') on conflict do nothing;
create trigger trg_sync_confirmed_order_to_planner after insert or update on public.orders
  for each row execute function public.sync_confirmed_order_to_planner();
do $$
declare uid uuid:='53e168e4-72aa-418e-812a-6caaf315a205'; o public.orders%rowtype; c record;
  n int; p uuid; d uuid; l uuid; r bigint;
begin
  -- INTAKE: nothing sent.
  insert into public.orders(user_id,status,order_number,pickup_at,recipient)
    values(uid,'INTAKE','SH-T1','2026-12-20 07:00+00','R') returning * into o;
  if (select count(*) from net.stub_calls)<>0 then raise exception 'INTAKE synced'; end if;

  -- Skips CONFIRMED straight to DESIGN: now synced, ids stored, 10 s timeout, logged, new link.
  update public.orders set status='DESIGN' where id=o.id;
  select * into o from public.orders where id=o.id;
  select * into c from net.stub_calls order by id desc limit 1;
  if o.wann_project_id is null or o.wann_delivery_task_id is null or o.wann_order_link_task_id is null then
    raise exception 'ids not stored'; end if;
  if c.timeout_milliseconds<>10000 or c.url not like '%/rpc/sync_kora_order' then raise exception 'call: % %',c.url,c.timeout_milliseconds; end if;
  if c.body->'p_project'->>'id'<>o.wann_project_id::text then raise exception 'project id mismatch'; end if;
  if c.body->'p_order_link_task'->>'link_url'<>'https://quriqura-kora-pilot.oompaya.workers.dev/orders/'||o.id then
    raise exception 'link: %',c.body->'p_order_link_task'->>'link_url'; end if;
  if c.body->'p_delivery_task'->>'due_date'<>'2026-12-20' or c.body->'p_delivery_task'->>'due_time'<>'18:00:00' then
    raise exception 'sydney date/time: %',c.body->'p_delivery_task'; end if;
  if c.body->'p_project'->>'date' is null then raise exception 'first sync must set start date'; end if;
  if (select count(*) from public.planner_sync_requests where order_id=o.id and kind='CAKE' and request_id=c.id)<>1 then
    raise exception 'not logged'; end if;
  -- Storing the ids re-fires the trigger but must not send again.
  if (select count(*) from net.stub_calls)<>1 then raise exception 'id write re-sent: %',(select count(*) from net.stub_calls); end if;
  p:=o.wann_project_id; d:=o.wann_delivery_task_id; l:=o.wann_order_link_task_id;

  -- Date change during PRODUCTION is pushed with the same ids and no new start date.
  update public.orders set status='PRODUCTION' where id=o.id;
  update public.orders set pickup_at='2026-12-21 01:30+00' where id=o.id;
  select * into c from net.stub_calls order by id desc limit 1;
  if c.body->'p_project'->>'id'<>p::text or c.body->'p_delivery_task'->>'id'<>d::text or c.body->'p_order_link_task'->>'id'<>l::text then
    raise exception 'ids changed on resync'; end if;
  if c.body->'p_delivery_task'->>'due_date'<>'2026-12-21' or c.body->'p_project'->>'date' is not null then
    raise exception 'resync payload: %',c.body; end if;

  -- Unrelated column change: no call.
  select count(*) into n from net.stub_calls;
  update public.orders set event_date='2026-12-21' where id=o.id;
  if (select count(*) from net.stub_calls)<>n then raise exception 'unrelated edit sent'; end if;

  -- COMPLETED with a project still updates.
  update public.orders set status='COMPLETED', recipient='R2' where id=o.id;
  if (select count(*) from net.stub_calls)<>n+1 then raise exception 'completed with project not updated'; end if;

  -- COMPLETED without a project: never created.
  insert into public.orders(user_id,status,order_number,pickup_at) values(uid,'COMPLETED','SH-T2','2026-12-01 01:00+00') returning * into o;
  update public.orders set pickup_at='2026-12-02 01:00+00' where id=o.id;
  select * into o from public.orders where id=o.id;
  if o.wann_project_id is not null or (select count(*) from net.stub_calls)<>n+1 then raise exception 'old completed order backfilled'; end if;

  -- Manual re-send works for an eligible cake and returns null for an ineligible one.
  r:=public.resync_order_to_planner((select id from public.orders where order_number='SH-T1'));
  if r is null or (select count(*) from net.stub_calls)<>n+2 then raise exception 'resync failed'; end if;
  if public.resync_order_to_planner(o.id) is not null then raise exception 'resync of ineligible order sent'; end if;

  -- Missing Vault secret: order save still succeeds, nothing sent.
  delete from vault.decrypted_secrets where name='wann_os_secret_key';
  insert into public.orders(user_id,status,order_number,pickup_at) values(uid,'CONFIRMED','SH-T3','2026-12-22 01:00+00') returning * into o;
  if o.id is null or (select count(*) from net.stub_calls)<>n+2 then raise exception 'missing secret path'; end if;

  -- Outcome view reads pg_net responses.
  insert into net._http_response(id,status_code) values(r,500);
  if (select outcome from public.planner_sync_recent where order_number='SH-T1')<>'FAILED' then raise exception 'view outcome'; end if;
end $$;

-- Clients cannot read the log or call the helpers.
set local role authenticated;
do $$ begin
  begin perform 1 from public.planner_sync_requests; raise exception 'log readable by authenticated';
  exception when insufficient_privilege then null; end;
  begin perform public.resync_order_to_planner(gen_random_uuid()); raise exception 'resync callable by authenticated';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
