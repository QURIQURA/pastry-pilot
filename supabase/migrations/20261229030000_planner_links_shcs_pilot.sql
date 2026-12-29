-- Links that PILOT writes into WANN Planner tasks now open the app at its new address, which follows
-- the naming rule (group-app): https://shcs-pilot.oompaya.workers.dev. The old address keeps being
-- deployed until this runs and the links already stored in Planner are moved.
-- The functions are patched as they are live, like 20261229020000: only the address changes;
-- triggers, owner and privileges stay.
-- Undo: supabase/rollback/20261229030000_planner_links_shcs_pilot_down.sql

do $$
declare f record;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('sync_confirmed_order_to_planner', 'sync_popup_order_to_planner')
      and position('https://quriqura-kora-pilot.oompaya.workers.dev/' in p.prosrc) > 0
  loop
    execute replace(pg_get_functiondef(f.oid), 'https://quriqura-kora-pilot.oompaya.workers.dev/', 'https://shcs-pilot.oompaya.workers.dev/');
  end loop;
end $$;
