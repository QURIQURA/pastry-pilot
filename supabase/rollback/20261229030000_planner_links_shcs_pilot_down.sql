-- Restores the old quriqura-kora-pilot address in the two Planner link functions.

do $$
declare f record;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('sync_confirmed_order_to_planner', 'sync_popup_order_to_planner')
      and position('https://shcs-pilot.oompaya.workers.dev/' in p.prosrc) > 0
  loop
    execute replace(pg_get_functiondef(f.oid), 'https://shcs-pilot.oompaya.workers.dev/', 'https://quriqura-kora-pilot.oompaya.workers.dev/');
  end loop;
end $$;
