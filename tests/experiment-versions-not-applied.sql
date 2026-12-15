-- pastry-pilot#112: an R&D experiment version is not the applied recipe before it is PROMOTED.
-- The order slot sync skips OPEN/KEPT/DISCARDED experiment versions, and promoting a trial that is
-- no longer the highest number moves it to the top so it becomes the applied version.
-- Runs on the throwaway CI database (scripts/sql-tests.sh) after the migrations. Rolled back at the end.
begin;
do $$
declare uid uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); v1 uuid:=gen_random_uuid();
  v2 uuid:=gen_random_uuid(); trial uuid:=gen_random_uuid(); v4 uuid:=gen_random_uuid();
  x uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); got uuid; n int;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  insert into public.formulas(id,user_id) values(f,uid);
  insert into public.formula_versions(id,user_id,formula_id,version_number) values
    (v1,uid,f,1),(v2,uid,f,2),(trial,uid,f,3);
  insert into public.formula_experiments(id,user_id,formula_id,version_id,status) values(x,uid,f,trial,'OPEN');
  insert into public.orders(id,user_id) values(o,uid);
  insert into public.work_sessions(id,user_id,order_id) values(s,uid,o);

  -- OPEN experiment V3 is the highest number but not applied: the order gets V2.
  perform public.pilot_sync_order_slot(o,uid,'SHEET',f);
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from v2 then raise exception 'OPEN trial: expected V2, got %',got; end if;

  -- A manual V4 made during the experiment is applied.
  insert into public.formula_versions(id,user_id,formula_id,version_number) values(v4,uid,f,4);
  perform public.pilot_sync_order_slot(o,uid,'SHEET',f);
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from v4 then raise exception 'manual V4: expected V4, got %',got; end if;

  -- Promoting the trial (V3 < V4) renumbers it to V5, so it becomes the applied version.
  perform public.decide_formula_experiment(x,'PROMOTED');
  select version_number into n from public.formula_versions where id=trial;
  if n is distinct from 5 then raise exception 'promoted trial: expected V5, got V%',n; end if;
  perform public.pilot_sync_order_slot(o,uid,'SHEET',f);
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from trial then raise exception 'promoted: expected trial, got %',got; end if;
end $$;
do $$
declare uid uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); v1 uuid:=gen_random_uuid();
  trial uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); got uuid; n int;
begin
  perform set_config('request.jwt.claim.sub', uid::text, true);
  insert into public.formulas(id,user_id) values(f,uid);
  insert into public.formula_versions(id,user_id,formula_id,version_number) values (v1,uid,f,1),(trial,uid,f,2);
  insert into public.formula_experiments(id,user_id,formula_id,version_id,status) values(x,uid,f,trial,'OPEN');
  insert into public.orders(id,user_id) values(o,uid);
  insert into public.work_sessions(id,user_id,order_id) values(s,uid,o);
  -- KEPT: still not applied, number unchanged.
  perform public.decide_formula_experiment(x,'KEPT');
  select version_number into n from public.formula_versions where id=trial;
  if n is distinct from 2 then raise exception 'kept trial renumbered to V%',n; end if;
  perform public.pilot_sync_order_slot(o,uid,'SHEET',f);
  select formula_version_id into got from public.work_session_formula_versions where work_session_id=s;
  if got is distinct from v1 then raise exception 'KEPT trial: expected V1, got %',got; end if;
end $$;
rollback;
