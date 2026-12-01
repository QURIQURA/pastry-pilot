-- Link product categories to Settings > Product Lines (pastry-pilot#100).
-- Product lines live in pilot_settings.product_lines (JSON array of {key,label,active}),
-- so a category stores the line's stable key. Renaming a line keeps the link; null = not linked.
alter table public.categories add column if not exists product_line_key text;

-- Backfill only exact name matches (e.g. category "Confectionery Box" -> line "Confectionery Box").
-- Other categories (e.g. "Secret Mission") stay unlinked until assigned in Settings.
update public.categories c
set product_line_key = line->>'key'
from public.pilot_settings s,
     jsonb_array_elements(case when jsonb_typeof(s.product_lines) = 'array' then s.product_lines else '[]'::jsonb end) line
where c.user_id = s.user_id
  and c.product_line_key is null
  and lower(trim(c.name)) = lower(trim(line->>'label'));
