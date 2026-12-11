-- 0016: Allow saving the same URL multiple times per user as separate item rows.

alter table public.items drop constraint if exists uniq_owner_url;
drop index if exists public.uniq_owner_url;

create index if not exists idx_items_owner_url_hash
  on public.items (owner_id, url_hash);
