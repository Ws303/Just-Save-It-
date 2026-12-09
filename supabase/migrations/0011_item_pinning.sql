-- 0011_item_pinning.sql: Add per-item folder pinning support (FEAT-03)

ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_items_folder_pinned
  ON public.items (folder_id, is_pinned DESC, pinned_at DESC, saved_at DESC)
  WHERE is_pinned = TRUE;

-- Update search_user_items_for_user RPC so folder listings prioritize pinned items
CREATE OR REPLACE FUNCTION public.search_user_items_for_user(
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
RETURNS SETOF public.items
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT i.*
    FROM public.items i
   WHERE (
     i.owner_id = p_user_id
     OR (
       i.folder_id IS NOT NULL
       AND (
         EXISTS (
           SELECT 1 FROM public.folders f
            WHERE f.id = i.folder_id AND f.owner_id = p_user_id
         )
         OR EXISTS (
           SELECT 1 FROM public.folder_members m
            WHERE m.folder_id = i.folder_id AND m.user_id = p_user_id
         )
       )
     )
   )
     AND (p_status IS NULL OR i.status = p_status)
     AND (p_folder_id IS NULL OR i.folder_id = p_folder_id)
     AND (p_platform IS NULL OR i.platform = p_platform)
     AND (p_content_type IS NULL OR i.content_type = p_content_type)
     AND (
       p_tag_name IS NULL
       OR btrim(p_tag_name) = ''
       OR EXISTS (
         SELECT 1
           FROM public.item_tags it
           JOIN public.tags t ON t.id = it.tag_id
          WHERE it.item_id = i.id
            AND lower(t.name) = lower(btrim(p_tag_name))
       )
     )
     AND (
       p_query IS NULL
       OR btrim(p_query) = ''
       OR i.search_tsv @@ plainto_tsquery('simple', btrim(p_query))
       OR (
         coalesce(i.title, '') || ' ' ||
         coalesce(i.description, '') || ' ' ||
         coalesce(i.note, '') || ' ' ||
         coalesce(i.ai_summary, '')
       ) ilike '%' || btrim(p_query) || '%'
       OR coalesce(i.url, '') ilike '%' || btrim(p_query) || '%'
     )
     AND (
       p_cursor_saved_at IS NULL
       OR p_cursor_id IS NULL
       OR (
         p_folder_id IS NULL
         AND (i.saved_at, i.id) < (p_cursor_saved_at, p_cursor_id)
       )
       OR (
         p_folder_id IS NOT NULL
         AND (
           i.is_pinned,
           coalesce(i.pinned_at, '-infinity'::timestamptz),
           i.saved_at,
           i.id
         ) < (
           coalesce((SELECT c.is_pinned FROM public.items c WHERE c.id = p_cursor_id AND c.folder_id = p_folder_id), false),
           coalesce((SELECT c.pinned_at FROM public.items c WHERE c.id = p_cursor_id AND c.folder_id = p_folder_id), '-infinity'::timestamptz),
           coalesce((SELECT c.saved_at FROM public.items c WHERE c.id = p_cursor_id AND c.folder_id = p_folder_id), p_cursor_saved_at),
           p_cursor_id
         )
       )
     )
   ORDER BY
     (CASE WHEN p_folder_id IS NOT NULL AND i.is_pinned THEN 0 ELSE 1 END) ASC,
     (CASE WHEN p_folder_id IS NOT NULL THEN i.pinned_at END) DESC NULLS LAST,
     i.saved_at DESC,
     i.id DESC
   LIMIT greatest(1, least(coalesce(p_limit, 20), 100))
   OFFSET CASE
     WHEN p_cursor_saved_at IS NOT NULL AND p_cursor_id IS NOT NULL THEN 0
     ELSE greatest(0, coalesce(p_offset, 0))
   END;
$$;

REVOKE ALL ON FUNCTION public.search_user_items_for_user(uuid, text, uuid, text, public.item_status, text, text, timestamptz, uuid, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_user_items_for_user(uuid, text, uuid, text, public.item_status, text, text, timestamptz, uuid, int, int) TO service_role;
