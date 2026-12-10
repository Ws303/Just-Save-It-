-- 0013_universal_item_comments_reactions.sql
-- Idempotent migration extending F20 item_comments & item_reactions RLS policies
-- to ALL accessible items (inbox/uncategorized, private folders, and shared folders).
-- Security invariant:
--   - When i.folder_id IS NULL (inbox): strictly i.owner_id = auth.uid().
--   - When i.folder_id IS NOT NULL: derived strictly via private.can_access_folder / folders.owner_id,
--     so moving an item into a private folder immediately revokes former collaborators.
--   - View-only shared folder collaborators remain strictly read-only.

drop policy if exists item_comments_select on public.item_comments;
create policy item_comments_select on public.item_comments
  for select using (
    exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'viewer')))
         )
    )
  );

drop policy if exists item_comments_insert on public.item_comments;
create policy item_comments_insert on public.item_comments
  for insert with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
         )
    )
  );

drop policy if exists item_comments_update on public.item_comments;
create policy item_comments_update on public.item_comments
  for update using (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
         )
    )
  )
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
         )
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
         where i.id = item_id
           and (
             (i.folder_id is null and i.owner_id = (select auth.uid()))
             or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
           )
      )
    )
    or exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (
             i.folder_id is not null
             and exists (
               select 1
                 from public.folders f
                where f.id = i.folder_id
                  and f.owner_id = (select auth.uid())
             )
           )
         )
    )
  );

drop policy if exists item_reactions_select on public.item_reactions;
create policy item_reactions_select on public.item_reactions
  for select using (
    exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'viewer')))
         )
    )
  );

drop policy if exists item_reactions_insert on public.item_reactions;
create policy item_reactions_insert on public.item_reactions
  for insert with check (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
         )
    )
  );

drop policy if exists item_reactions_delete on public.item_reactions;
create policy item_reactions_delete on public.item_reactions
  for delete using (
    user_id = (select auth.uid())
    and exists (
      select 1
        from public.items i
       where i.id = item_id
         and (
           (i.folder_id is null and i.owner_id = (select auth.uid()))
           or (i.folder_id is not null and (select private.can_access_folder(i.folder_id, 'editor')))
         )
    )
  );

notify pgrst, 'reload schema';
