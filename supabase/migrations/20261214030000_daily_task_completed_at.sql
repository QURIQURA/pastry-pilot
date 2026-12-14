-- pastry-pilot#107: Planner 완료 상태를 PILOT으로 가져오기.
-- 데일리 태스크(daily_tasks)에 완료 시각을 둔다. PILOT에서 체크하거나, Planner에서 체크된 것을 가져올 때 채운다.
-- nullable 컬럼 추가만 — 기존 행과 기존 코드에 영향 없음.
alter table public.daily_tasks add column if not exists completed_at timestamptz;
