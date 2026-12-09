# Layer 3: Data (Database, Storage, Auth SDKs & Offline Queues)

- **Responsibility:** PostgreSQL/Supabase queries, LocalDev fallback emulation, client SWR caches, offline queues, and auth token persistence.
- **Forbidden:** Business-rule bypassing or cross-account cache/queue leakage.

## Schemas, Repositories & Client Stores
- **Supabase PostgreSQL (`supabase/migrations/0001..0012`, `backend/Database/schema.sql`):**
  - 14 tables: `profiles`, `folders`, `folder_members`, `folder_invites` (`0010`: nullable `expires_at`), `items` (`0007`: `is_favorite`; `0011`: `is_pinned`, `pinned_at`, `idx_items_folder_pinned`), `item_comments` & `item_reactions` (`0012`: `REPLICA IDENTITY FULL` + `supabase_realtime` + `viewer`/`editor`/`owner` RLS), `tags`, `item_tags`, `reminders`, `devices`, `daily_ai_usage`, `api_tokens`, `beta_feedback`.
  - RPCs: `search_user_items_for_user` (`0011`: pinned-first ordering + folder-scoped cursor `c.folder_id = p_folder_id`), `accept_invite_for_user` (`0010`: `expires_at IS NULL OR expires_at > now()`).
- **Backend Data Layer (`backend/Database/`):**
  - `client.py` + `supabase_client.py` + `local_db.py` (`LocalDevDatabase` zero-config JSON store, intentionally omits `.rpc()` so Python fallback paths are tested).
  - `repository.py` (`create_or_bump_item`, `list_and_search_items` with folder-scoped cursor fallback, `update_item_for_user`, `delete_item_for_user`).
- **Client Data & Auth Adapters:**
  - Web: `frontend/src/services/apiClient.js` (SWR cache, field-scoped & delta-scoped optimistic rollback, targeted Realtime delta sync without full workspace reloads on engagement events) + `supabaseAuth.js` (SDK `getSession()` reuse >120s, `status: 0` on transient/network errors).
  - Mobile: `mobile/src/api.ts` (pure-JS `decodeBase64Utf8`, 0 `Buffer`, `expectedRefreshToken` CAS) + `mobile/src/engagementApi.ts` (F20 comments/reactions REST client) + `mobile/src/realtimeEngagement.ts` (item-scoped Phoenix WebSocket for `item_comments`/`item_reactions` while detail focused) + `mobile/src/storage.ts` (FIFO `_authStorageQueue`, `authGeneration` fencing, `videoPreviewMode`).
  - Extension: `extension/api.js` (FIFO `_authMutationQueue`, `_clearEpoch`/`_loginSeq`, offline queue).
  - iOS Share Extension: `mobile/ios/SherlinkShareExtension/ShareModels.swift` (`deduplicated: Bool?`) + `ShareApiClient.swift`.
