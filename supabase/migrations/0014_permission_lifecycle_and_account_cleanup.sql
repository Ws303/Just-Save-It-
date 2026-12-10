-- 0014_permission_lifecycle_and_account_cleanup.sql
-- Idempotent migration aligning public.items RLS & search_user_items_for_user RPC
-- with 0013_universal_item_comments_reactions.sql, adding Folder Owner item moderation,
-- and adding atomic delete_user_account_data(p_user_id uuid) RPC for scalable account deletion.

-- 1. Align public.items RLS policies:
--    - Uncategorized items (folder_id IS NULL): strictly owner_id = auth.uid().
--    - Folder items (folder_id IS NOT NULL): strictly derived via private.can_access_folder
--      and folders.owner_id, so moving an item or removing a member revokes access immediately.
drop policy if exists items_select on public.items;
create policy items_select on public.items
  for select using (
    (folder_id is null and owner_id = (select auth.uid()))
    or (folder_id is not null and (select private.can_access_folder(folder_id)))
  );

drop policy if exists items_update on public.items;
create policy items_update on public.items
  for update using (
    (folder_id is null and owner_id = (select auth.uid()))
    or (folder_id is not null and (select private.can_access_folder(folder_id, 'editor')))
  )
  with check (
    (
      folder_id is null
      and owner_id = (select auth.uid())
    )
    or (
      folder_id is not null
      and (select private.can_access_folder(folder_id, 'editor'))
    )
  );

drop policy if exists items_delete on public.items;
create policy items_delete on public.items
  for delete using (
    (folder_id is null and owner_id = (select auth.uid()))
    or (
      folder_id is not null
      and (
        exists (
          select 1 from public.folders f
           where f.id = folder_id and f.owner_id = (select auth.uid())
        )
        or (
          owner_id = (select auth.uid())
          and (select private.can_access_folder(folder_id, 'editor'))
        )
      )
    )
  );

-- 2. Align search_user_items_for_user RPC with the same folder-based invariant
create or replace function public.search_user_items_for_user(
  p_user_id uuid,
  p_query text default null,
  p_folder_id uuid default null,
  p_tag_name text default null,
  p_status public.item_status default null,
  p_platform text default null,
  p_content_type text default null,
  p_cursor_saved_at timestamptz default null,
  p_cursor_id uuid default null,
  p_limit int default 20,
  p_offset int default 0
)
returns setof public.items
language sql
security definer
stable
set search_path = ''
as $$
  select i.*
    from public.items i
   where (
     (i.folder_id is null and i.owner_id = p_user_id)
     or (
       i.folder_id is not null
       and (
         exists (
           select 1 from public.folders f
            where f.id = i.folder_id and f.owner_id = p_user_id
         )
         or exists (
           select 1 from public.folder_members m
            where m.folder_id = i.folder_id and m.user_id = p_user_id
         )
       )
     )
   )
     and (p_status is null or i.status = p_status)
     and (p_folder_id is null or i.folder_id = p_folder_id)
     and (p_platform is null or i.platform = p_platform)
     and (p_content_type is null or i.content_type = p_content_type)
     and (
       p_tag_name is null
       or btrim(p_tag_name) = ''
       or exists (
         select 1
           from public.item_tags it
           join public.tags t on t.id = it.tag_id
          where it.item_id = i.id
            and lower(t.name) = lower(btrim(p_tag_name))
       )
     )
     and (
       p_query is null
       or btrim(p_query) = ''
       or i.search_tsv @@ plainto_tsquery('simple', btrim(p_query))
       or (
         coalesce(i.title, '') || ' ' ||
         coalesce(i.description, '') || ' ' ||
         coalesce(i.note, '') || ' ' ||
         coalesce(i.ai_summary, '')
       ) ilike '%' || btrim(p_query) || '%'
       or coalesce(i.url, '') ilike '%' || btrim(p_query) || '%'
     )
     and (
       p_cursor_saved_at is null
       or p_cursor_id is null
       or (
         p_folder_id is null
         and (i.saved_at, i.id) < (p_cursor_saved_at, p_cursor_id)
       )
       or (
         p_folder_id is not null
         and (
           i.is_pinned,
           coalesce(i.pinned_at, '-infinity'::timestamptz),
           i.saved_at,
           i.id
         ) < (
           coalesce((select c.is_pinned from public.items c where c.id = p_cursor_id and c.folder_id = p_folder_id), false),
           coalesce((select c.pinned_at from public.items c where c.id = p_cursor_id and c.folder_id = p_folder_id), '-infinity'::timestamptz),
           coalesce((select c.saved_at from public.items c where c.id = p_cursor_id and c.folder_id = p_folder_id), p_cursor_saved_at),
           p_cursor_id
         )
       )
     )
   order by
     (case when p_folder_id is not null and i.is_pinned then 0 else 1 end) asc,
     (case when p_folder_id is not null then i.pinned_at end) desc nulls last,
     i.saved_at desc,
     i.id desc
   limit greatest(1, least(coalesce(p_limit, 20), 100))
   offset case
     when p_cursor_saved_at is not null and p_cursor_id is not null then 0
     else greatest(0, coalesce(p_offset, 0))
   end;
$$;

revoke all on function public.search_user_items_for_user(uuid, text, uuid, text, public.item_status, text, text, timestamptz, uuid, int, int) from PUBLIC, anon, authenticated;
grant execute on function public.search_user_items_for_user(uuid, text, uuid, text, public.item_status, text, text, timestamptz, uuid, int, int) to service_role;

-- 3. Atomic server-side account deletion RPC (avoids PostgREST 1,000-row cap & URL length limits)
create or replace function public.delete_user_account_data(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.reminders where user_id = p_user_id;
  delete from public.item_comments where user_id = p_user_id;
  delete from public.item_reactions where user_id = p_user_id;

  delete from public.reminders
   where item_id in (select id from public.items where owner_id = p_user_id);
  delete from public.item_tags
   where item_id in (select id from public.items where owner_id = p_user_id);
  delete from public.item_comments
   where item_id in (select id from public.items where owner_id = p_user_id);
  delete from public.item_reactions
   where item_id in (select id from public.items where owner_id = p_user_id);

  delete from public.items where owner_id = p_user_id;
  delete from public.tags where owner_id = p_user_id;

  delete from public.folder_invites where created_by = p_user_id;
  delete from public.folder_members where user_id = p_user_id;
  delete from public.folder_invites
   where folder_id in (select id from public.folders where owner_id = p_user_id);
  delete from public.folder_members
   where folder_id in (select id from public.folders where owner_id = p_user_id);

  delete from public.folders where owner_id = p_user_id;
  delete from public.devices where user_id = p_user_id;
  delete from public.daily_ai_usage where user_id = p_user_id;
  delete from public.api_tokens where user_id = p_user_id;
  delete from public.beta_feedback where user_id = p_user_id;
  delete from public.profiles where id = p_user_id;

  return true;
end;
$$;

revoke all on function public.delete_user_account_data(uuid) from PUBLIC, anon, authenticated;
grant execute on function public.delete_user_account_data(uuid) to service_role;

notify pgrst, 'reload schema';
