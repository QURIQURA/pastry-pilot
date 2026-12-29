-- Connected Workspace, Phase 3: two-way links between notes, boards and Planner tasks; boards in
-- Themes and Tags; board archive; protection against two windows overwriting one board.
-- Spec: docs/CONNECTED_WORKSPACE.md. The other app has the same migration with its own access rule.
-- Additive only: no existing row, JSON or Storage path is changed.
-- Undo: supabase/rollback/20261229030000_workspace_links_down.sql

-- Boards: new columns only.
alter table public.design_moodboards add column if not exists pinned boolean not null default false;
alter table public.design_moodboards add column if not exists archived boolean not null default false;
alter table public.design_moodboards add column if not exists in_progress boolean not null default false;
alter table public.design_moodboards add column if not exists last_opened_at timestamptz;
alter table public.design_moodboards add column if not exists content_version integer not null default 0;
-- "In progress" is always set by the person, never guessed from dates.
alter table public.thought_notes add column if not exists in_progress boolean not null default false;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'design_moodboards_id_user_key') then
    alter table public.design_moodboards add constraint design_moodboards_id_user_key unique (id, user_id);
  end if;
end $$;

-- content_version goes up by one whenever a Mindmap or Value Matrix changes. The app saves with the
-- version it loaded, so a window holding an older copy cannot silently overwrite a newer one.
create or replace function public.design_board_bump_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.mindmap is distinct from old.mindmap or new.matrix is distinct from old.matrix then
    new.content_version := old.content_version + 1;
  else
    new.content_version := old.content_version;
  end if;
  return new;
end $$;
create or replace trigger design_moodboards_version before update on public.design_moodboards
  for each row execute function public.design_board_bump_version();

-- One row = one link between exactly two of: note, board, Planner task.
--   note + board (element_id = a node, card or item inside the board, or null for the whole board)
--   note + task, board + task (tasks of a single node or card stay in the board JSON, meta.taskIds)
-- Note to note stays in thought_note_links. Deleting a link never deletes what it points to.
-- task_id has no foreign key: Planner tasks belong to WANN and are always read from there.
create table if not exists public.workspace_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note_id uuid,
  board_id uuid,
  element_id text,
  task_id uuid,
  created_at timestamptz not null default now(),
  constraint workspace_links_two_ends check (num_nonnulls(note_id, board_id, task_id) = 2),
  constraint workspace_links_element check (
    element_id is null
    or (note_id is not null and board_id is not null and length(element_id) between 1 and 200)
  ),
  constraint workspace_links_unique unique nulls not distinct (user_id, note_id, board_id, element_id, task_id),
  foreign key (note_id, user_id) references public.thought_notes(id, user_id) on delete cascade,
  foreign key (board_id, user_id) references public.design_moodboards(id, user_id) on delete cascade
);
create index if not exists workspace_links_note_idx on public.workspace_links (note_id);
create index if not exists workspace_links_board_idx on public.workspace_links (board_id);

create table if not exists public.design_board_themes (
  user_id uuid not null default auth.uid(),
  board_id uuid not null,
  theme_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (board_id, theme_id),
  foreign key (board_id, user_id) references public.design_moodboards(id, user_id) on delete cascade,
  foreign key (theme_id, user_id) references public.thought_themes(id, user_id) on delete cascade
);
create index if not exists design_board_themes_theme_idx on public.design_board_themes (theme_id);

create table if not exists public.design_board_tags (
  user_id uuid not null default auth.uid(),
  board_id uuid not null,
  tag_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (board_id, tag_id),
  foreign key (board_id, user_id) references public.design_moodboards(id, user_id) on delete cascade,
  foreign key (tag_id, user_id) references public.thought_tags(id, user_id) on delete cascade
);
create index if not exists design_board_tags_tag_idx on public.design_board_tags (tag_id);

create table if not exists public.thought_source_themes (
  user_id uuid not null default auth.uid(),
  source_id uuid not null,
  theme_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (source_id, theme_id),
  foreign key (source_id, user_id) references public.thought_sources(id, user_id) on delete cascade,
  foreign key (theme_id, user_id) references public.thought_themes(id, user_id) on delete cascade
);
create index if not exists thought_source_themes_theme_idx on public.thought_source_themes (theme_id);

-- Owner only. No access without signing in.
do $$
declare
  t text;
begin
  foreach t in array array['workspace_links','design_board_themes','design_board_tags','thought_source_themes']
  loop
    execute format('alter table public.%I enable row level security', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t
                   and policyname = 'workspace owner only') then
      execute format(
        'create policy "workspace owner only" on public.%I for all to authenticated '
        'using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    end if;
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
