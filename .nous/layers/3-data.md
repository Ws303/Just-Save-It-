# Layer 3: Data (Database, Storage, Auth SDKs & Offline Queues)

- **Responsibility:** PostgreSQL/Supabase queries, LocalDev fallback emulation, client SWR caches, offline queues, and auth token persistence.
- **Forbidden:** Business-rule bypassing or cross-account cache/queue leakage.

## Schemas, Repositories & Client Stores
- **Supabase PostgreSQL (`supabase/migrations/0001..0017`, `backend/Database/schema.sql`):**
  - 18 tables: `profiles`, `folders`, `folder_members`, `folder_invites` (`0010`: nullable `expires_at`), `items` (`0007`: `is_favorite`; `0011`: `is_pinned`, `pinned_at`, `idx_items_folder_pinned`; `0016`: dropped `uniq_owner_url`, added non-unique `idx_items_owner_url_hash`), `item_comments` & `item_reactions` (`0012`: `REPLICA IDENTITY FULL` + `supabase_realtime` + `viewer`/`editor`/`owner` RLS; `0013`: universal private/inbox; `0014`: account cleanup), `tags`, `item_tags`, `reminders`, `devices`, `daily_ai_usage`, `api_tokens`, `beta_feedback`, and `0017_mcp_oauth21.sql` (`mcp_oauth_clients`, `mcp_oauth_requests`, `mcp_oauth_codes`, `mcp_oauth_tokens` with `(select auth.uid())` RLS and extended `delete_user_account_data`).
  - SQL Functions & RPCs: `canonicalize_url` (`0015`: regex `COLLATE "C"` so PCRE range works identically under cloud collations), `search_user_items_for_user` (`0011`: pinned-first ordering + folder-scoped cursor `c.folder_id = p_folder_id`), `accept_invite_for_user` (`0010`: `expires_at IS NULL OR expires_at > now()`).
- **Backend Data Layer (`backend/Database/`):**
  - `client.py` + `supabase_client.py` + `local_db.py` (`LocalDevDatabase` zero-config JSON store supporting `0001..0017` incl. `NON_UUID_PK_TABLES` & `family_id`, intentionally omits `.rpc()` so Python fallback paths are tested).
  - `repository.py` (`create_or_bump_item` separate-row insert returning `total_copies`/`existing_items`, `find_duplicate_items_for_user`, `list_and_search_items` with folder-scoped cursor fallback, `update_item_for_user`, `delete_item_for_user`).
- **Client Data & Auth Adapters:**
  - Web: `frontend/src/services/apiClient.js` (SWR cache, `summary_language`, field/delta optimistic rollback, targeted Realtime delta sync, MCP PAT + OAuth connections/clients + consent decision endpoints with 404/410 session cleanup) + `supabaseAuth.js` (`30d` persisted session, single-attempt SDK `getSession()` reuse >120s, `status: 0` on transient/network errors, `?section=mcp` redirect preservation).
  - Mobile: `mobile/src/api.ts` (pure-JS `decodeBase64Utf8`, 0 `Buffer`, `expectedRefreshToken` CAS, offline queue duplicate URL preservation, MCP PAT + OAuth connection/manual client endpoints) + `mobile/src/engagementApi.ts` + `mobile/src/realtimeEngagement.ts` + `mobile/src/storage.ts` (FIFO `_authStorageQueue`, `authGeneration` fencing, Web SecureStore skip + slim `<1500B` native session, `sharedAuth.saveLanguage`).
  - Extension: `extension/i18n.js` (`jsi_ui_lang`), `extension/api.js` (FIFO `_authMutationQueue`, `_clearEpoch`/`_loginSeq`, offline queue duplicate preservation & workspace cache session fallback).
  - iOS Share Extension: `mobile/ios/SherlinkShareExtension/ShareModels.swift` (`deduplicated: Bool?`, `total_copies: Int?`, `existing_items`, bilingual `kQuickSaveTags`) + `ShareKeychainStore.swift` (`ShareL10n`) + `ShareApiClient.swift`.
