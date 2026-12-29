-- Rollback for 20261229010000_thought_library.sql.
-- STOP: this deletes every PILOT Thought Library note. Export the thought_* tables first and get the
-- owner's approval. To only hide the feature, revert the app instead; the tables are harmless unused.
-- The thought-images bucket and its files are left in place on purpose.
drop function if exists public.thought_list_notes(text, text, uuid[], uuid, text, uuid, text, int, int);
drop table if exists public.thought_note_sources, public.thought_sources, public.thought_note_links,
  public.thought_note_tags, public.thought_tags, public.thought_note_themes, public.thought_themes,
  public.thought_notes;
drop function if exists public.thought_touch_updated_at();
drop policy if exists "thought images owner only" on storage.objects;
