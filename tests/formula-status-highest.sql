-- pastry-pilot#106: DRAFT/CURRENT carry no meaning. The order slot sync picks the highest version
-- even when an older one is still marked CURRENT, and a new CURRENT row moves nothing by trigger.
-- Runs on the throwaway CI database (scripts/sql-tests.sh) after the migrations. Rolled back at the end.
begin;
do $$
declare uid uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); v1 uuid:=gen_random_uuid();
  v2 uuid:=gen_random_uuid(); v3 uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); got uuid;
begin
  if exists(select 1 from pg_trigger where tgrelid='public.formula_versions'::regclass
    and tgname in ('formula_versions_single_current','pilot_current_version_sync')) then
    raise exception 'CURRENT triggers still present'; end if;
  insert into public.formulas(id,user_id) values(f,uid);
  insert into public.formula_versions(id,user_id,formula_id,version_number,status) values
    (v1,uid,f,1,'CURRENT'),(v2,uid,f,2,'DRAFT');
  insert into public.orders(id,user_id) values(o,uid);
  insert into public.work_sessions(id,user_id,order_id) values(s,uid,o);
  perform public.pilot_sync_order_slot(o,uid,'SHEET',f);
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from v2 then raise exception 'expected highest version V2, got %',got; end if;
  -- A new version marked CURRENT no longer moves the session row by trigger, and V1 stays CURRENT.
  insert into public.formula_versions(id,user_id,formula_id,version_number,status) values(v3,uid,f,3,'CURRENT');
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from v2 then raise exception 'trigger moved the row to %',got; end if;
  if (select status from public.formula_versions where id=v1)<>'CURRENT' then
    raise exception 'V1 status changed'; end if;
end $$;
rollback;
