-- Restores the Lovable preview address in the two Planner link functions.

do $$
declare f record;
begin
  for f in
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('sync_confirmed_order_to_planner', 'sync_popup_order_to_planner')
      and position('https://quriqura-kora-pilot.oompaya.workers.dev/orders/' in p.prosrc) > 0
  loop
    execute replace(pg_get_functiondef(f.oid), 'https://quriqura-kora-pilot.oompaya.workers.dev/orders/', 'https://id-preview--e2009f44-8619-4e71-8a9f-20dc744ceeb9.lovable.app/orders/');
  end loop;
end $$;
