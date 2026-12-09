-- 0012_shared_folder_comments_reactions.sql
-- Idempotent migration for Shared Folder Item Comments & IG-Style Standard Emoji Reactions (F20).
-- Permissions:
--   - Read comments & reactions: shared folder owner, editor, or viewer (only when folders.is_shared = true).
--   - Write (comment create/edit/delete & reaction toggle): strictly shared folder owner or editor (viewer is read-only).
--   - Delete comment: comment author (while owner/editor) OR folder owner (moderation).

create table if not exists public.item_comments (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.items(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 1000),
  edited_at  timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_item_comments_item_created
  on public.item_comments (item_id, created_at asc, id asc);

create index if not exists idx_item_comments_user
  on public.item_comments (user_id);

create table if not exists public.item_reactions (
  id         uuid primary key default gen_random_uuid(),
  item_id    uuid not null references public.items(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  emoji      text not null check (char_length(btrim(emoji)) between 1 and 16),
  created_at timestamptz not null default now(),
  unique (item_id, user_id, emoji)
);

create index if not exists idx_item_reactions_item
  on public.item_reactions (item_id, emoji);

create index if not exists idx_item_reactions_user
  on public.item_reactions (user_id);

-- RLS Policies (InitPlan (select auth.uid()) + private.can_access_folder + is_shared guard)
alter table public.item_comments enable row level security;

drop policy if exists item_comments_select on public.item_comments;
create policy item_comments_select on public.item_comments
  for select using (
    exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'viewer'))
    )
  );

drop policy if exists item_comments_insert on public.item_comments;
create policy item_comments_insert on public.item_comments
  for insert with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'editor'))
    )
  );

drop policy if exists item_comments_update on public.item_comments;
create policy item_comments_update on public.item_comments
  for update using (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'editor'))
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'editor'))
    )
  );

drop policy if exists item_comments_delete on public.item_comments;
create policy item_comments_delete on public.item_comments
  for delete using (
    (
      user_id = (select auth.uid())
      and exists (
        select 1
          from public.items i
          join public.folders f on f.id = i.folder_id
         where i.id = item_id
           and f.is_shared = true
           and (select private.can_access_folder(i.folder_id, 'editor'))
      )
    )
    or exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and f.owner_id = (select auth.uid())
    )
  );

alter table public.item_reactions enable row level security;

drop policy if exists item_reactions_select on public.item_reactions;
create policy item_reactions_select on public.item_reactions
  for select using (
    exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'viewer'))
    )
  );

drop policy if exists item_reactions_insert on public.item_reactions;
create policy item_reactions_insert on public.item_reactions
  for insert with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'editor'))
    )
  );

drop policy if exists item_reactions_delete on public.item_reactions;
create policy item_reactions_delete on public.item_reactions
  for delete using (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
        join public.folders f on f.id = i.folder_id
       where i.id = item_id
         and f.is_shared = true
         and (select private.can_access_folder(i.folder_id, 'editor'))
    )
  );

-- Realtime publication + REPLICA IDENTITY FULL (ensures DELETE emits item_id to collaborators)
alter table if exists public.item_comments replica identity full;
alter table if exists public.item_reactions replica identity full;

do $$
declare
  tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array['item_comments', 'item_reactions'] loop
      if not exists (
        select 1
          from pg_publication_tables
         where pubname = 'supabase_realtime'
           and schemaname = 'public'
           and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end
$$;

-- Atomic SQL aggregation for batched item summaries (avoids PostgREST 1000-row cap)
create or replace function public.get_items_engagement_summary(p_item_ids uuid[])
returns table (
  item_id uuid,
  comment_count int,
  reaction_summary jsonb
)
language sql
security definer
stable
set search_path = ''
as $$
  with targets as (
    select unnest(coalesce(p_item_ids, '{}'::uuid[])) as item_id
  ),
  c_agg as (
    select c.item_id, count(*)::int as cnt
      from public.item_comments c
     where c.item_id = any(coalesce(p_item_ids, '{}'::uuid[]))
     group by c.item_id
  ),
  r_counts as (
    select r.item_id, r.emoji, count(*)::int as cnt
      from public.item_reactions r
     where r.item_id = any(coalesce(p_item_ids, '{}'::uuid[]))
     group by r.item_id, r.emoji
  ),
  r_ranked as (
    select
      rc.item_id,
      rc.emoji,
      rc.cnt,
      row_number() over (partition by rc.item_id order by rc.cnt desc, rc.emoji asc) as rn
    from r_counts rc
  ),
  r_agg as (
    select
      rr.item_id,
      jsonb_agg(
        jsonb_build_object('emoji', rr.emoji, 'count', rr.cnt)
        order by rr.cnt desc, rr.emoji asc
      ) as summary
      from r_ranked rr
     where rr.rn <= 6
     group by rr.item_id
  )
  select
    t.item_id,
    coalesce(ca.cnt, 0)::int as comment_count,
    coalesce(ra.summary, '[]'::jsonb) as reaction_summary
  from targets t
  left join c_agg ca on ca.item_id = t.item_id
  left join r_agg ra on ra.item_id = t.item_id;
$$;

revoke all on function public.get_items_engagement_summary(uuid[]) from PUBLIC, anon, authenticated;
grant execute on function public.get_items_engagement_summary(uuid[]) to service_role;

-- Atomic toggle + cap enforcement preventing concurrent unique-constraint 500s and cap races
create or replace function public.toggle_item_reaction_atomic(
  p_item_id uuid,
  p_user_id uuid,
  p_emoji text,
  p_max_per_user int default 10,
  p_max_types_per_item int default 24
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_id uuid;
  v_user_cnt int;
  v_total_cnt int;
  v_has_emoji boolean;
begin
  perform pg_advisory_xact_lock(hashtext('item_reaction:' || p_item_id::text));

  delete from public.item_reactions
   where item_id = p_item_id
     and user_id = p_user_id
     and emoji = p_emoji
  returning id into v_deleted_id;

  if v_deleted_id is not null then
    return jsonb_build_object('active', false, 'error_code', null);
  end if;

  select count(distinct emoji)::int
    into v_user_cnt
    from public.item_reactions
   where item_id = p_item_id
     and user_id = p_user_id;

  if v_user_cnt >= greatest(1, p_max_per_user) then
    return jsonb_build_object('active', false, 'error_code', 'user_cap');
  end if;

  select
    count(distinct emoji)::int,
    bool_or(emoji = p_emoji)
    into v_total_cnt, v_has_emoji
    from public.item_reactions
   where item_id = p_item_id;

  if coalesce(v_has_emoji, false) = false and coalesce(v_total_cnt, 0) >= greatest(1, p_max_types_per_item) then
    return jsonb_build_object('active', false, 'error_code', 'item_cap');
  end if;

  insert into public.item_reactions (item_id, user_id, emoji)
  values (p_item_id, p_user_id, p_emoji)
  on conflict (item_id, user_id, emoji) do nothing;

  return jsonb_build_object('active', true, 'error_code', null);
end;
$$;

revoke all on function public.toggle_item_reaction_atomic(uuid, uuid, text, int, int) from PUBLIC, anon, authenticated;
grant execute on function public.toggle_item_reaction_atomic(uuid, uuid, text, int, int) to service_role;

notify pgrst, 'reload schema';
