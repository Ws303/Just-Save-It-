# Sherlink (Just-Save-It-) — Developer Onboarding & Architecture Guide

คู่มือฉบับอัปเดตสำหรับนักพัฒนาและ Project Lead ครอบคลุมทั้ง 5 แพลตฟอร์ม (**Backend FastAPI + MCP**, **Web/PC PWA**, **Mobile Expo SDK 53 + iOS Share Extension**, **Chrome MV3 Extension**, และ **Supabase PostgreSQL/Auth/Realtime**) รวมถึงแนวทาง Zero-Config Local Dev, การ Deploy ขึ้น Render Cloud, และระบบตรวจสอบคุณภาพ Nous v3.1 (`.nous/`)

---

## 1. ภาพรวมโปรเจกต์ & สถานะล่าสุด (`comment-react`)

| ส่วนงาน | ตำแหน่งหลัก | สถานะปัจจุบัน |
| --- | --- | --- |
| **Backend API & MCP Server** | `backend/` (`Login`, `Database`, `Unfurl`, `Reminders`, `Ai`) | FastAPI + Pydantic v2 + `/mcp` (SSE & Streamable HTTP, **22 Tools** ครบทั้ง F20, pin/favorite, members/invites, reminders/snooze, preview, profile/export), Zero-Config `LocalDevDatabase`, `GET`/`HEAD /health`, rate limiters enforced (429) |
| **Database Schema & Migrations** | `supabase/migrations/0001..0014`, `backend/Database/schema.sql` | 14 ตาราง + RLS + Triggers + RPCs (`search_user_items_for_user`, `accept_invite_for_user`, `delete_user_account_data`, `0010`..`0014`) ซิงก์ตรงกัน 100% |
| **Web & PC PWA** | `frontend/` (`src/`, `styles/`, `tests/`, `sw.js`, `config.js`) | เชื่อมต่อ Backend จริงแล้ว (SWR `localStorage` cache + `/api/workspace` + Supabase Realtime self-echo per-entity), รองรับ Light/Dark Mode (รวม PC Login), **TH/EN i18n**, PC 2-column `.pc-link-grid`, MCP Tokens UI, Quick Media Filters (`F7`), Export JSON/CSV (`F16`), Recurring Reminders, Pin ในโฟลเดอร์, Shared Folder Comments & IG-Style Reactions (`F20`) |
| **Mobile App & iOS Share Ext** | `mobile/` (`app/`, `src/`, `ios/SherlinkShareExtension/`) | Expo SDK 53 + Expo Router `5.1.11`, Light/Dark dynamic `useAppColors()`, **TH/EN i18n**, pure-JS JWT decode (`0` `Buffer`), 2-mode Safari Sheet, Edit Title, Duplicate Warning (Mobile + Swift), Export JSON/CSV, Folder Pinning (Unified Pin icon via `MaterialCommunityIcons`), Shared Folder Comments & Reactions + Workspace Realtime (`realtimeWorkspace.ts`), `"query-string": "7.1.3"` pinned สำหรับ Hermes |
| **Browser Extension (MV3)** | `extension/` (`popup.html/css/js`, `api.js`, `background.js`, `content_assist.js`) | Load unpacked พร้อมใช้งานทันที รองรับ auto-refresh JWT, pre-save duplicate warning banner + post-save `deduplicated` status, AI summarize (`save_to_note: false`), และคีย์ลัดบันทึกทันใจ |
| **Nous v3.1 Governance** | `.nous/` (`STATUS.md`, `ARCHITECTURE.md`, `layers/`, `rules.json`), `ruff.toml` | บังคับ guardrail เชิงกลผ่าน `tools/verify.py` (0 `as any`, 0 `Buffer`, 0 static `FIGMA_INK.`, 0 `except: pass`) |

---

## 2. โครงสร้างโฟลเดอร์สำคัญ

```text
Just-Save-It-/
├── .nous/                           # Nous v3.1 specs, 3-layer black-box maps, and mechanical rules.json
├── ruff.toml                        # Python runtime/syntax/bare-except guardrails for backend/
├── render.yaml                      # Render Blueprint (just-save-it-api + just-save-it-web)
├── backend/
│   ├── main.py                      # FastAPI entrypoint, CORS, /mcp mount, /local-media, GET/HEAD /health
│   ├── requirements.txt
│   ├── .env.example                 # Template environment variables (ห้าม commit .env จริง)
│   ├── Login/                       # Auth routes, AuthService, strict JWT/JWKS + fail-closed revocation cache
│   ├── Database/                    # client.py, local_db.py, supabase_client.py, repository.py, router.py, schemas.py, text_hygiene.py, schema.sql
│   ├── Unfurl/                      # /api/preview, /refresh-preview, /video, extractors.py (incl. Lemon8), security.py (SSRF), webp_storage.py
│   ├── Reminders/                   # /api/reminders*, local-sync, unroller.py (DST-safe / iOS 64 slots), push_adapters.py
│   ├── Ai/                          # /api/ai/summarize (3 tiers), llm_client.py, content_extractor.py, mcp_server.py
│   ├── scripts/verify_supabase_live.py
│   └── tests/                       # Pytest suite (189 tests)
├── frontend/
│   ├── index.html / config.js / sw.js / manifest.webmanifest
│   ├── styles/                      # tokens.css (Light + Dark WCAG AA), app.css
│   ├── src/
│   │   ├── main.js                  # Controller event loop, auth context guards, realtime bindings
│   │   ├── state/store.js           # Central state, URL normalization, duplicate match, pinned-first sorting
│   │   ├── services/                # apiClient.js (SWR + field-scoped rollback), supabaseAuth.js, realtimeClient.js, pushClient.js, routeGuard.js
│   │   └── screens/                 # auth.js, common.js, folders.js, links.js, webExtension.js, ai.js, profile.js, home.js
│   └── tests/                       # security_and_state.test.mjs + ui_parity_and_fixes.test.mjs
├── mobile/
│   ├── package.json                 # สำคัญ: คง "query-string": "7.1.3" ใน dependencies & overrides เสมอ
│   ├── app/                         # Expo Router screens ((tabs)/*, folder/[id].tsx, item/[id].tsx, login.tsx, auth-callback.tsx)
│   ├── src/                         # api.ts (pure-JS base64/JWT), storage.ts (FIFO queue), itemHelpers.ts, figmaTheme.ts, useAppColors.ts
│   ├── src/__tests__/mobile_core.test.mjs
│   └── ios/SherlinkShareExtension/  # SwiftUI Share Extension (ShareModels.swift, ShareSheetView.swift, ShareApiClient.swift)
├── extension/                       # Chrome / Edge / Arc Manifest V3 Extension (ไม่ใช้ build step)
├── supabase/
│   ├── README.md
│   └── migrations/                  # 0001 ถึง 0014 (รวม 0010..0014: invites, pinning, F20 comments/reactions, lifecycle/cleanup)
└── docs/                            # Execution plans & Kanban tracker (docs/kanban/index.html)
```

---

## 3. วิธีรันในเครื่องทันที (Zero-Config Local Dev)

### Backend (`http://localhost:8000`)
ไม่ต้องมี `backend/.env` หรือบัญชี Supabase ก็รันเซิร์ฟเวอร์และทดสอบผ่าน Swagger UI ได้ทันที:

```powershell
# จากโฟลเดอร์ backend/
Set-Location backend
python -m uvicorn main:app --reload --port 8000
```

* **Swagger UI:** `http://localhost:8000/docs`
* **Health Check (`GET` และ `HEAD`):** `http://localhost:8000/health` (ในโหมดจำลองจะคืน `"storage_mode": "local_dev"`)
* **บัญชีทดสอบ Local Dev:** `POST /api/auth/login` ด้วย `may@example.com` / `password123` (หรือสมัครใหม่ที่ `/api/auth/register`)
* **กลไก `LocalDevDatabase` (`backend/Database/local_db.py`):**
  * เก็บข้อมูลใน `backend/.local_dev_db.json` และรูปย่อใน `backend/.local_thumbnails/` (ถูก ignore ใน `.gitignore` แล้ว)
  * จงใจไม่มี `.rpc()` เพื่อทดสอบ Python fallback path ใน `repository.py` และ `summarizer_service.py`
  * ในโหมด `pytest` จะไม่เขียนทับ `backend/.local_dev_db.json`

### Frontend Web/PC PWA (`http://localhost:4173`)
```powershell
Set-Location frontend
python -m http.server 4173
```
* เปิด `http://localhost:4173` (หรือ `http://localhost:4173/?qa=1` สำหรับ QA mode)
* ปรับ URL ของ Backend ได้ที่ `frontend/config.js` (Render build command จะเขียน `config.js` ให้อัตโนมัติจาก `BACKEND_HOST`)

---

## 4. สถาปัตยกรรม Authentication, Permissions & Security Invariants

1. **Backend JWT & Revocation (`backend/Login/auth_dep.py`):**
   * ตรวจสอบ `HS256` ด้วย `SUPABASE_JWT_SECRET`, asymmetric JWT (`ES256`/`RS256`) ผ่าน JWKS cache (`/.well-known/jwks.json`), หรือ fallback ไปที่ `db.auth.get_user(token)`
   * `_verify_live_user_exists` ใช้ TTL cache ที่ถูก invalidate ทันทีด้วย `mark_user_deleted(sub)` ใน `DELETE /api/auth/me` และ fail-closed (HTTP `401`/`503`)
   * `X-User-Id` dev bypass ใช้ได้**เฉพาะเมื่อตั้งค่าพร้อมกันทั้ง `ENV=development` และ `ALLOW_DEV_AUTH_BYPASS=true`**
   * Webhook/Cron (`/hooks/item-created`, `/cron/retry-enrich`, `/cron/reminders`) ป้องกันด้วย `X-Webhook-Secret` / `X-Cron-Secret` แบบ constant-time
2. **Web Session Longevity (`frontend/src/services/supabaseAuth.js`):**
   * `refreshSession()` เช็ก `client.auth.getSession()` ก่อน หากเหลืออายุ `> 120s` จะใช้ session ปัจจุบันทันทีเพื่อไม่ชนกับ SDK `autoRefreshToken`
   * Network error / `AuthRetryableFetchError` / HTTP `>= 500` คืน `status: 0` (ไม่ล้าง session ผิดพลาดเป็น `401`)
3. **Mobile Hermes Safety (`mobile/src/api.ts`, `mobile/package.json`):**
   * ใช้ `decodeBase64Utf8` แบบ pure-JS (ห้ามใช้ `Buffer` ใน `mobile/app`, `mobile/src`, `extension/`)
   * **ห้ามอัปเกรด `"query-string": "7.1.3"`** ใน `mobile/package.json` เพราะ `expo-router@5.1.11` เรียก `require("query-string")` และเวอร์ชัน 10+ มี regex `/v` ที่ทำให้ `hermesc.exe` crash
4. **Permissions, Cursor Isolation & AI Note Isolation:**
   * สมาชิกโฟลเดอร์สิทธิ์ `viewer` แก้ไขชื่อ (`FEAT-01`) หรือปักหมุด (`FEAT-03`) ไม่ได้ (ทั้ง Backend `403` และซ่อนปุ่มบน Web/Mobile แต่ยังเห็นป้าย `"ปักหมุด"` แบบ read-only)
   * Keyset cursor ในโฟลเดอร์ (`search_user_items_for_user` และ `repository.py`) filter `c.folder_id = p_folder_id` เสมอเพื่อป้องกัน cross-folder cursor skew
   * `save_to_note: false` เป็นค่าเริ่มต้นทั้ง Web, Mobile และ Extension เพื่อแยก `item.note` ออกจาก `item.ai_summary` เสมอ

---

## 5. Supabase Cloud & Render Deployment

1. **นำสคีมาขึ้น Supabase Cloud:**
   * รัน [backend/Database/schema.sql](backend/Database/schema.sql) (ซิงก์ครบ `0001..0014`) ใน **Supabase Dashboard → SQL Editor** สำหรับโปรเจกต์ใหม่
   * หากโปรเจกต์ Cloud รัน `0001..0010` ไปแล้ว ให้รัน [0011](supabase/migrations/0011_item_pinning.sql), [0012](supabase/migrations/0012_shared_folder_comments_reactions.sql), [0013](supabase/migrations/0013_universal_item_comments_reactions.sql) และ [0014](supabase/migrations/0014_permission_lifecycle_and_account_cleanup.sql) เพิ่มเติมตามลำดับ
   * ตรวจสอบ **Authentication → Settings**: ตั้งค่า JWT expiry และ Refresh Token Reuse Interval (`>= 10s`) และตรวจสอบ Redirect URLs (`sharely://auth-callback`, `https://just-save-it-web.onrender.com/**`)
2. **ทดสอบ RLS จริงบน Cloud:**
   ```powershell
   Set-Location backend
   python scripts/verify_supabase_live.py
   ```
3. **Render Blueprint (`render.yaml`):**
   * `just-save-it-api` (Python `3.12.8`, `uvicorn main:app --host 0.0.0.0 --port $PORT`, healthCheckPath `/health`)
   * `just-save-it-web` (Static site ใน `frontend/`, สร้าง `config.js` ชี้หา API host อัตโนมัติ)

---

## 6. Browser Extension (`extension/`)

1. เปิด `chrome://extensions` → เปิด **Developer mode** → **Load unpacked** → เลือกโฟลเดอร์ `extension/`
2. คุณสมบัติหลัก: ดึง DOM Assist + Preview, แจ้งเตือนลิงก์ซ้ำทั้งก่อนบันทึก (`dupLinkWarningCard`) และหลังบันทึก (`deduplicated: true`), ตั้งเตือนแบบวันเวลา/ซ้ำทุก N วัน, และสลับดูรายการล่าสุดใน Popup

---

## 7. คำสั่งตรวจสอบคุณภาพ (Verification Gate)

รันผ่าน Windows PowerShell 5.1 (คั่นด้วย `;` ห้ามใช้ `&&`):

```powershell
# 1. Backend tests (189 tests)
Set-Location C:\Projects\Just-Save-It-\backend ; python -m pytest -q

# 2. Frontend & Extension tests (50+ tests) + Extension syntax
Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs
Set-Location C:\Projects\Just-Save-It- ; node --check extension/api.js ; node --check extension/background.js ; node --check extension/content_assist.js ; node --check extension/popup.js

# 3. Mobile TypeScript + unit tests + Android bundle check
Set-Location C:\Projects\Just-Save-It-\mobile ; npx tsc --noEmit --pretty false ; node --test src/__tests__/mobile_core.test.mjs ; npx expo export --platform android --output-dir .tmp_dist --clear ; Remove-Item -Recurse -Force .tmp_dist

# 4. Static invariants (0 matches expected)
git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/
git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"

# 5. Nous v3.1 full verification gate
C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --diff
```
