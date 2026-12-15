-- pastry-pilot#112 (2026-12-15): R&D 실험 버전은 결정 전에는 적용 버전이 아니다.
-- 적용 버전 = 버전 번호가 가장 높은 것(2026-11-13) 중에서, 아직 적용(PROMOTED)되지 않은 실험
-- (formula_experiments.status OPEN/KEPT/DISCARDED)의 버전을 뺀 것. 앱 pickEffectiveFormulaVersion과 같은 규칙.
-- 데이터(행/값)는 바꾸지 않는다. 컬럼 추가 없음. 함수 2개만 교체.

-- 1) 주문 맛 선택 → 생산 슬롯 동기화: 결정 전 실험 버전 제외.
create or replace function public.pilot_sync_order_slot(p_order uuid, p_user uuid, p_slot text, p_formula uuid)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare
  o public.orders%rowtype; s public.work_sessions%rowtype;
  r public.work_session_formula_versions%rowtype;
  chosen uuid; ids uuid[]; count_formulas integer; prev_guard text;
begin
  if auth.uid() is distinct from p_user and current_user not in ('postgres','service_role','supabase_admin') then
    raise exception 'Order access denied';
  end if;
  if p_slot not in ('SHEET','CREAM','FILLING') then raise exception 'Invalid CORE slot'; end if;
  select * into strict o from public.orders where id=p_order and user_id=p_user;
  if o.status in ('COMPLETED','CANCELLED') then return; end if;
  begin
    select * into strict s from public.work_sessions where order_id=p_order and user_id=p_user;
  exception when no_data_found then return;
    when too_many_rows then raise exception '이 주문에 여러 Work Session이 연결되어 있습니다. 세션을 먼저 확인해 주세요.';
  end;

  if p_formula is null then
    if exists(select 1 from public.work_session_formula_versions where work_session_id=s.id and user_id=p_user and kind='CORE' and slot=p_slot) then
      raise exception '기존 작업을 보존하려면 Production에서 해당 % 선택을 개별 삭제해 주세요.',p_slot;
    end if;
    return;
  end if;
  perform 1 from public.formulas where id=p_formula and user_id=p_user;
  if not found then raise exception 'Formula access denied'; end if;
  if o.dietary_build_id is not null then
    select array_agg(distinct v.id) into ids from public.dietary_build_items b
      join public.formula_versions v on v.id=b.formula_version_id and v.user_id=p_user
      where b.build_id=o.dietary_build_id and b.user_id=p_user and v.formula_id=p_formula;
    if coalesce(cardinality(ids),0) <> 1 then raise exception '선택한 식이 Build에 이 Formula의 정확한 버전이 없습니다.'; end if;
    chosen := ids[1];
  else
    -- 2026-11-13 규칙: 상태와 무관하게 버전 번호가 가장 높은 것 (앱 pickEffectiveFormulaVersion과 동일).
    -- #112: 아직 적용(PROMOTED)되지 않은 R&D 실험 버전은 뺀다. 남는 게 없으면 전체에서 고른다.
    select v.id into chosen from public.formula_versions v where v.formula_id=p_formula and v.user_id=p_user
      order by (exists(select 1 from public.formula_experiments x
                       where x.version_id=v.id and x.status<>'PROMOTED')) asc,
               v.version_number desc
      limit 1;
    if chosen is null then raise exception '사용할 수 있는 Formula 버전이 없습니다.'; end if;
  end if;
  select count(distinct v.formula_id) into count_formulas
    from public.work_session_formula_versions w join public.formula_versions v on v.id=w.formula_version_id and v.user_id=p_user
    where w.work_session_id=s.id and w.user_id=p_user and w.kind='CORE' and w.slot=p_slot;
  if count_formulas>1 then raise exception '이 % 슬롯에는 서로 다른 Formula가 여러 개입니다. Production에서 개별 선택을 수정해 주세요.',p_slot; end if;
  prev_guard := coalesce(current_setting('pilot.core_sync_source',true),'');
  perform set_config('pilot.core_sync_source','order',true);
  if not exists(select 1 from public.work_session_formula_versions where work_session_id=s.id and user_id=p_user and kind='CORE' and slot=p_slot) then
    insert into public.work_session_formula_versions(user_id,work_session_id,formula_version_id,kind,slot,multiplier,sort_order)
      select p_user,s.id,chosen,'CORE',p_slot,1,coalesce(max(sort_order),-1)+1
      from public.work_session_formula_versions where work_session_id=s.id and user_id=p_user;
  else
    for r in select * from public.work_session_formula_versions
      where work_session_id=s.id and user_id=p_user and kind='CORE' and slot=p_slot order by id
    loop
      if r.formula_version_id is distinct from chosen then
        update public.work_session_formula_versions set formula_version_id=chosen
          where id=r.id and user_id=p_user;
      end if;
    end loop;
  end if;
  perform set_config('pilot.core_sync_source',prev_guard,true);
end $function$;

-- 2) R&D 실험 결정: 적용(PROMOTED)할 때 실험 버전보다 높은 번호의 버전이 이미 있으면(실험 중에 + NEW VERSION을
--    만든 경우) 실험 버전 번호를 가장 높은 번호 + 1로 올려 "적용 버전"이 되게 한다. 보관/폐기는 기존처럼 ARCHIVED.
create or replace function public.decide_formula_experiment(p_id uuid, p_decision text)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare uid uuid := auth.uid(); e public.formula_experiments; top int; mine int;
begin
  if uid is null then raise exception '로그인이 필요합니다'; end if;
  if p_decision not in ('PROMOTED','KEPT','DISCARDED') then raise exception '알 수 없는 결정입니다'; end if;
  select * into e from public.formula_experiments where id = p_id and user_id = uid for update;
  if not found then raise exception '실험을 찾을 수 없습니다'; end if;
  if e.status <> 'OPEN' then raise exception '이미 결정된 실험입니다'; end if;
  if e.version_id is null then raise exception '실험 버전이 없어 적용할 수 없습니다'; end if;
  if p_decision = 'PROMOTED' then
    select version_number into mine from public.formula_versions where id = e.version_id and user_id = uid;
    select max(version_number) into top from public.formula_versions where formula_id = e.formula_id;
    if mine is not null and top is not null and mine < top then
      update public.formula_versions set version_number = top + 1
        where id = e.version_id and user_id = uid;
    end if;
  else
    update public.formula_versions set status = 'ARCHIVED'::public.formula_status
      where id = e.version_id and user_id = uid;
  end if;
  update public.formula_experiments set status = p_decision, decided_at = now() where id = e.id;
end; $function$;
