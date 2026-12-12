-- 0017_mcp_oauth21.sql
-- MCP OAuth 2.1 (RFC 9728 / 8414 / 7591 / 7636 PKCE S256 / 8707 / 7009) tables,
-- RLS policies, indexes, and updated delete_user_account_data() cleanup.

-- 1. OAuth 2.1 Clients (DCR + user-created manual clients)
create table if not exists public.mcp_oauth_clients (
  client_id                  text primary key,
  client_secret_hash         text,
  client_name                text not null,
  redirect_uris              jsonb not null check (jsonb_typeof(redirect_uris) = 'array' and jsonb_array_length(redirect_uris) between 1 and 10),
  token_endpoint_auth_method text not null default 'none' check (token_endpoint_auth_method in ('none', 'client_secret_post', 'client_secret_basic')),
  grant_types                jsonb not null default '["authorization_code","refresh_token"]'::jsonb,
  scope                      text not null default 'mcp:tools',
  is_dynamic                 boolean not null default true,
  owner_user_id              uuid references public.profiles(id) on delete cascade,
  created_at                 timestamptz not null default now(),
  revoked_at                 timestamptz
);

create index if not exists mcp_oauth_clients_owner_idx
  on public.mcp_oauth_clients (owner_user_id);

-- 2. Short-lived OAuth authorization consent handoff requests (10m TTL)
create table if not exists public.mcp_oauth_requests (
  id                    uuid primary key default gen_random_uuid(),
  client_id             text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  redirect_uri          text not null,
  scope                 text not null default 'mcp:tools',
  state                 text,
  code_challenge        text not null,
  code_challenge_method text not null default 'S256' check (code_challenge_method = 'S256'),
  resource              text,
  expires_at            timestamptz not null,
  consumed_at           timestamptz,
  created_at            timestamptz not null default now()
);

create index if not exists mcp_oauth_requests_client_idx
  on public.mcp_oauth_requests (client_id);

-- 3. Single-use OAuth authorization codes (60s TTL, SHA-256 hashed)
create table if not exists public.mcp_oauth_codes (
  code_hash             text primary key,
  client_id             text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  user_id               uuid not null references public.profiles(id) on delete cascade,
  redirect_uri          text not null,
  scope                 text not null default 'mcp:tools',
  code_challenge        text not null,
  code_challenge_method text not null default 'S256' check (code_challenge_method = 'S256'),
  resource              text,
  expires_at            timestamptz not null,
  used_at               timestamptz,
  created_at            timestamptz not null default now()
);

create index if not exists mcp_oauth_codes_user_idx
  on public.mcp_oauth_codes (user_id);

create index if not exists mcp_oauth_codes_client_idx
  on public.mcp_oauth_codes (client_id);

-- 4. OAuth 2.1 access/refresh grants with rotation family replay protection
create table if not exists public.mcp_oauth_tokens (
  id                 uuid primary key default gen_random_uuid(),
  family_id          uuid not null default gen_random_uuid(),
  client_id          text not null references public.mcp_oauth_clients(client_id) on delete cascade,
  client_name        text not null,
  user_id            uuid not null references public.profiles(id) on delete cascade,
  access_token_hash  text not null unique,
  refresh_token_hash text unique,
  scope              text not null default 'mcp:tools',
  resource           text,
  access_expires_at  timestamptz not null,
  refresh_expires_at timestamptz,
  last_used_at       timestamptz,
  rotated_at         timestamptz,
  revoked_at         timestamptz,
  created_at         timestamptz not null default now()
);

create index if not exists mcp_oauth_tokens_user_active_idx
  on public.mcp_oauth_tokens (user_id, revoked_at);

create index if not exists mcp_oauth_tokens_family_idx
  on public.mcp_oauth_tokens (family_id);

create index if not exists mcp_oauth_tokens_client_idx
  on public.mcp_oauth_tokens (client_id);

-- 5. RLS Policies (InitPlan (select auth.uid()) optimization; backend service_role only for requests/codes)
alter table public.mcp_oauth_clients enable row level security;

drop policy if exists mcp_oauth_clients_owner_select on public.mcp_oauth_clients;
create policy mcp_oauth_clients_owner_select on public.mcp_oauth_clients
  for select using (owner_user_id is not null and owner_user_id = (select auth.uid()));

drop policy if exists mcp_oauth_clients_owner_update on public.mcp_oauth_clients;
create policy mcp_oauth_clients_owner_update on public.mcp_oauth_clients
  for update using (owner_user_id is not null and owner_user_id = (select auth.uid()))
  with check (owner_user_id is not null and owner_user_id = (select auth.uid()));

alter table public.mcp_oauth_requests enable row level security;
alter table public.mcp_oauth_codes enable row level security;

alter table public.mcp_oauth_tokens enable row level security;

drop policy if exists mcp_oauth_tokens_owner_select on public.mcp_oauth_tokens;
create policy mcp_oauth_tokens_owner_select on public.mcp_oauth_tokens
  for select using (user_id = (select auth.uid()));

drop policy if exists mcp_oauth_tokens_owner_update on public.mcp_oauth_tokens;
create policy mcp_oauth_tokens_owner_update on public.mcp_oauth_tokens
  for update using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 6. Extend atomic account deletion RPC with MCP OAuth cleanup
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
  delete from public.mcp_oauth_codes where user_id = p_user_id;
  delete from public.mcp_oauth_tokens where user_id = p_user_id;
  delete from public.mcp_oauth_clients where owner_user_id = p_user_id;
  delete from public.beta_feedback where user_id = p_user_id;
  delete from public.profiles where id = p_user_id;

  return true;
end;
$$;

revoke all on function public.delete_user_account_data(uuid) from PUBLIC, anon, authenticated;
grant execute on function public.delete_user_account_data(uuid) to service_role;

notify pgrst, 'reload schema';
