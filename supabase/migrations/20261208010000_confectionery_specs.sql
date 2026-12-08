-- 2026-12-08 (Issue #102): 공용 완성 규격에 CONFECTIONERY 그룹 추가.
-- 정과 같은 바이트 사이즈 제품은 케익 사이즈가 필요 없다. CONFECTIONERY 규격은 이름 + 개당 중량(weight_g)
-- + 개수(servings 칸 재사용)로 정의하고, product line이 confectionery인 카테고리의 제품만 이 규격을 고른다.
-- 기존 CAKE/FREE/CUSTOM 행은 그대로. 데이터 삭제/수정 없음.
alter table public.cake_sizes drop constraint if exists cake_sizes_kind_check;
alter table public.cake_sizes
  add constraint cake_sizes_kind_check check (kind in ('CAKE', 'FREE', 'CUSTOM', 'CONFECTIONERY'));
