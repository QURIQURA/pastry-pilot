-- QURIQURA/wann-planner#1 follow-up: close the Pilot → Planner sync gaps found in the 2026-11-15 audit.
--
-- 1. Cake orders synced only while status = CONFIRMED. An order that skipped CONFIRMED never reached
--    Planner, and a date/recipient change made after CONFIRMED was never pushed. Now:
--      CONFIRMED, DESIGN, PRODUCTION, FINAL_TOUCH, DELIVERY  -> create or update the Planner project
--      COMPLETED                                             -> update only if it already has a project
--      INTAKE                                                -> never
--    COMPLETED orders that were never synced stay out of Planner (no backfill of past orders).
-- 2. Every Planner request is recorded in public.planner_sync_requests (request id, order, kind), so a
--    failed call can be found through public.planner_sync_recent while pg_net still keeps the response
--    (about 6 hours), and re-sent with public.resync_order_to_planner(order_id). Explicit 10 s timeout
--    (was the 5 s default for cakes).
-- 3. Order-link tasks point at the live Pilot app (Cloudflare Workers, deploy.yml) instead of the old
--    Lovable preview address. Existing link tasks pick up the new URL on their next sync.
--
-- Unchanged: payload shape, Planner ids (orders.wann_*), receiver RPCs, popup ownership rules,
-- project title format (live body incl. design_notes fallback from shcs-order 20261116090100).
-- Rollback: re-run the previous definitions from 20261116023000 (cake, plus the design_notes
-- fallback) and 20261113120000 (popup); drop function public.resync_order_to_planner(uuid),
-- public.planner_push_cake_order(uuid); drop view public.planner_sync_recent; drop table
-- public.planner_sync_requests.

create table if not exists public.planner_sync_requests (
  id bigserial primary key,
  order_id uuid not null,          -- no FK: the popup trigger logs BEFORE INSERT
  kind text not null check (kind in ('CAKE','POPUP')),
  request_id bigint,
  created_at timestamptz not null default now()
);
create index if not exists planner_sync_requests_order_idx on public.planner_sync_requests(order_id, created_at desc);
alter table public.planner_sync_requests enable row level security;
revoke all on public.planner_sync_requests from anon, authenticated;
revoke all on sequence public.planner_sync_requests_id_seq from anon, authenticated;

-- Latest request per order with its pg_net outcome while pg_net still holds it.
create or replace view public.planner_sync_recent with (security_invoker = true) as
select distinct on (l.order_id)
  l.order_id, o.order_number, l.kind, l.request_id, l.created_at,
  r.status_code, r.timed_out, r.error_msg,
  case
    when r.id is null and l.created_at > now() - interval '5 minutes' then 'PENDING'
    when r.id is null then 'UNKNOWN'
    when r.status_code between 200 and 299 then 'OK'
    else 'FAILED'
  end as outcome
from public.planner_sync_requests l
left join public.orders o on o.id = l.order_id
left join net._http_response r on r.id = l.request_id
order by l.order_id, l.created_at desc, l.id desc;
revoke all on public.planner_sync_recent from anon, authenticated;

-- Pushes one cake order to Planner. Returns the pg_net request id, or null when the order is not
-- eligible. Used by the trigger and for manual re-sends.
create or replace function public.planner_push_cake_order(p_order_id uuid)
returns bigint
language plpgsql
security definer
set search_path to 'public', 'vault'
as $function$
declare
  o public.orders%rowtype;
  v_secret text;
  v_task_name text;
  v_product_name text;
  v_customer_name text;
  v_size text;
  v_project_id uuid;
  v_delivery_task_id uuid;
  v_link_task_id uuid;
  v_due_time text;
  v_order_link_title text;
  v_request_id bigint;
begin
  select * into o from public.orders where id = p_order_id;
  if not found or o.order_kind = 'POPUP' then return null; end if;

  if not (o.status in ('CONFIRMED','DESIGN','PRODUCTION','FINAL_TOUCH','DELIVERY')
          or (o.status = 'COMPLETED' and o.wann_project_id is not null)) then
    return null;
  end if;

  select name into v_product_name from public.products where id = o.product_id;
  select name into v_customer_name from public.customers where id = o.customer_id;

  -- 2026-11-05: 프로젝트 제목 = 고객 - 받는사람 - 제품 · 완성 사이즈(약어: 모양-사이즈-높이)
  if o.cake_size_id is not null then
    select name into v_size from public.cake_sizes where id = o.cake_size_id;
  end if;
  if o.product_size_id is not null then
    select
      case shape
        when 'ROUND' then 'Ø' || trim_scale(round(diameter_mm / 25.4 * 2) / 2)::text || '″'
        when 'SQUARE' then '■' || trim_scale(round(coalesce(width_mm, length_mm) / 25.4 * 2) / 2)::text || '″'
        else '▬' || trim_scale(length_mm / 10)::text || '×' || trim_scale(width_mm / 10)::text
      end
      || case when height_mm is not null then '-H' || trim_scale(height_mm / 10)::text else '' end
    into v_size
    from public.product_sizes where id = o.product_size_id;
  end if;

  v_task_name := nullif(concat_ws(' - ', v_customer_name, o.recipient, coalesce(v_product_name, nullif(o.design_notes, ''))), '');
  if v_task_name is null then
    v_task_name := 'Order';
  end if;
  if v_size is not null and v_size <> '' then
    v_task_name := v_task_name || ' · ' || v_size;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'wann_os_secret_key';

  if v_secret is null then
    raise warning 'wann_os_secret_key not found in vault, skipping planner sync for order %', o.id;
    return null;
  end if;

  v_project_id := coalesce(o.wann_project_id, gen_random_uuid());
  v_delivery_task_id := coalesce(o.wann_delivery_task_id, gen_random_uuid());
  v_link_task_id := coalesce(o.wann_order_link_task_id, gen_random_uuid());

  v_due_time := case when o.pickup_at is not null
                      then to_char(o.pickup_at at time zone 'Australia/Sydney', 'HH24:MI:SS')
                      else null end;

  v_order_link_title := coalesce(o.order_number, '주문 상세 보기');

  v_request_id := net.http_post(
    url := 'https://txrxzsrjqwhvjosutotp.supabase.co/rest/v1/rpc/sync_kora_order',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', v_secret,
      'Authorization', 'Bearer ' || v_secret
    ),
    timeout_milliseconds := 10000,
    body := jsonb_build_object(
      'p_project', jsonb_build_object(
        'id', v_project_id,
        'user_id', '1f1dd73b-cfa9-47d3-855b-f1d58283885f',
        'name', v_task_name,
        'category_id', 'c8068046-5bb0-4043-acbb-60f862fcad52',
        'date', case when o.wann_project_id is null
                      then (now() at time zone 'Australia/Sydney')::date::text
                      else null end,
        'end_date', (o.pickup_at at time zone 'Australia/Sydney')::date::text,
        'product_line', o.product_line
      ),
      'p_delivery_task', jsonb_build_object(
        'id', v_delivery_task_id,
        'user_id', '1f1dd73b-cfa9-47d3-855b-f1d58283885f',
        'title', case when o.fulfilment_method = 'DELIVERY' then 'Delivery' else 'Pickup' end,
        'multiple_task_id', v_project_id,
        'due_date', (o.pickup_at at time zone 'Australia/Sydney')::date::text,
        'due_time', v_due_time,
        'category_id', 'c8068046-5bb0-4043-acbb-60f862fcad52'
      ),
      'p_order_link_task', jsonb_build_object(
        'id', v_link_task_id,
        'user_id', '1f1dd73b-cfa9-47d3-855b-f1d58283885f',
        'title', v_order_link_title,
        'multiple_task_id', v_project_id,
        'category_id', 'c8068046-5bb0-4043-acbb-60f862fcad52',
        'link_url', 'https://quriqura-kora-pilot.oompaya.workers.dev/orders/' || o.id::text
      )
    )
  );

  insert into public.planner_sync_requests(order_id, kind, request_id) values (o.id, 'CAKE', v_request_id);

  if o.wann_project_id is null or o.wann_delivery_task_id is null or o.wann_order_link_task_id is null then
    update public.orders
    set wann_project_id = v_project_id,
        wann_delivery_task_id = v_delivery_task_id,
        wann_order_link_task_id = v_link_task_id
    where id = o.id;
  end if;

  return v_request_id;
end;
$function$;
revoke all on function public.planner_push_cake_order(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_confirmed_order_to_planner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'vault'
AS $function$
begin
  -- Popups use their own project receiver and never create cake Delivery tasks.
  if NEW.order_kind = 'POPUP' then return NEW; end if;
  if TG_OP = 'UPDATE'
     and NEW.status is not distinct from OLD.status
     and NEW.product_id is not distinct from OLD.product_id
     and NEW.recipient is not distinct from OLD.recipient
     and NEW.pickup_at is not distinct from OLD.pickup_at
     and NEW.fulfilment_method is not distinct from OLD.fulfilment_method
     and NEW.product_line is not distinct from OLD.product_line
     and NEW.customer_id is not distinct from OLD.customer_id
     and NEW.cake_size_id is not distinct from OLD.cake_size_id
     and NEW.product_size_id is not distinct from OLD.product_size_id
     and NEW.order_number is not distinct from OLD.order_number
     and NEW.design_notes is not distinct from OLD.design_notes
  then
    return NEW;
  end if;

  perform public.planner_push_cake_order(NEW.id);
  return NEW;
end;
$function$;

-- Manual re-send (SQL editor / service role): cake or popup. Returns the pg_net request id or null.
create or replace function public.resync_order_to_planner(p_order_id uuid)
returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare k text;
begin
  select order_kind into k from public.orders where id = p_order_id;
  if k is null then raise exception 'order % not found', p_order_id; end if;
  if k = 'POPUP' then
    -- The popup trigger needs the owner's signed-in session, so pop-ups re-sync from the Pilot app.
    raise exception 'popup orders re-sync from the Pilot app (change and save the pop-up)';
  end if;
  return public.planner_push_cake_order(p_order_id);
end;
$function$;
revoke all on function public.resync_order_to_planner(uuid) from public, anon, authenticated;

-- Popup: same receiver and rules as 20261113120000/20261127090000; only the link URL and the request log change.
CREATE OR REPLACE FUNCTION public.sync_popup_order_to_planner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare secret text; request_id bigint; task_ids uuid[]; first_sync boolean;
  popup_start timestamptz; popup_end timestamptz;
begin
  if new.order_kind<>'POPUP' then return new; end if;
  if auth.uid() is null or new.user_id is distinct from auth.uid() then
    raise exception '팝업 소유권을 확인하세요';
  end if;
  -- This deployment is the existing single-user Pilot/Wann integration.
  if new.user_id <> '53e168e4-72aa-418e-812a-6caaf315a205'::uuid then return new; end if;
  if new.wann_project_id is null and new.status not in ('CONFIRMED','PRODUCTION') then return new; end if;
  if tg_op='UPDATE' and new.wann_project_id is not null
    and new.wann_order_link_task_id is not null
    and new.status is not distinct from old.status
    and new.order_number is not distinct from old.order_number
    and new.pickup_at is not distinct from old.pickup_at
    and new.product_line is not distinct from old.product_line
    and new.popup_plan is not distinct from old.popup_plan then return new; end if;

  select decrypted_secret into secret from vault.decrypted_secrets where name='wann_os_secret_key';
  if secret is null then raise exception 'Wann Planner 연결 설정을 확인하세요'; end if;
  first_sync:=new.wann_project_id is null;
  new.wann_project_id:=coalesce(new.wann_project_id,gen_random_uuid());
  new.wann_order_link_task_id:=coalesce(new.wann_order_link_task_id,gen_random_uuid());

  -- 팝업 점유 시간: 시작 = pickup_at, 종료 = popup_plan.ends_at (없으면 null → WANN 쪽 기본 1시간 표시)
  popup_start:=new.pickup_at;
  popup_end:=nullif(new.popup_plan->>'ends_at','')::timestamptz;

  select coalesce(array_agg(distinct task_id),'{}'::uuid[]) into task_ids from (
    select r.planner_task_id as task_id
      from jsonb_array_elements(new.popup_plan->'items') i
      join public.work_sessions s on s.id=nullif(i->>'work_session_id','')::uuid and s.user_id=new.user_id
      join public.work_session_formula_versions r on r.work_session_id=s.id
    union
    select b.planner_task_id
      from jsonb_array_elements(new.popup_plan->'items') i
      join public.work_sessions s on s.id=nullif(i->>'work_session_id','')::uuid and s.user_id=new.user_id
      join public.work_session_formula_versions r on r.work_session_id=s.id
      join public.work_blocks b on b.work_session_formula_version_id=r.id
  ) tasks where task_id is not null;

  request_id:=net.http_post(
    url:='https://txrxzsrjqwhvjosutotp.supabase.co/rest/v1/rpc/sync_kora_popup',
    headers:=jsonb_build_object('Content-Type','application/json','apikey',secret,'Authorization','Bearer '||secret),
    timeout_milliseconds:=10000,
    body:=jsonb_build_object(
      'p_project',jsonb_build_object(
        'id',new.wann_project_id,'user_id','1f1dd73b-cfa9-47d3-855b-f1d58283885f',
        'name',concat_ws(' — ',new.order_number,new.popup_plan->>'title'),
        'category_id','c8068046-5bb0-4043-acbb-60f862fcad52',
        'date',case when first_sync then (now() at time zone 'Australia/Sydney')::date::text else null end,
        'end_date',(coalesce(popup_end,new.pickup_at) at time zone 'Australia/Sydney')::date::text,
        'product_line',new.product_line),
      'p_order_link_task',jsonb_build_object(
        'id',new.wann_order_link_task_id,'user_id','1f1dd73b-cfa9-47d3-855b-f1d58283885f',
        'title',new.order_number,'multiple_task_id',new.wann_project_id,
        'category_id','c8068046-5bb0-4043-acbb-60f862fcad52',
        'link_url','https://quriqura-kora-pilot.oompaya.workers.dev/orders/'||new.id::text,
        'due_date',(popup_start at time zone 'Australia/Sydney')::date::text,
        'due_time',to_char(popup_start at time zone 'Australia/Sydney','HH24:MI'),
        'end_time',to_char(popup_end at time zone 'Australia/Sydney','HH24:MI')),
      'p_production_task_ids',to_jsonb(task_ids)));
  insert into public.planner_sync_requests(order_id,kind,request_id) values(new.id,'POPUP',request_id);
  return new;
end; $function$;
