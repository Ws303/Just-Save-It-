# Layer 2: Brain (Domain Rules, Normalization, Validation & Security Guards)

- **Responsibility:** Pure domain logic, canonical URL normalization, permission checks, sorting, SSRF/XSS sanitization, and state transition fencing.
- **Forbidden:** Direct HTTP server/UI DOM rendering or unvalidated external URL execution.

## Core Domain Modules & Invariants
- **URL Hygiene & Duplicate Matching:**
  - Backend: `backend/Database/text_hygiene.py` (`canonicalize_url`, `compute_url_hash`, `clean_text_field`, `normalize_unicode_text`, `normalize_and_validate_reaction_emoji`).
  - Web: `frontend/src/state/store.js` (`normalizeUrlForDuplicateCheck`, `findDuplicateLinkInCollection`, `sortFolderLinksPinnedFirst`) + `frontend/src/data/emojiCatalog.js` (`QUICK_REACTION_EMOJIS`, `EMOJI_PICKER_CATEGORIES`, `extractFirstStandardEmoji`).
  - Mobile: `mobile/src/itemHelpers.ts` (`normalizeUrlForDuplicateCheck`, `findDuplicateLinkItem`, `sortFolderItemsPinnedFirst`, `canPinMobileItem`, `canEditMobileItemTitle`) + `mobile/src/emojiCatalog.ts`.
  - Extension: `extension/popup.js` (`normalizeUrlForDuplicateCheck`, `findDuplicateRecentItem`).
- **Permission & Input Invariants:**
  - `ItemUpdateRequest` (`backend/Database/schemas.py`) rejects blank/whitespace-only `title` (HTTP `422`).
  - Folder pinning (`is_pinned`) requires a non-null `folder_id` (HTTP `422`) and `owner`/`editor` folder role (HTTP `403`); moving folders clears `is_pinned` & `pinned_at`.
  - Shared-folder `viewer` cannot see or invoke Edit Title (`canEditItemTitle` / `canEditMobileItemTitle`) or Pin (`canPinItemInFolder` / `canPinMobileItem`), while still seeing the read-only `"ปักหมุด"` badge.
  - Shared-folder Comments & Reactions (`F20`): enabled ONLY on items inside `folders.is_shared = true`; `viewer` can read (`200`) but is blocked (`403` + RLS) on comment/reaction writes; `editor`/`owner` can comment, edit own, and toggle standard Unicode emojis (capped at 10 per user / 24 types per item); `owner` can moderate/delete any comment in their shared folder.
- **Unfurl & SSRF/Embed Security:**
  - `backend/Unfurl/security.py` (`sanitize_external_url`, `validate_embed_url`, `verify_internal_secret`, `redact_secrets_in_text`).
  - `backend/Unfurl/extractors.py` (`extract_unfurl_metadata`, `_extract_lemon8_hydration_images` filtering `share_card`).
- **Auth & AI Isolation:**
  - `backend/Login/auth_dep.py` (`verify_supabase_jwt`, `mark_user_deleted` fail-closed cache eviction).
  - `save_to_note: false` default across Web, Mobile, and Extension so `item.note` is never overwritten by `item.ai_summary`.
