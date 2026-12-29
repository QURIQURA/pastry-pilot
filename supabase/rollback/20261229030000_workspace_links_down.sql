-- Undo 20261229030000_workspace_links.sql. Deletes every note/board/task link, board Theme and Tag,
-- and the archive, pin and progress flags. Notes, boards and tasks stay. Needs the owner's approval.
drop table if exists public.workspace_links, public.design_board_themes, public.design_board_tags,
  public.thought_source_themes;
drop trigger if exists design_moodboards_version on public.design_moodboards;
drop function if exists public.design_board_bump_version();
alter table public.design_moodboards drop column if exists pinned, drop column if exists archived,
  drop column if exists in_progress, drop column if exists last_opened_at, drop column if exists content_version;
alter table public.thought_notes drop column if exists in_progress;
