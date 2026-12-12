# Sherlink (`Just-Save-It-`) IG Profile Fallback & Dead Cover Image Drop Plan

- **Date:** 2026-12-12
- **Repo:** `C:\Projects\Just-Save-It-`
- **Base Branch:** `comment-react` (continue on `comment-react` unless CEO instructs otherwise; do NOT `git push` without explicit CEO approval)
- **Target Executor:** `AGY Hydrogen` (fresh chat execution; small/focused 3-slice build — no external OpenCode dispatch needed unless desired for tests)
- **Governance:** `project-lead` (`WANT` / `DO NOT WANT`, 3-layer black boxes `controller -> brain -> data`, TDD regression tests, `verify.py` Exit `0`, `ui_eye.py` Desktop & Mobile Light/Dark/EN inspection, Independent Read-Only Auditor `EnableWriteTools: false` for cross-surface edits)
- **Zero-Touch Rule:** Only this plan file was written in the planning chat; all application code changes happen in Hydrogen's fresh execution chat.

---

## 1. Verified Root Causes (Forensic Evidence from 2026-12-12)

### Issue A — Public Instagram Profile URLs Falsely Marked `private_or_restricted`
- **Symptom:** Public IG profile links saved via MCP (`https://www.instagram.com/chumchumgrocery/`, `/bunny.shoot.film/`, `/andyandfine_bkk/`) show `"ไม่สามารถแสดงตัวอย่างได้ — โพสต์นี้เป็นแบบส่วนตัว (Private)..."` while manual Chrome Extension saves succeed with 5 images.
- **Root Cause:**
  1. Render's Singapore datacenter IP is bounced by Instagram to `/accounts/login/` (or `HTTP 401/403`) on profile pages (`instagram.com/<username>/`), even with `ALLOW_META_CRAWLER_UA=true`. Unlike posts/reels (`/p/`, `/reel/`), IG profile URLs have no working public `/embed/` (`/<username>/embed/` returns `httpErrorPage`), `/api/v1/users/web_profile_info/` returns `429`, and Meta's `instagram_oembed` does not support profile URLs.
  2. In `backend/Unfurl/extractors.py` (`_extract_meta_social`, lines `2596-2600` and `2620-2629`), when an IG profile hits `is_login_wall` or `HTTP 401/403` and `embed_url` is `None`, the code sets `preview_status = "private_or_restricted"`, which `backend/Unfurl/service.py` (lines `610-612`) persists as `enrich_error = "private_or_restricted"`.
  3. Additionally, in `backend/Unfurl/extractors.py` (lines `2674-2678`), when an IG profile has no extracted title/description and `preview_status != "private_or_restricted"`, line `2677` sets `title = f"Post by {ig_url_author}"` instead of `ig_url_author` (`@handle`).
  4. Manual Chrome Extension saves worked because `extension/content_assist.js` (lines `264-281`) scrapes up to 5 DOM images from the user's logged-in browser tab and sends them in `POST /api/items`, which `_resolve_media_with_existing` (`service.py:176-177`) preserves and uploads to Supabase Storage.

### Issue B — Dead Website `og:image` (`HTTP 402/404/410`) Persisted & Shown as Broken Image Error
- **Symptom:** `https://www.sculpturebangkok.com/` shows `"ไม่สามารถโหลดรูปภาพนี้ได้ เปิดดูในโพสต์ต้นฉบับ"` whether saved via MCP or manually.
- **Root Cause:**
  1. `sculpturebangkok.com` declares a single image in SSR HTML (`og:image`, `twitter:image`, `name="image"`): a Firebase Storage URL whose owning GCP project billing account is closed (`HTTP 402 Payment Required: The billing account for the owning project is disabled in state closed`).
  2. In `backend/Unfurl/webp_storage.py` (`download_image_safely` lines `103-124`, `process_and_upload_cover` lines `231-286`), any non-200 download raises generic `ValueError`, which `process_and_upload_cover` catches and degrades to returning the raw broken `external_image_url` (`sanitize_external_url(external_image_url), False`).
  3. That dead URL is written to `items.image_url` and `items.media_items`, causing Web (`frontend/src/screens/links.js:1049-1070`) and Mobile (`mobile/app/item/[id].tsx:2295-2312`) to render `<img src="<dead-402-url>">` -> trigger `onerror` -> display `"ไม่สามารถโหลดรูปภาพนี้ได้"`.

---

## 2. 5-Point Pre-Run CEO Lock

### 2.1 Data Model & Schema
- **Zero DB migrations required.** Existing `items` columns (`title`, `image_url`, `media_items`, `enrich_status`, `enrich_error`) and `UnfurlResult.preview_status` (`"ok" | "private_or_restricted" | "no_media"`, already validated at `backend/Unfurl/extractors.py:185`) cover everything cleanly.
- **API Payload Contract (Backward-Compatible):**
  - IG profile login-wall bounce -> `preview_status: "no_media"`, `enrich_error: null`, `image_url: null` (unless client/extension provided valid media), `title: "@<handle>"` (only when item has no custom user/MCP title; never overwrite custom title).
  - IG genuinely private/deleted profile (`_PRIVATE_UNAVAILABLE_MARKERS`, e.g., `"this account is private"`, `"บัญชีนี้เป็นส่วนตัว"`, `"this page isn't available"`) -> still returns `preview_status: "private_or_restricted"` and `enrich_error: "private_or_restricted"`.
  - Dead image URL (`HTTP 402`, `404`, `410`) -> dropped during `process_and_upload_cover` / `process_and_upload_media_gallery` (returns `(None, False)`), leaving `image_url: null`, `media_items: []` (or promoting remaining live slides if any). Transient errors (`5xx`, timeouts, `429`, Storage uploader failure) and `401`/`403` (hotlink-protected CDNs that browsers may still load) keep existing graceful degrade to `external_image_url`.

### 2.2 Approved Design & UX Behavior (CEO-Locked)
1. **IG Profile URL (no media, not strictly private):**
   - Do **NOT** show `"ไม่สามารถแสดงตัวอย่างได้ / โพสต์นี้เป็นแบบส่วนตัว (Private)..."`.
   - Show the clean `"ไม่มีตัวอย่างลิงก์"` (`"No link preview"`) fallback card on **Web** and **Mobile** AND display the extracted **`@handle`** (e.g., `@chumchumgrocery`) cleanly inside the fallback card (as well as setting item `title` to `@handle` when the user/MCP did not supply a custom title).
   - Keep Chrome Extension DOM image preservation 100% intact (saving an IG profile while logged in via Extension still saves up to 5 images to Supabase Storage).
2. **Website with Dead `og:image` (`HTTP 402 / 404 / 410`):**
   - Drop the permanently dead image URL on backend unfurl/refresh so `image_url` becomes `null` and `media_items` becomes `[]` (or falls through to next valid image if multiple candidates exist).
   - Render the clean `"ไม่มีตัวอย่างลิงก์"` (`"No link preview"`) fallback card on **Web** and **Mobile** (replacing the broken `"ไม่สามารถโหลดรูปภาพนี้ได้"` box).
3. **MCP Tool Guidance:**
   - Update `create_item` docstring in `backend/Ai/mcp_server.py` with a concise 1-line note advising AI clients to prefer Instagram post/reel URLs (`/p/` or `/reel/`) over profile URLs when a preview image is desired.

### 2.3 Measurable `WANT` Criteria (`W26`–`W29`)

| ID | Want (What Must Exist) | How to Verify (Pass Proof) |
| :--- | :--- | :--- |
| **W26** | **IG Profile Login-Wall Classification & `@handle` Title:** In `backend/Unfurl/extractors.py`, IG profile login-wall / `HTTP 401` / `HTTP 403` bounce (without `_PRIVATE_UNAVAILABLE_MARKERS`) sets `preview_status = "no_media"` (NOT `"private_or_restricted"`), leaves `enrich_error = None` in `service.py`, and resolves fallback title to `@<handle>` (never `"Post by @<handle>"`), while preserving custom titles supplied by user/MCP and preserving `private_or_restricted` for strict private/unavailable markers (`"this account is private"`, `"บัญชีนี้เป็นส่วนตัว"`, `"this page isn't available"`). | New tests in `backend/tests/test_unfurl_engine.py` covering: (a) IG profile redirect to `/accounts/login/`, (b) IG profile `HTTP 401`/`403`, (c) IG profile with `"This account is private"` (still `private_or_restricted`), (d) IG profile `enrich_item` preserves custom MCP title vs sets `@handle` when title is raw URL, (e) IG profile with Extension-supplied `existing_media` still uploads & keeps all media. |
| **W27** | **Permanent Dead-Image Drop (`402 / 404 / 410`):** In `backend/Unfurl/webp_storage.py`, introduce `PermanentImageFetchError` for `status_code in (402, 404, 410)` in `download_image_safely`; `process_and_upload_cover` catches it and returns `(None, False)`; `process_and_upload_media_gallery` omits dead slides and promotes live slides; `enrich_item` updates `image_url = None, media_items = []` (including self-healing on `force_refresh=True` when an existing row holds a dead external URL). Existing `500` / storage-error graceful degrade (`C2`) remains 100% green. | New tests in `backend/tests/test_unfurl_engine.py` covering `HTTP 402`, `404`, `410` single-cover drop, multi-slide gallery promotion when slide 0 is `402` and slide 1 is `200`, `force_refresh=True` self-healing an existing dead-cover item, and `HTTP 500` still degrading gracefully. |
| **W28** | **Web & Mobile `"ไม่มีตัวอย่างลิงก์"` + IG `@handle` Fallback Parity:** Web (`frontend/src/screens/links.js`) renders `@handle` inside the `"ไม่มีตัวอย่างลิงก์"` fallback card for IG profile URLs (both TH & EN, Light & Dark mode), and renders `"ไม่มีตัวอย่างลิงก์"` cleanly for dead-image web links (`image_url: null`). Mobile (`mobile/app/item/[id].tsx` + helper in `mobile/src/itemHelpers.ts`) renders the matching `"ไม่มีตัวอย่างลิงก์"` (`"No link preview"`) fallback box (with `@handle` when IG profile) using semantic `theme`/`ink` styles (`0` `FIGMA_INK.`, `0` `Buffer`). | New unit tests in `frontend/tests/ui_parity_and_fixes.test.mjs` and `mobile/src/__tests__/mobile_core.test.mjs` + `ui_eye.py` Desktop (`1440x900`) & Mobile (`390x844`) Light/Dark/EN inspection. |
| **W29** | **MCP Hint & Full Verification Gates:** `create_item` docstring in `backend/Ai/mcp_server.py` documents IG post/reel preference; full `pytest`, frontend tests, mobile `tsc` + tests, Android Expo export check, `verify.py --project C:\Projects\Just-Save-It-` Exit `0`, and Independent Read-Only Auditor `VERDICT: PASS`. | Full terminal outputs + Read-Only Auditor verdict + `.nous/STATUS.md` updated. |

### 2.4 `DO NOT WANT` (Permanent Negative Constraints)
- Do **NOT** break existing `C2` graceful degrade tests for `HTTP 500`, network timeout, or Supabase Storage upload failure (`backend/tests/test_unfurl_engine.py:1028-1110`).
- Do **NOT** drop `HTTP 401` / `HTTP 403` image URLs in `webp_storage.py` (some CDNs reject server requests with 403 hotlink checks while still loading fine in the user's browser with `referrerpolicy="no-referrer"`). Only permanently dead statuses `(402, 404, 410)` are dropped.
- Do **NOT** alter Instagram Post/Reel (`/p/`, `/reel/`, `/reels/`, `/tv/`) `/embed/captioned/` extraction or Facebook `private_or_restricted` behavior (`test_meta_crawler_ua_ig_embed_fallback_and_fb_400_restricted` must stay 100% unchanged and passing).
- Do **NOT** overwrite a user-supplied or MCP-supplied custom title with `@handle`.
- Do **NOT** add paid proxies, IG cookies, or external third-party scraping APIs.
- Do **NOT** touch `"query-string": "7.1.3"` in `mobile/package.json`, add `as any` / `: any` / `except: pass` / `HACK` / `WORKAROUND`, use static `FIGMA_INK.` in `mobile/app/`, or `git push` without CEO approval.

### 2.5 AI Blind-Spots & Edge Cases to Guard
1. **`_extract_ig_profile_handle` Parity Across Backend/Web/Mobile:** Make sure reserved Instagram paths (`p`, `reel`, `reels`, `tv`, `stories`, `explore`, `share`, `accounts`, `direct`, `about`, `legal`, `developer`, `api`, `static`) are NEVER treated as `@handle` profiles (reuse/mirror `_is_instagram_profile_url` in `extractors.py:742`).
2. **Existing Item Self-Healing on `refresh_item_preview` (`force_refresh=True`):** In `backend/Unfurl/service.py:550-588`, verify that when an item already in DB has `image_url = "https://firebasestorage..."` (402) and `enrich_item(..., force_refresh=True)` runs, `process_and_upload_media_gallery` drops it and `updates["image_url"] = None`, `updates["media_items"] = []` actually clears the DB column (does NOT re-insert `existing_cover`!).
   - Also check `service.py:176-177`: if `result.image_url` is `None` AND `force_refresh=True`, `_resolve_media_with_existing` returns `existing_cover` — that's OK only because lines `575-587` still send non-Supabase external URLs through `process_and_upload_media_gallery`, which will drop `402/404/410`! Add a unit test verifying this exact self-healing path.
3. **Auto-Enrich Loop Guard (`frontend/src/main.js:624-642`):** Check `maybeAutoEnrichItem` — when an item already has `enrichStatus === "unfurled"` and `unfurled_at` populated, `maybeAutoEnrichItem` is already guarded per-session by `_autoEnrichedItemIds`, so it won't loop; verify it doesn't spam `refreshItemPreview` repeatedly.
4. **Web `preview_url_readonly` (`POST /api/preview`):** Read-only preview does not write to Storage, which is expected; when saved, `enrich_item` drops any `402/404/410` image immediately. No need to add blocking image downloads to `preview_url_readonly` (would slow down preview modal latency).
5. **CSS / Mobile Dark Mode:** Any new `@handle` badge/pill inside `.figma-rich-preview-box.is-fallback` (`frontend/src/styles/app.css`) and Mobile fallback card (`mobile/app/item/[id].tsx`) MUST use CSS custom properties (`var(--...)`) on Web and `ink`/`theme` in `createStyles(ink, theme, isDark)` on Mobile.

---

## 3. Execution Slices

### Slice S1 — Backend: IG Profile Login-Wall Handling, Dead-Image Drop (`402/404/410`) & MCP Hint
**Files to edit:**
1. `backend/Unfurl/webp_storage.py`
   - Add `PERMANENT_DEAD_IMAGE_STATUSES = frozenset({402, 404, 410})` and `class PermanentImageFetchError(ValueError):` storing `status_code: int`.
   - In `download_image_safely` (lines `116-117`): raise `PermanentImageFetchError(f"Image permanently unavailable (HTTP {status_code}).", status_code=status_code)` when `status_code in PERMANENT_DEAD_IMAGE_STATUSES`; keep `ValueError` for other non-200 codes.
   - In `process_and_upload_cover` (lines `256-286`): catch `PermanentImageFetchError` before `except Exception` -> log warning (`"Cover image permanently unavailable (HTTP %d) for hash=%s; dropping dead URL."`) and `return None, False`.
   - Verify `process_and_upload_media_gallery` (lines `320-349`): because `_process_one` awaits `process_and_upload_cover`, `(None, False)` is dropped automatically and remaining live slides shift cleanly.
2. `backend/Unfurl/extractors.py`
   - In `_extract_meta_social`:
     - Lines `2596-2600` (`elif is_login_wall:`): if `platform == "instagram" and is_profile_or_page`, set `preview_status = "no_media"` instead of `"private_or_restricted"`. Keep `"private_or_restricted"` for non-profile URLs without `embed_url` and for `is_strict_private` (lines `2590-2595`).
     - Lines `2620-2629` (`except Exception as exc:` on `HTTP 401`/`HTTP 403`): if `platform == "instagram" and is_profile_or_page and not oembed_succeeded`, set `preview_status = "no_media"` instead of `"private_or_restricted"`.
     - Lines `2674-2678`: fix IG profile fallback title so when `is_profile_or_page` is `True`, set `title = ig_url_author` (i.e. `@handle`), and only use `f"Post by {ig_url_author}"` when `not is_profile_or_page`.
3. `backend/Unfurl/service.py`
   - Verify lines `610-612`: `"enrich_error": "private_or_restricted" if result.preview_status == "private_or_restricted" and not has_media else None` already stores `None` when `result.preview_status == "no_media"`.
   - Verify lines `592-602`: when `process_and_upload_media_gallery` drops all dead `402/404/410` URLs, `final_media == []` and `final_cover is None`, clearing `image_url` and `media_items` cleanly in `updates` (even on `force_refresh=True`).
4. `backend/Ai/mcp_server.py`
   - In `create_item` docstring (line `340`), append a short hint: for Instagram, prefer a post/reel URL (`/p/` or `/reel/`) over a profile URL when a preview thumbnail is needed.

### Slice S2 — Web & Mobile UI: `"ไม่มีตัวอย่างลิงก์"` + IG `@handle` Fallback Parity
**Files to edit:**
1. `frontend/src/screens/links.js` & `frontend/src/styles/app.css`
   - Add a small pure helper `extractInstagramProfileHandle(rawUrl)` in `frontend/src/screens/links.js` (mirroring `_is_instagram_profile_url` reserved-segment exclusions) returning `"@<handle>"` or `""`.
   - In `renderRichPreviewBox` fallback Case 4 (`frontend/src/screens/links.js:1092-1097`, when `!isPrivate` and no media):
     - If `igProfileHandle` is non-empty, render a clean `@handle` line/pill above or alongside `"ไม่มีตัวอย่างลิงก์"` (`"No link preview"`) + `"เปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา"` (`"Open the original link to view"`).
     - Style with semantic tokens in `frontend/src/styles/app.css` (Light & Dark mode verified).
2. `mobile/src/itemHelpers.ts` & `mobile/app/item/[id].tsx`
   - Export pure helper `extractMobileInstagramProfileHandle(rawUrl?: string | null): string` in `mobile/src/itemHelpers.ts` (same reserved-segment rules as backend/web).
   - In `mobile/app/item/[id].tsx` (around line `2328`, the `: null` branch after `: isPrivate ? (...)`):
     - Render a compact, clean fallback box (`styles.noPreviewBox`, matching Figma `#f0ecfa` / dark semantic surface token via `createStyles(ink, theme, isDark)` — **zero** `FIGMA_INK.` references):
       - Optional IG `@handle` text when `igProfileHandle` is present
       - Title: `tr("ไม่มีตัวอย่างลิงก์", "No link preview")`
       - Subtitle: `tr("เปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา", "Open the original link to view")`

### Slice S3 — TDD Regression Tests, Visual QA (`ui_eye.py`), Full Verification & Read-Only Audit
1. **Backend Tests (`backend/tests/test_unfurl_engine.py`):**
   - `test_ig_profile_login_wall_and_403_return_no_media_with_handle_and_keep_strict_private`:
     - IG profile -> `302 /accounts/login/` -> `preview_status == "no_media"`, `title == "@chumchumgrocery"`, `enrich_error is None`.
     - IG profile -> `HTTP 403` -> `preview_status == "no_media"`, `title == "@bunny.shoot.film"`.
     - IG profile -> `200` with `"This account is private"` / `"บัญชีนี้เป็นส่วนตัว"` -> still `preview_status == "private_or_restricted"`, `enrich_error == "private_or_restricted"`.
     - `enrich_item` with custom MCP title (`"ChumChum Grocery (คาเฟ่...)"`) keeps custom title; `enrich_item` with raw URL title sets `"@chumchumgrocery"`; `enrich_item` with Extension-supplied `existing_media` preserves & uploads all images.
   - `test_permanent_dead_image_402_404_410_dropped_while_500_degrades`:
     - `process_and_upload_cover` returns `(None, False)` for `402`, `404`, `410` and still returns `(external_url, False)` for `500` and `403`.
     - `process_and_upload_media_gallery` drops `402` slide 0 and promotes live `200` slide 1.
     - `enrich_item` on a website with `402` `og:image` stores `image_url=None, media_items=[]`, and `enrich_item(..., force_refresh=True)` self-heals a previously stored row with a dead `402` external `image_url`.
2. **Frontend Tests (`frontend/tests/ui_parity_and_fixes.test.mjs`):**
   - Verify `renderRichPreviewBox` for IG profile with `image_url: null, enrich_error: null` renders `@chumchumgrocery` + `"ไม่มีตัวอย่างลิงก์"` (and EN `"No link preview"`) and does NOT render `"ไม่สามารถแสดงตัวอย่างได้"` / `"Private"`.
   - Verify `renderRichPreviewBox` for non-IG web item with `image_url: null` renders `"ไม่มีตัวอย่างลิงก์"` without a bogus `@handle`.
   - Verify reserved IG paths (`/p/...`, `/reel/...`, `/explore/`) do NOT extract a profile handle.
3. **Mobile Tests (`mobile/src/__tests__/mobile_core.test.mjs`):**
   - Verify `extractMobileInstagramProfileHandle` on valid profiles vs `/p/`, `/reel/`, `/explore/`, and non-IG URLs.
   - Verify `mobile/app/item/[id].tsx` contains the no-preview fallback (`ไม่มีตัวอย่างลิงก์` / `No link preview`) and `@handle` display, with `0` `FIGMA_INK.` and `0` runtime `Buffer`.
4. **Verification Gates (All Mandatory Before Completion):**
   - Backend: `Set-Location C:\Projects\Just-Save-It-\backend ; python -m pytest -q`
   - Frontend: `Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs`
   - Mobile: `Set-Location C:\Projects\Just-Save-It-\mobile ; npx tsc --noEmit --pretty false ; node --test src/__tests__/mobile_core.test.mjs`
   - Hygiene checks: `git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"` (0 matches) and `git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/` (0 matches)
   - Visual QA: `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\ui_eye.py` on Web Link Detail fallback cards (Desktop `1440x900` & Mobile `390x844`, Light & Dark) and inspect PNGs via `read_file`
   - Full Nous Verify: `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It-` (Exit `0`)
   - Independent Read-Only Auditor (`EnableWriteTools: false`) with `C:\Projects\Nous\.agents\skills\project-lead\references\auditor-rubric.md` (since edits span Backend + Web + Mobile `>= 3` logic files)
   - Sync `.nous/STATUS.md` with `W26`–`W29` pass proof.

---

## 4. Post-Deploy Self-Healing Note (After CEO Approves Push/Deploy)

Once deployed to Render (`just-save-it-api.onrender.com` & `just-save-it-web.onrender.com`):
- Existing `sculpturebangkok.com` items (`5aa151c8`, `52cace87`) will **self-heal automatically** the first time they are opened on Web (broken `<img>` triggers silent `refreshItemPreview` -> backend drops `402` URL -> clears `image_url`/`media_items` -> renders `"ไม่มีตัวอย่างลิงก์"`).
- Existing 3 IG profile items (`5e6ad05c`, `a0dc1d8e`, `9589f359`) can be refreshed once via the item Refresh Preview button (or MCP `refresh_item_preview`), clearing `enrich_error: "private_or_restricted"` and switching them to the clean `@handle` + `"ไม่มีตัวอย่างลิงก์"` card.
