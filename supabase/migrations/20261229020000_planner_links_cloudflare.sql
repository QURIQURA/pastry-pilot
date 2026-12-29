-- Links that PILOT writes into WANN Planner tasks now open the Cloudflare app, which every merge to
-- main updates. The Lovable preview address used before changes only when Lovable publishes.
-- The functions are patched as they are live: sync_confirmed_order_to_planner in the database is not
-- the same text as in this repository, so re-creating it from here could undo a live change.
-- Only the address changes; triggers, owner and privileges stay.
-- Undo: supabase/rollback/20261229020000_planner_links_cloudflare_down.sql

do $$
declare f record;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('sync_confirmed_order_to_planner', 'sync_popup_order_to_planner')
      and position('https://id-preview--e2009f44-8619-4e71-8a9f-20dc744ceeb9.lovable.app/orders/' in p.prosrc) > 0
  loop
    execute replace(pg_get_functiondef(f.oid), 'https://id-preview--e2009f44-8619-4e71-8a9f-20dc744ceeb9.lovable.app/orders/', 'https://quriqura-kora-pilot.oompaya.workers.dev/orders/');
  end loop;
end $$;
