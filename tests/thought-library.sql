-- Thought Library (20261229010000): owner isolation, relation integrity, search, private images.
begin;
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as
  $$ begin if c is not true then raise exception 'FAILED: %', m; end if; end $$;
create or replace function pg_temp.fails(q text, m text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then return; end;
  raise exception 'FAILED (was allowed): %', m;
end $$;

-- owner A
set local role authenticated;
select set_config('request.jwt.claim.sub', '53e168e4-72aa-418e-812a-6caaf315a205', true);
insert into thought_notes(id, title, content) values
  ('a0000000-0000-4000-8000-000000000001', '한국 전통 가공 기법', '당침과 발효 100%_test'),
  ('a0000000-0000-4000-8000-000000000002', 'Seasonal produce', 'finger lime');
insert into thought_themes(id, name) values ('a1000000-0000-4000-8000-000000000001', 'Brand');
insert into thought_themes(id, name, parent_id, representative_note_id) values
  ('a1000000-0000-4000-8000-000000000002', 'Product', 'a1000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-000000000001');
insert into thought_note_themes(note_id, theme_id) values
  ('a0000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002');
insert into thought_note_links(source_note_id, target_note_id) values
  ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002');
insert into storage.objects(bucket_id, name) values
  ('thought-images', '53e168e4-72aa-418e-812a-6caaf315a205/n/x.webp');
select pg_temp.ok((select count(*) from thought_list_notes(p_q => '전통 발효')) = 1, 'Korean substring search');
select pg_temp.ok((select count(*) from thought_list_notes(p_q => '%_t')) = 1, 'wildcards are literal');
select pg_temp.ok((select count(*) from thought_list_notes(p_view => 'inbox')) = 1, 'inbox = no type, no theme');

-- owner B sees nothing of A and cannot attach to it
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b2', true);
select pg_temp.ok((select count(*) from thought_notes) = 0, 'B cannot read A notes');
select pg_temp.ok((select count(*) from thought_note_links) = 0, 'B cannot read A links');
select pg_temp.ok((select count(*) from thought_list_notes()) = 0, 'B cannot search A notes');
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'thought-images') = 0, 'B cannot read A images');
insert into thought_notes(id, title) values ('b0000000-0000-4000-8000-000000000001', 'B');
select pg_temp.fails($q$insert into thought_note_links(source_note_id, target_note_id) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001')$q$, 'link to another owner');
select pg_temp.fails($q$insert into thought_themes(name, parent_id) values
  ('x', 'a1000000-0000-4000-8000-000000000001')$q$, 'parent theme of another owner');
select pg_temp.fails($q$insert into thought_notes(user_id, title) values
  ('53e168e4-72aa-418e-812a-6caaf315a205', 'x')$q$, 'insert as another owner');
select pg_temp.fails($q$insert into storage.objects(bucket_id, name) values
  ('thought-images', '53e168e4-72aa-418e-812a-6caaf315a205/n/y.webp')$q$, 'upload into another owner folder');

-- removing a theme or a link keeps the notes; anon has no access
select set_config('request.jwt.claim.sub', '53e168e4-72aa-418e-812a-6caaf315a205', true);
delete from thought_themes where id = 'a1000000-0000-4000-8000-000000000001';
select pg_temp.ok((select parent_id is null and user_id is not null from thought_themes
  where id = 'a1000000-0000-4000-8000-000000000002'), 'child theme survives its parent');
delete from thought_note_links;
select pg_temp.ok((select count(*) from thought_notes) = 2, 'unlinking keeps both notes');
reset role;
select pg_temp.ok(not has_table_privilege('anon', 'public.thought_notes', 'select'), 'anon cannot select');
select pg_temp.ok((select not public from storage.buckets where id = 'thought-images'), 'bucket is private');
rollback;
