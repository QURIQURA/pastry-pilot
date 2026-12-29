-- Workspace links (20261229030000): two-way links, ownership, board version, Themes and Tags.
\set A '53e168e4-72aa-418e-812a-6caaf315a205'
\set B '00000000-0000-0000-0000-0000000000b2'
begin;
create or replace function pg_temp.ok(c boolean, m text) returns void language plpgsql as
  $$ begin if c is not true then raise exception 'FAILED: %', m; end if; end $$;
create or replace function pg_temp.fails(q text, m text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then return; end;
  raise exception 'FAILED (was allowed): %', m;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'A', true);
insert into thought_notes(id, title) values ('a0000000-0000-4000-8000-000000000011', 'Note A'), ('a0000000-0000-4000-8000-000000000012', 'Note A2');
insert into thought_themes(id, name) values ('a1000000-0000-4000-8000-000000000011', 'Theme A');
insert into thought_tags(id, name) values ('a2000000-0000-4000-8000-000000000011', 'tag-a');
insert into thought_sources(id, title) values ('a3000000-0000-4000-8000-000000000011', 'Source A');
insert into design_moodboards(id, user_id, title, kind, mindmap) values
  ('d0000000-0000-4000-8000-000000000011', auth.uid(), 'Map A', 'MIND', '{"nodes":[{"id":"n-1"}]}');
insert into workspace_links(note_id, board_id, element_id) values
  ('a0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000011', 'n-1'),
  ('a0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000011', null);
insert into workspace_links(note_id, task_id) values ('a0000000-0000-4000-8000-000000000011', 'e0000000-0000-4000-8000-000000000011');
insert into workspace_links(board_id, task_id) values ('d0000000-0000-4000-8000-000000000011', 'e0000000-0000-4000-8000-000000000011');
insert into design_board_themes(board_id, theme_id) values ('d0000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000011');
insert into design_board_tags(board_id, tag_id) values ('d0000000-0000-4000-8000-000000000011', 'a2000000-0000-4000-8000-000000000011');
insert into thought_source_themes(source_id, theme_id) values ('a3000000-0000-4000-8000-000000000011', 'a1000000-0000-4000-8000-000000000011');

select pg_temp.fails($q$insert into workspace_links(note_id, board_id) values
  ('a0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000011')$q$, 'same whole-board link twice');
select pg_temp.fails($q$insert into workspace_links(note_id) values ('a0000000-0000-4000-8000-000000000011')$q$, 'link with one end');
select pg_temp.fails($q$insert into workspace_links(note_id, board_id, task_id) values
  ('a0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000011', gen_random_uuid())$q$, 'link with three ends');
select pg_temp.fails($q$insert into workspace_links(board_id, element_id, task_id) values
  ('d0000000-0000-4000-8000-000000000011', 'n-1', gen_random_uuid())$q$, 'element without a note');

-- the version moves only when the board content changes, and a stale save changes nothing
update design_moodboards set title = 'Map A2', archived = true where id = 'd0000000-0000-4000-8000-000000000011';
select pg_temp.ok((select content_version = 0 from design_moodboards where id = 'd0000000-0000-4000-8000-000000000011'), 'rename keeps the version');
update design_moodboards set mindmap = '{"nodes":[]}' where id = 'd0000000-0000-4000-8000-000000000011' and content_version = 0;
select pg_temp.ok((select content_version = 1 from design_moodboards where id = 'd0000000-0000-4000-8000-000000000011'), 'content change raises the version');
update design_moodboards set mindmap = '{"nodes":[{"id":"old"}]}' where id = 'd0000000-0000-4000-8000-000000000011' and content_version = 0;
select pg_temp.ok((select mindmap = '{"nodes":[]}'::jsonb from design_moodboards where id = 'd0000000-0000-4000-8000-000000000011'), 'stale save is ignored');
select pg_temp.ok((select count(*) from workspace_links) = 4, 'links survive a removed node and an archived board');

-- another owner
select set_config('request.jwt.claim.sub', :'B', true);
select pg_temp.ok((select count(*) from workspace_links) = 0, 'B cannot read A links');
select pg_temp.ok((select count(*) from design_board_themes) + (select count(*) from design_board_tags)
  + (select count(*) from thought_source_themes) = 0, 'B cannot read A themes and tags of boards');
insert into thought_notes(id, title) values ('b0000000-0000-4000-8000-000000000011', 'Note B');
select pg_temp.fails($q$insert into workspace_links(note_id, board_id) values
  ('b0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000011')$q$, 'link to another owner board');
select pg_temp.fails($q$insert into workspace_links(note_id, task_id) values
  ('a0000000-0000-4000-8000-000000000011', gen_random_uuid())$q$, 'link from another owner note');
select pg_temp.fails($q$insert into workspace_links(user_id, note_id, task_id) values
  ('$q$ || :'A' || $q$', 'a0000000-0000-4000-8000-000000000011', gen_random_uuid())$q$, 'link as another owner');

-- unlinking keeps the originals; deleting an original removes only its links
select set_config('request.jwt.claim.sub', :'A', true);
delete from workspace_links where element_id = 'n-1';
select pg_temp.ok((select count(*) from thought_notes) = 2, 'unlinking keeps the notes');
delete from thought_notes where id = 'a0000000-0000-4000-8000-000000000011';
select pg_temp.ok((select count(*) from workspace_links) = 1, 'a deleted note takes only its own links');
select pg_temp.ok((select count(*) from design_moodboards where id = 'd0000000-0000-4000-8000-000000000011') = 1, 'the board stays');
reset role;
select pg_temp.ok(not has_table_privilege('anon', 'public.workspace_links', 'select'), 'anon cannot select');
rollback;
