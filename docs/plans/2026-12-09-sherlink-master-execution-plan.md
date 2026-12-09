# Sherlink (Just-Save-It-) — Master Execution Plan (Hydrogen High-Ready, 2026-12-09)

> **Purpose:** Zero-ambiguity execution blueprint for `C:\Projects\Just-Save-It-` designed so **Hydrogen High** can execute cleanly across 3 focused Waves without guessing, regressing existing invariants, or overflowing context.
> **Live Kanban Tracker:** `C:\Projects\Just-Save-It-\docs\kanban\index.html` (data source: `C:\Projects\Just-Save-It-\docs\kanban\board-data.js` — **MUST be updated after every completed Wave/Phase!**).

---

## Top Execution Protocol (Hydrogen High Wave Strategy & Non-Negotiables)

**Run in 3 separate Waves** (do NOT try to execute all 6 phases in one uncompacted context):
- **Wave 1 (Decisions + Phase 0 + Phase 1):** Confirm the 5 CEO decisions via `ask_question` -> restore green baseline (Phase 0) -> full Web + Mobile Dark Mode overhaul (`FIX-04`) -> Light & Dark visual screenshot gate -> update `board-data.js` -> STOP.
- **Wave 2 (Phase 2 + Phase 3):** Auth session longevity (`FIX-05`) + real Watch Later fix (`FIX-03`) + PC 2-col posts (`FIX-08`) + Mobile Safari Sheet for all posts (`FIX-02`) + live Lemon8 URL check (`FIX-01`) + visual check `FIX-06`/`FIX-07`/`FIX-02B`/`OPS-02` -> tests + visual gate -> update `board-data.js` -> STOP.
- **Wave 3 (Phase 4 + Phase 5):** Edit Title (`FEAT-01`) + Duplicate Link Warning (`FEAT-04`) + Pin Post in Folder (`FEAT-03` + `0011_item_pinning.sql`) -> full regression tests + Expo Android export + Read-Only Auditor (`EnableWriteTools: false`) -> final `board-data.js` & `C:\Projects\Nous\workspace\memory\just-save-it.md` sync -> STOP.

### Anti-Improvisation & Environment Guardrails
0. **MANDATORY FIGMA-FIRST UI GATE (ห้ามคิด UI เองหรือแก้ให้เพี้ยนจาก Figma เด็ดขาด):**
   - Primary Figma Design File: `https://www.figma.com/design/s1TUDdlD6kUjUhvp8or2up/Sharely-%E2%80%93-Android?node-id=0-1&m=dev&t=Ac8JkeTljpsSP10j-1` (File Key: `s1TUDdlD6kUjUhvp8or2up`, Root Node: `0:1`).
   - Load skill `figma-design-to-code` BEFORE calling Figma MCP `get_design_context`, and inspect the target screen in Figma FIRST before any UI edit.
   - If a requested UI element or mode **does NOT exist in Figma `s1TUDdlD6kUjUhvp8or2up`** (e.g., Dark Mode colors if absent from Figma variables, Edit Title button `FEAT-01`, Pin button/badge `FEAT-03`, non-video Safari Sheet toggle `FIX-02`, Duplicate Link banner `FEAT-04`, Lemon8 badge `FIX-01`), **STOP, report what is missing from Figma, propose exact placement/design, and get explicit user approval via `ask_question` BEFORE coding it.**
1. **Windows PowerShell 5.1:** Chain commands with `;` (NEVER `&&`). Wrap Expo route paths with `(tabs)` in quotes (e.g., `"mobile/app/(tabs)/index.tsx"`).
2. **Never touch `"query-string": "7.1.3"`** in `mobile/package.json` `dependencies` and `overrides` (Hermes regex `/v` crash if upgraded).
3. **Never weaken or delete existing tests** to make suites pass. Fix the underlying bug or update only genuinely superseded assertions (e.g., old theme hex `#1C1917` / `#9B3976`, stale hardcoded fixture dates).
4. **Never commit `.env`, tokens, or `.qa_users.json`**, and **DO NOT push to GitHub** unless explicitly instructed.
5. **Leave untracked `C:\Projects\Just-Save-It-\Just-Save-It-\` untouched** unless asked.
6. **Preserve local `/health` `HEAD` fix** already present in `backend/main.py` and `backend/tests/test_login.py`.

---

## Section 0.1: Figma Single Source of Truth (`s1TUDdlD6kUjUhvp8or2up`)

- **Figma File URL:** `https://www.figma.com/design/s1TUDdlD6kUjUhvp8or2up/Sharely-%E2%80%93-Android?node-id=0-1&m=dev&t=Ac8JkeTljpsSP10j-1`
- **File Key:** `s1TUDdlD6kUjUhvp8or2up` | **Root Node:** `0:1`

### 3 Non-Negotiable Figma Rules
1. **Rule A — Inspect Figma MCP First:** Before touching any screen's layout, colors, icons, spacing, or typography, load `figma-design-to-code` and inspect the corresponding Figma node (`get_design_context` / `get_screenshot` / `get_metadata`).
2. **Rule B — Fix-to-Match Figma 1:1 (ยึด Figma เป็นหลัก):** Every existing screen in Light Mode and structural layout MUST match Figma `s1TUDdlD6kUjUhvp8or2up` 1:1 — never drift from existing Figma designs when fixing bugs.
3. **Rule C — Hard Gate for Missing UI Elements (ห้ามคิด UI เพิ่มหรือแก้เองเด็ดขาด):** Whenever a requested fix or feature is genuinely **absent from Figma `s1TUDdlD6kUjUhvp8or2up`**:
   - Confirm via Figma MCP that the element/state does not exist in the file.
   - Stop and present the exact proposed UI (location, label, visual treatment using existing Figma tokens/components) to the user via `ask_question`.
   - Wait for explicit user approval BEFORE writing UI code.

### Known Figma Screen Node Map (`s1TUDdlD6kUjUhvp8or2up` — Verified via Figma MCP)
- **Top-Level Pages:** `0:1` (`Wireframe`), `57:178` (`Design UI`), `319:472` (`Sherlink - Mobile`), `383:8963` (`Sherlink - PC`), `1081:13003` (`Mobile EN`), `1091:1078` (`PC EN`)
- **Mobile Auth & Share Sheet Login:** `319:818` (Landing), `319:2944` (Email Login), `319:2974` (Forgot), `319:2988` (Sign Up), `319:3029` (Verify), `741:2187`–`743:1770` (`SS1`–`SS7`, `SS4G` Share Sheet Login)
- **Desktop PC Auth (`390:572`):** `383:9076` (Landing), `383:11530` (Email), `383:11560` (Forgot), `383:11574` (Sign Up), `383:11615`, `383:11637`
- **Home, Notifications & PC 2-Col Grid:** Mobile `319:871` / `319:1214` / `319:1440` / `319:1886`, Notifications `357:784` / `383:15936`; PC `383:9129` (contains `686:924` **`รายการลิงก์ · 2 คอลัมน์`**)
- **Watch Later (`รวมไว้ดูทีหลัง`) — Dedicated Folder Details IN Figma:** Mobile `401:2715` (`15.6 Folder details · รวมไว้ดูทีหลัง`), PC `404:2952` (`15 Folder details · รวมไว้ดูทีหลัง` — Back button + Title + Search + Filter pills `ทั้งหมด/ยังไม่ได้ดู/ดูแล้ว` + 2-column cards, NO invite button!)
- **Post Menu (`เมนูจัดการโพสต์`) — 2 Items IN Figma:** `319:973` (Mobile), `383:9231` (PC — compact popover: `ย้ายไปโฟลเดอร์` `#233642` + `ลบโพสต์` `#c72d2d`)
- **Folders & Share Sheet:** Mobile `319:1514`, `319:1600`, `319:3107` (`319:3429` / `319:3751`), `319:7416` (Move Folder), `319:7473` (Edit Folder); PC `383:9772`, `383:9858`, `383:11693`, `383:15839`, `383:15896`
- **Add Link / Extension & Duplicate Screen:** Mobile `319:541`, `319:4332`, `319:4791`, `319:4779`, `319:4659`; Extension `468:609`–`468:618` (**`468:615` `E7 · เคยบันทึกแล้ว`**) + `638:730`–`638:1002`
- **Link Detail & Modals:** Mobile `319:6090`, `372:821`, `319:5120` (Note), `319:5131` (Tag), `319:5142` (Reminder), `319:5253`–`319:5279` (AI); PC `383:13673` / `383:14124`, `383:13448`–`383:13663`
- **Profile & Display Settings:** Mobile `319:2544`, `319:2674` (`20 Profile · การแสดงผล` — **ALREADY updated to 2 options ONLY: `Light Mode` ("เหมาะสำหรับเวลากลางวัน") & `Dark Mode` ("เหมาะสำหรับเวลากลางคืน")**), `319:2708`, `319:2730`, `319:2752`, `319:2766`; PC `383:11141`, `383:11271`

### Verified Gap List (What IS vs IS NOT in Figma `s1TUDdlD6kUjUhvp8or2up`)
- **IN Figma (Must match 1:1):** Light Mode palette, 2-option Theme selector (`319:2674`: `Light Mode` / `Dark Mode`), Watch Later Folder Detail (`401:2715` & `404:2952`), PC 2-column Link Grid (`686:924`), 2-item Post Menu (`383:9231` / `319:973`), PC Auth (`383:9076`–`383:11637`), Chrome Extension Duplicate screen (`468:615`).
- **NOT in Figma (MUST get explicit CEO approval via `ask_question` before coding UI):**
  1. Dark Mode surface/ink color palette (only the `Dark Mode` selector card exists in `319:2674`; Dark screen frames do not exist in Figma).
  2. `FEAT-01` Edit Saved Link Title button/modal (`319:7477` is for Edit Folder only).
  3. `FEAT-03` Pin Post in Folder button & pinned badge 📍.
  4. `FIX-02` Safari Sheet mode toggle on non-video/FB posts & `"เปิดด้วย Safari Sheet"` CTA inside unpreviewable box.
  5. `FEAT-04` Web & Mobile Duplicate Link warning UI (only Extension `E7` `468:615` is in Figma).
  6. `FIX-01` Lemon8 platform badge color/label.

---

## Section 0: Repo Snapshot & Baseline Verification

- **Repository Root:** `C:\Projects\Just-Save-It-`
- **Active Local Branch:** `feat/sherlink-unified` (`a60050e`, merging `origin/feat/mobile-web-pwa` `bd60446` + `origin/feat/sherlink-figma-redesign` `ff7b0c9`)

### Baseline Test Results (Observed on `a60050e`, Read-Only)
1. **Backend (`pytest -q`):** `167 passed, 2 failed`
   - `backend/tests/test_parity_and_fixes.py:1128` (`test_cycle3_me_transient_503_cached_yt_upgrade_and_async_oauth_offload`) & `:1215` (`test_cycle4_yt_upgrade_when_initial_platform_web`): fail on `assert res["cached"] is True` because lines `1110` (`"2026-11-15T10:00:00+00:00"`) and `1197` (`"2026-11-16T01:00:00+00:00"`) are hardcoded dates older than the donor cache TTL relative to `2026-12-09`.
2. **Frontend & Extension (`node --test tests/*.mjs`):** `46 passed, 1 failed`
   - `frontend/tests/ui_parity_and_fixes.test.mjs:963` (`Sherlink Round 6 fixes`): fails `/if \(d\.openFolder\)[\s\S]{0,360}isSameAuthSnapshot/` because `8cabde9` wrapped `listFolderMembers` in `if (targetFolderId !== WATCH_LATER_FOLDER_ID)` in `frontend/src/main.js`.
3. **Mobile TypeScript (`npx tsc --noEmit --pretty false`):** `Exit 2` (`3 errors`)
   - `mobile/app/item/[id].tsx(27,25)`: `Cannot find module 'react-native-webview'` (`react-native-webview@13.13.5` is in `mobile/package.json` but not installed in local `mobile/node_modules`).
   - `mobile/app/item/[id].tsx(1366,50)` & `(1375,33)`: implicit `any` on `req` and `e` in `WebView` callbacks.
4. **Mobile Core Tests (`node --test src/__tests__/mobile_core.test.mjs`):** `28 passed, 3 failed`
   - `L-RES-2` (line `198`): expects `#1C1917`, got `#111318` (from `f479b2b`).
   - `23. Sherlink Figma 1:1 Mobile UI` (line `2447`): expects `#9B3976` (removed Christmas theme), got `#C72D2D`.
   - `Cycle 9` (line `1342`): regex `/async function toggleFavorite[\s\S]{0,400}getAuthGeneration\(\) !== startGen/` fails on `"mobile/app/(tabs)/index.tsx"` lines `445-455` because CRLF (`\r\n`) + 2 intermediate lines push `getAuthGeneration()` to ~404 chars.
5. **Runtime `Buffer` Static Check (`git grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/`):** `2 matches`
   - `mobile/src/api.ts:563-564` (`Buffer.from(padded, "base64").toString("utf8")` added in `ab7c9c7`), violating Hermes zero-`Buffer` rule.

---

## Section 1: 5 Open CEO Decisions (Confirm via `ask_question` First)

1. **`FIX-03` (Watch Later / `รวมไว้ดูทีหลัง`):** After reverting `8cabde9`, what exact bug appeared on production web? (e.g., clicking it jumps to Home filter, shows duplicate cards, wrong count, or empty view?)
2. **`FIX-04` (Theme Selector & Dark Mode Palette):** Figma `319:2674` already shows **2 options ONLY** (`Light Mode` / `Dark Mode`), whereas friend's `f479b2b` added a 3rd `"ตามระบบเครื่อง"` option (`system` default). Confirm: (a) align strictly to Figma `319:2674` (**2 options**, default `Light Mode`), (b) approve the proposed Dark Mode surface/ink palette (since Dark screen frames are not in Figma), and (c) keep **PC Login** (`.pc-auth-shell`) warm Figma cream always or switch to Dark Mode too?
3. **`FIX-02` (Safari Sheet Tap Behavior):** In `Safari Sheet` mode on non-video/FB posts, should tapping the preview image open Safari Sheet immediately, or keep Lightbox zoom on image tap and open Safari Sheet via bottom CTA button (+ in-screen toggle)?
4. **`FEAT-01` & `FEAT-03` (Placement vs `FIX-06`):** Keep 3-dot Post Menu strictly at 2 items (`ย้ายไปโฟลเดอร์อื่น`, `ลบโพสต์`), and place **Edit Title** inside Link Detail + **Pin 📍** as a dedicated button on folder cards/detail?
5. **`FEAT-04` (Duplicate Link Warning):** Warn via post-save Toast/Alert (`"ลิงก์นี้บันทึกไว้แล้ว"`) using backend `deduplicated: true`, or also show a pre-save warning banner when entering an existing URL?

---

## Section 2: Detailed 6-Phase Execution Plan

### Phase 0 — Baseline Hygiene & Revert `8cabde9` (`OPS-01` cleanup, `FIX-03` Part 1)
1. **Install Mobile dependencies & fix `tsc` errors:**
   - Run `Set-Location C:\Projects\Just-Save-It-\mobile ; npm install`.
   - Confirm `mobile/package.json` still has `"query-string": "7.1.3"` in both `dependencies` and `overrides`.
   - In `mobile/app/item/[id].tsx` around lines `1366` and `1375`, type callback parameters explicitly (`onShouldStartLoadWithRequest={(req: { url?: string }) => ...}` and `onHttpError={(e: { nativeEvent?: { statusCode?: number; url?: string } }) => ...}` or using `WebView` prop types).
   - Gate: `npx tsc --noEmit --pretty false` -> **Exit `0`**.
2. **Revert `8cabde9`:**
   - Run `Set-Location C:\Projects\Just-Save-It- ; git revert --no-edit 8cabde9`.
   - Gate: `Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs` -> **46/46 (or 47/47) passed, 0 failed**.
3. **Fix stale `unfurled_at` dates in `backend/tests/test_parity_and_fixes.py`:**
   - Replace hardcoded `"unfurled_at": "2026-11-15T10:00:00+00:00"` (line `1110`) and `"unfurled_at": "2026-11-16T01:00:00+00:00"` (line `1197`) with `(datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()` (import `datetime, timedelta, timezone` at test/top if not already imported).
   - Gate: `Set-Location C:\Projects\Just-Save-It-\backend ; C:\Users\woras\AppData\Local\Microsoft\WindowsApps\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\python.exe -m pytest -q` -> **169 passed, 0 failed**.
4. **Fix `Cycle 9` regex distance in `mobile/app/(tabs)/index.tsx` lines `445-455`:**
   - Keep `const startGen = getAuthGeneration();` and the guard `if (getAuthGeneration() !== startGen) return;` concisely within `< 350` chars of `async function toggleFavorite` (e.g. inline `favInFlightRef.current` check cleanly without altering any concurrency logic).

---

### Phase 1 — P0 BLOCKER: Full Dark Mode Overhaul on Web & Mobile (`FIX-04`)
**User Report:** *"ตอนนี้มีปัญหา darkmode ใช้แล้วดูอะไรไม่ได้เลย"*
**Figma Gate:** Before editing Dark Mode tokens, inspect Figma `s1TUDdlD6kUjUhvp8or2up` via Figma MCP (`get_variable_defs` / `get_design_context` on `128:360` and key screens) to check if Dark Mode variables/frames already exist in Figma. Keep Light Mode 1:1 with Figma; if Dark Mode palette is NOT defined in Figma, present the Dark Mode surface/ink palette below to the user for approval before applying.

#### 1A. Web CSS Token Overhaul (`frontend/styles/tokens.css`, `frontend/styles/app.css`, `seed.js`, `store.js`, `profile.js`)
1. **Define Complete Semantic Tokens in `frontend/styles/tokens.css`:**
   - `:root` (Light Mode — keep Figma values intact + add `--bg-surface: #ffffff;`, `--bg-elevated: #ffffff;`, `--bg-hover: #f5f2ef;`, `--bg-lavender-soft: #f0ecfa;`).
   - `[data-sharely-theme="dark"]` (WCAG AA `>= 4.5:1` contrast):
     - `--bg-app: #111318;`
     - `--bg-pc-canvas: #151821;`
     - `--bg-surface: #1b1f29;`
     - `--bg-elevated: #232836;`
     - `--bg-muted: #1e232e;`
     - `--bg-chip: #272d3b;`
     - `--bg-thumb: #2b3242;`
     - `--bg-hover: #252b38;`
     - `--bg-lavender-soft: #272244;`
     - `--ink-primary: #f3f5f9;`
     - `--ink-strong: #ffffff;`
     - `--ink-navy: #e2e8f0;`
     - `--ink-secondary: #a1aab8;`
     - `--ink-subtle: #94a3b8;`
     - `--ink-nav: #cbd5e1;`
     - `--ink-muted-icon: #7b8499;`
     - `--border-light: #2a303e;`
     - `--border-card: #32394a;`
     - `--border-input: #41495e;`
     - `--border-divider: #262b36;`
     - `--theme-accent: #e24c4c;`
     - `--theme-accent-strong: #c72d2d;`
     - `--theme-accent-text: #fca5a5;`
     - `--theme-swatch: #e24c4c;`
     - `--theme-soft: #2e191d;`
     - `--theme-soft-border: #5e272e;`
     - `--theme-preview-bg: #231619;`
     - `--theme-lavender-pill: #342b52;`
     - `--tb-bg: #151821;`
     - `--tb-panel: #1b1f29;`
     - `--tb-border: #2a303e;`

2. **Hex -> Token Migration Table for `frontend/styles/app.css`:**
   Replace ALL hardcoded light surfaces, dark inks, and light borders across `app.css` using this exact mapping:

   | Hardcoded Hex in `app.css` (Observed Count) | Replace With Token | Scope / Notes |
   | :--- | :--- | :--- |
   | `#ffffff` (98x), `#fff` (35x) on cards/panels/modals/topbar/inputs | `var(--bg-surface)` or `var(--bg-app)` | **EXCEPT** `color: #fff`/`#ffffff` inside solid crimson buttons & dark media overlays |
   | `#f6f6f6` (8x), `#f5f2ef`, `#f0ece9`, `#f4f5f7` | `var(--bg-muted)` | Skeletons, muted containers, pill tracks, empty folder cover |
   | `#e3e3e3` (4x) | `var(--bg-thumb)` | Media thumbnail placeholders |
   | `#f0ecfa` (6x) | `var(--bg-lavender-soft)` | AI summary badge/pill backgrounds |
   | `#20283e` (39x), `#142433` (11x), `#142436` (6x), `#171f30` (6x), `#233642` (6x), `#222222` (24x), `#111111` (9x), `#000000` (22x) | `var(--ink-primary)` or `var(--ink-strong)` | Headings, card titles, link titles, PC nav text, input text (keep `#000000` ONLY on pure black video player background if intentional) |
   | `#55596a` (24x), `#666e75` (13x), `#666666` (8x), `#444444` (5x), `#374151` (4x), `#71717a` (4x) | `var(--ink-secondary)` or `var(--ink-subtle)` | Subtitles, metadata, domain names, timestamps, placeholder hints |
   | `#dbe0e3` (10x), `#e4dde0` (8x), `#dddddd` (7x), `#e6e0db` (6x), `#dcd3cd` (4x), `#e5e7eb` (3x) | `var(--border-card)` or `var(--border-light)` | Card borders, dividers, input borders |

   **DO-NOT-TOUCH Allowlist (Keep `#ffffff` / Dark Overlay Colors):**
   - `color: #ffffff` / `#fff` on `.figma-primary-btn`, `.btn-accent-pill`, `.figma-filter-pill.active`, `.chip-btn.active`, `.pc-nav-item.active`, `.pc-add-btn`, `.toast-banner`.
   - Video/carousel dark media overlays (`.media-badge`, `.zoom-btn`, `.carousel-arrow`, `rgba(0,0,0,0.65)` scrims).
   - `.pc-auth-shell` & `.pc-auth-card` ONLY if CEO chose in Question 2 to keep PC Login warm cream per Figma; otherwise map `.pc-auth-card` to `var(--bg-surface)` + `var(--ink-primary)` when `[data-sharely-theme="dark"]`.

3. **Apply CEO Theme Option Choice (`seed.js`, `store.js`, `profile.js`):**
   - Update `THEME_OPTIONS` and `normalizeWebThemePref` / `loadAppearancePrefs` in `frontend/src/data/seed.js` & `frontend/src/state/store.js` to match Question 2 (`Light / Dark` default Light, or `System / Light / Dark`).

#### 1B. Mobile Dynamic Styling Overhaul (`mobile/`)
1. **Expand `FIGMA_INK` & `FIGMA_INK_DARK` in `mobile/src/figmaTheme.ts` and `mobile/src/useAppColors.ts`:**
   Add semantic surface/state keys identically to BOTH `FIGMA_INK` and `FIGMA_INK_DARK`:
   - `bgCard`: Light `#FFFFFF`, Dark `#1A1E28`
   - `bgElevated`: Light `#FFFFFF`, Dark `#222736`
   - `bgInput`: Light `#F9FAFB`, Dark `#202532`
   - `bgMuted`: Light `#F6F6F6`, Dark `#1E222B`
   - `bgChip`: Light `#EEEEEE`, Dark `#262C3A`
   - `bgThumb`: Light `#E3E3E3`, Dark `#2B3242`
   - `borderLight`: Light `#E6E6E6`, Dark `#2A3040`
   - `borderCard`: Light `#DDDDDD`, Dark `#31384A`
   - `borderInput`: Light `#BBBBBB`, Dark `#41495E`
   - `inkPrimary`: Light `#1A1A1A`, Dark `#F4F6FA`
   - `inkStrong`: Light `#111827`, Dark `#FFFFFF`
   - `inkNavy`: Light `#20283E`, Dark `#E2E8F0`
   - `inkSecondary`: Light `#666666`, Dark `#A0AAB8`
   - `inkNav`: Light `#4F4F4F`, Dark `#CBD5E1`
   - `dangerBg`: Light `#FEF2F2`, Dark `#33191D`
   - `dangerBorder`: Light `#FECACA`, Dark `#5E272E`
   - `dangerText`: Light `#B91C1C`, Dark `#FCA5A5`
   Also export `type AppInkPalette = typeof FIGMA_INK | typeof FIGMA_INK_DARK` and `type AppTheme = ReturnType<typeof useAppColors>["theme"]`.

2. **Refactor Static `StyleSheet.create` -> `useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark])` in ALL 9 Mobile Files:**
   - `"mobile/app/(tabs)/index.tsx"` (Home feed + Search + Filter pills + Link cards + Quick Save modal + Post Menu modal + Move Folder modal + Notifications modal)
   - `"mobile/app/(tabs)/folders.tsx"` (Folders grid + Search + Create/Edit Folder modal)
   - `"mobile/app/(tabs)/favorites.tsx"` (Replace ALL hardcoded `#EAE4DB`, `#FDFBF7`, `#44403C`, `#78716C`, `#9B2C2C`, `#FEF2F2` with `ink.*` and `theme.*`)
   - `"mobile/app/(tabs)/ai.tsx"` (Provider cards, API key inputs, quota card, test output box)
   - `"mobile/app/(tabs)/profile.tsx"` (Settings cards, Display modal, Edit Name modal, CSV/Feedback/Delete Account modals)
   - `"mobile/app/folder/[id].tsx"` (Header, Member bar, Invite modal, Link cards, Post Menu modal, Move Folder modal)
   - `"mobile/app/item/[id].tsx"` (Topbar, Title/URL/Meta, Description card, Note box, AI Summary box, Tags, Reminder calendar sheet, Edit Note dialog, Private fallback box)
   - `"mobile/app/login.tsx"` & `mobile/src/components/ShareSheetLoginModal.tsx` (align with Question 2 decision; ensure inputs, buttons, and error banners remain crisp)
   - **Rule for every `<TextInput>` & `<Ionicons>`:** Set `placeholderTextColor={ink.inkSecondary}` on all inputs, and pass `ink.inkPrimary` / `ink.inkSecondary` / `theme.accentText` to `<Ionicons>` (keep `#FFFFFF` ONLY on solid colored buttons & dark video overlays).

3. **Update Stale Theme Tests (`mobile/src/__tests__/mobile_core.test.mjs`):**
   - Update `L-RES-2` (line `198`) and `23. Sherlink Figma` (line `2447`) to test the finalized theme values (`#111318`/`#0F1117`, `useAppColors`, `resolveIsDarkMode`, Light & Dark palette keys).

#### 1C. Phase 1 Deterministic Audit Gates
1. `git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"` -> **MUST return 0 matches** (or only inside `useAppColors`/type imports, never inside styles).
2. `git -C C:\Projects\Just-Save-It- grep -n "#FDFBF7\|#EAE4DB\|#44403C" -- "mobile/app/"` -> **0 matches**.
3. Run `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\ui_eye.py` on Web (`frontend/`) in **BOTH Light Mode and Dark Mode** (Desktop `1440x900` + Mobile `390x844`) across Home, Folders, Link Detail, Display Settings, and Auth, and inspect EVERY PNG via `read_file`.

---

### Phase 2 — P0 Critical: Session Longevity (`FIX-05`) & Production Watch Later (`FIX-03`)
1. **`FIX-05` — Web `frontend/src/services/supabaseAuth.js` (`lines 391-432`):**
   Replace `refreshSession(config, refreshToken = "")` with this exact transient-safe, SDK-cooperative logic:
   ```js
   function isTransientAuthError(error) {
     if (!error) return false;
     const status = Number(error?.status);
     if (error?.name === "AuthRetryableFetchError" || error instanceof TypeError) return true;
     if (!status || status === 0 || status >= 500) return true;
     return /failed to fetch|networkerror|load failed|timeout/i.test(String(error?.message || ""));
   }

   async refreshSession(config, refreshToken = "") {
     const client = await getSupabaseBrowserClient(config);
     if (client) {
       try {
         const { data: curData } = await client.auth.getSession().catch(() => ({ data: null }));
         const curSession = curData?.session || null;
         const nowSec = Math.floor(Date.now() / 1000);
         if (curSession?.access_token) {
           const claims = extractClaimsSummary(curSession.access_token);
           if (claims?.exp && claims.exp - nowSec > 120) {
             return {
               ok: true,
               status: 200,
               data: {
                 access_token: curSession.access_token,
                 refresh_token: curSession.refresh_token || refreshToken,
                 user: extractUserSummary(curSession.user, claims),
                 claims,
               },
             };
           }
         }
         const sdkHasRefresh = Boolean(curSession?.refresh_token);
         const { data, error } = sdkHasRefresh
           ? await client.auth.refreshSession()
           : refreshToken
             ? await client.auth.refreshSession({ refresh_token: refreshToken })
             : await client.auth.refreshSession();
         if (error || !data?.session?.access_token) {
           const transient = isTransientAuthError(error);
           return {
             ok: false,
             status: transient ? 0 : Number(error?.status) || 401,
             error: error?.message || "Session refresh failed",
           };
         }
         const s = data.session;
         return {
           ok: true,
           status: 200,
           data: {
             access_token: s.access_token,
             refresh_token: s.refresh_token || refreshToken,
             user: extractUserSummary(data.user || s.user),
             claims: extractClaimsSummary(s.access_token),
           },
         };
       } catch (err) {
         const transient = isTransientAuthError(err);
         return {
           ok: false,
           status: transient ? 0 : 401,
           error: err?.message || "Session refresh failed",
         };
       }
     }
     // fallback fetchGoTrueJson unchanged...
   }
   ```
   Add regression test in `frontend/tests/security_and_state.test.mjs` verifying network/retryable errors return `status: 0` without calling `clearSession`.

2. **`FIX-05` — Mobile `mobile/src/api.ts` (`lines 550-574`) Pure-JS Base64 Decoder (Zero `Buffer`):**
   Replace `Buffer.from(...)` in `decodeJwtExpSeconds` with:
   ```ts
   function decodeBase64Utf8(b64: string): string {
     if (typeof atob === "function") {
       const bin = atob(b64);
       const bytes = new Uint8Array(bin.length);
       for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
       if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(bytes);
       return bin;
     }
     const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
     let out = "";
     const clean = b64.replace(/=+$/, "");
     for (let i = 0; i < clean.length; i += 4) {
       const n =
         (chars.indexOf(clean[i]) << 18) |
         (chars.indexOf(clean[i + 1]) << 12) |
         ((chars.indexOf(clean[i + 2]) & 63) << 6) |
         (chars.indexOf(clean[i + 3]) & 63);
       out += String.fromCharCode((n >> 16) & 255);
       if (clean[i + 2] !== undefined) out += String.fromCharCode((n >> 8) & 255);
       if (clean[i + 3] !== undefined) out += String.fromCharCode(n & 255);
     }
     return out;
   }
   ```
   Gate: `git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/` -> **0 matches**.
   Also remind user to check Supabase Dashboard -> `Authentication -> Settings` (JWT expiry + Refresh Token reuse interval >= 10s).

3. **`FIX-03` — Production Watch Later (`รวมไว้ดูทีหลัง`) Bug:**
   Implement the exact fix for the CEO-confirmed symptom on `frontend/src/screens/folders.js`, `webExtension.js`, and `main.js`, plus a regression test in `frontend/tests/security_and_state.test.mjs`.

---

### Phase 3 — P1 UX Fixes & Verification (`FIX-08`, `FIX-02`, `FIX-01`, `FIX-06`, `FIX-07`, `FIX-02B`, `OPS-02`)
**Figma Gate:** Inspect PC workspace (`383:8963`), PC Auth (`383:9076`–`383:11637`), PC 2-Card Link Detail (`383:13673` / `383:14124`), and Mobile Detail (`319:6090`) via Figma MCP BEFORE editing so `FIX-08`, `FIX-07`, `FIX-02B`, and `FIX-06` match Figma 1:1. For any new UI controls added in `FIX-02` (non-video Safari Sheet toggle / private-box button) or `FIX-01` (Lemon8 badge) not in Figma, confirm placement with the user first.
1. **`FIX-08` (`frontend/src/screens/webExtension.js`):**
   - In `renderPcHomeLinksSectionInner` (line `350`) and `renderPcFolderDetailLinksInner` (line `406`), switch `<div class="pc-link-list">` to `<div class="pc-link-grid">`.
   - Ensure `.pc-link-grid` cards have `min-width: 0; overflow: hidden;` so long URLs/titles never break the 2-column grid at `1280px` or `1440px`.
2. **`FIX-02` (`mobile/app/item/[id].tsx`):**
   - Preserve existing `pageSlideY`, `androidPanResponder`, `Platform.OS === "web"` iframe fallback, and `openExternalUrlSafe` HTTP(S) check.
   - Render the 2-mode switcher pill (`โหมด: เล่นในแอป` / `โหมด: Safari Sheet`) cleanly on **all** post types (carousel, single image, text/private box, video) — not only inside `canPlayVideo`.
   - In `styles.privateBox` (`ไม่สามารถแสดงตัวอย่างได้`), add an explicit button `"เปิดด้วย Safari Sheet"` calling `WebBrowser.openBrowserAsync(rawUrl, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET, controlsColor: theme.accent })`.
   - Wire image tap in `sheet` mode per CEO Decision #3.
3. **`FIX-01` (Lemon8 Real URL Check & Badge):**
   - Run a one-off Python check against 2–3 real live Lemon8 URLs (`s.lemon8-app.com` + `www.lemon8-app.com`) using `extract_unfurl_metadata`.
   - If live Lemon8 HTML lacks `elementtiming="first-meaningful-paint"` and `twitter:image`, add JSON hydration extraction (`__UNIVERSAL_DATA_FOR_REHYDRATION__` / `SIGI_STATE` / `window.__INITIAL_STATE__`) in `backend/Unfurl/extractors.py` (filtering out `share_card`), plus unit tests in `backend/tests/test_unfurl_engine.py`.
   - Add `"lemon8"` badge label/color in Web (`frontend/src/screens/common.js`, `app.css`) and Mobile (`mobile/src/itemHelpers.ts`).
4. **Verify Merged Commits (`FIX-06`, `FIX-07`, `FIX-02B`, `OPS-02`):**
   - `FIX-06`: Verify 2-item Post Menu + Move Folder Modal on Web & Mobile in Light & Dark Mode.
   - `FIX-07`: Screenshot `pc-auth-shell` at `1440x900` (`ui_eye.py`) and verify Figma fidelity (`pc-auth-lavender-wave.svg`, `pc-auth-red-corner.svg`, cherries).
   - `FIX-02B`: Verify `.pc-detail-arrow` stays sticky when scrolling long PC Link Detail views (check ancestor containers do NOT have `overflow: hidden` blocking `position: sticky`).
   - `OPS-02`: Run `npx expo export --platform android --output-dir .tmp_dist --clear` inside `mobile/` -> clean bundle build.

---

### Phase 4 — P1 New Features (`FEAT-01`, `FEAT-04`, `FEAT-03`)
**Figma Gate:** Search Figma `s1TUDdlD6kUjUhvp8or2up` (`get_metadata` / `get_design_context`) for any Edit Title, Duplicate Warning, or Pin Post UI first. If absent from Figma, confirm exact placement, icon, and Thai copy with the user via `ask_question` BEFORE coding (never invent unapproved UI).
1. **`FEAT-01` — Edit Saved Link Title (`แก้ไขชื่อที่บันทึก`):**
   - Web (`frontend/src/screens/links.js`, `webExtension.js`, `main.js`, `services/apiClient.js`): Add Edit Title button + modal/inline editor in Link Detail calling `apiClient.patchLink(id, { title })` (validate non-empty trimmed string, optimistic store update + rollback).
   - Mobile (`mobile/app/item/[id].tsx`): Add Edit Title button + Dark-Mode-safe Modal calling `patchLinkItem(id, { title })` + `upsertCachedLinkItem`.
   - Add tests in `frontend/tests/ui_parity_and_fixes.test.mjs` and `mobile/src/__tests__/mobile_core.test.mjs`.
2. **`FEAT-04` — Duplicate Link Warning (`แจ้งเตือนเมื่อลิ้งค์ซ้ำว่าบันทึกไปแล้ว`):**
   - Web (`frontend/src/services/apiClient.js`, `frontend/src/main.js`): Preserve `deduplicated: Boolean(res.data?.deduplicated)` cleanly and show warning toast `"ลิงก์นี้บันทึกไว้แล้ว (อัปเดตขึ้นมาอยู่ด้านบน)"` when true (plus pre-save URL match banner if CEO chose it).
   - Mobile (`mobile/app/(tabs)/index.tsx`) & iOS Share Extension (`ShareApiClient.swift`, `ShareSheetView.swift`): Read `deduplicated` from `POST /api/items` response and show Thai duplicate notice.
3. **`FEAT-03` — Pin Post Inside Folder 📍 (`ปักหมุดโพสต์ในโฟลเดอร์ได้`):**
   - **Migration:** `supabase/migrations/0011_item_pinning.sql`:
     ```sql
     ALTER TABLE public.items
       ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
       ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ NULL;

     CREATE INDEX IF NOT EXISTS idx_items_folder_pinned
       ON public.items (folder_id, is_pinned DESC, pinned_at DESC, saved_at DESC)
       WHERE is_pinned = TRUE;
     ```
     *(Remind CEO to execute `0011_item_pinning.sql` in Supabase Cloud SQL Editor!)*
   - **Backend (`backend/Database/schemas.py`, `backend/Database/repository.py:747` `update_item_for_user`, `local_db.py`):**
     - Add `is_pinned: Optional[bool] = None` to `ItemCreateRequest` & `ItemUpdateRequest`.
     - In `update_item_for_user`, update `is_pinned` and `pinned_at` (`now_iso` if true else `None`) and enforce editor/owner folder permission.
     - Sort folder listings so pinned items appear first (`is_pinned DESC, pinned_at DESC, saved_at DESC`).
   - **Web & Mobile UI:** Add `isPinned`/`pinnedAt` state mapping, pinned-first sorting inside folders, Pin toggle button (per CEO Decision #4, keeping 3-dot Post Menu at 2 items), and visual pin badge.

---

### Phase 5 — Final Regression, Read-Only Audit & Kanban Sign-Off
1. Run all verification commands (every check must Exit `0`):
   - `Set-Location C:\Projects\Just-Save-It-\backend ; C:\Users\woras\AppData\Local\Microsoft\WindowsApps\PythonSoftwareFoundation.Python.3.13_qbz5n2kfra8p0\python.exe -m pytest -q`
   - `Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs`
   - `Set-Location C:\Projects\Just-Save-It-\mobile ; npx tsc --noEmit --pretty false ; node --test src/__tests__/mobile_core.test.mjs ; npx expo export --platform android --output-dir .tmp_dist --clear`
   - `git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/` (0 matches)
   - `git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"` (0 matches)
   - `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --diff`
2. Visual verification (`ui_eye.py` + `read_file` PNGs) across Light & Dark Mode on Desktop (`1440x900`) and Mobile (`390x844`).
3. Launch Independent Read-Only Auditor (`EnableWriteTools: false`) with `C:\Projects\Nous\.agents\skills\project-lead\references\auditor-rubric.md`.
4. Update `C:\Projects\Just-Save-It-\docs\kanban\board-data.js` (every completed card moved to `done`, checklists ticked, baseline telemetry updated) and sync `C:\Projects\Nous\workspace\memory\just-save-it.md`.

---

## Section 3: 3 Copy-Paste Wave Prompts for Hydrogen High (Thai)

### Wave 1 Prompt (เริ่มแชทใหม่ด้วยอันนี้ก่อน)
```text
ลุยต่อโปรเจกต์ Sherlink (Just-Save-It-) ที่ C:\Projects\Just-Save-It- บน branch feat/sherlink-unified ตามแผนใน docs/plans/2026-12-09-sherlink-master-execution-plan.md (ทำเฉพาะ Wave 1: Section 0.1 + Section 1 + Phase 0 + Phase 1)

กฎเหล็ก Figma: ยึดดีไซน์ใน https://www.figma.com/design/s1TUDdlD6kUjUhvp8or2up/Sharely-%E2%80%93-Android?node-id=0-1&m=dev เป็นหลักทุกหน้า (โหลด skill figma-design-to-code ก่อนใช้ Figma MCP) ห้ามแก้ให้เพี้ยนจาก Figma และถ้าส่วนไหนไม่มีใน Figma ต้องแจ้งขออนุมัติจากเราก่อนทำเสมอ ห้ามคิด UI เพิ่มเองเด็ดขาด!

1. ก่อนแก้โค้ด ให้เช็ค Figma MCP (ถ้าจำเป็นสำหรับ Dark Mode) แล้วถามยืนยัน 5 ข้อใน Section 1 + ขออนุมัติจุดที่ไม่มีใน Figma ผ่านการ์ด ask_question (พร้อมแนะนำตัวเลือก) ให้ครบก่อน
2. ทำ Phase 0: ติดตั้ง mobile deps (ห้ามเปลี่ยน query-string: 7.1.3), revert 8cabde9, แก้ unfurled_at ในเทส backend, แก้ Cycle 9 ใน mobile/app/(tabs)/index.tsx ให้เทส baseline เขียวครบ
3. ทำ Phase 1 (P0 BLOCKER Dark Mode FIX-04): คง Light Mode ให้ตรง Figma 1:1 แล้วแก้ tokens.css + app.css ตาม Hex Mapping Table และแปลง Mobile ครบทั้ง 9 ไฟล์เป็น dynamic createStyles(ink, theme, isDark) จน grep FIGMA_INK. ได้ 0 และเปิด ui_eye.py ตรวจ PNG ทั้ง Light และ Dark Mode ด้วย read_file
4. อัปเดต docs/kanban/board-data.js แล้วหยุดรายงานผลเพื่อรอสั่ง Wave 2 (ห้าม push git)
```

### Wave 2 Prompt (สั่งหลังจบ Wave 1 หรือหลัง /compact)
```text
ทำ Wave 2 ต่อจากแผน docs/plans/2026-12-09-sherlink-master-execution-plan.md ที่ C:\Projects\Just-Save-It- (Phase 2 + Phase 3) โดยยึด Figma s1TUDdlD6kUjUhvp8or2up เป็นหลักและขออนุมัติก่อนเสมอถ้ามี UI เพิ่มเติมนอก Figma

1. ทำ Phase 2: แก้ FIX-05 (supabaseAuth.js transient error + SDK session reuse, ถอด Buffer.from ใน mobile/src/api.ts ให้ grep ได้ 0) และแก้บัค Watch Later (FIX-03) ตามที่ตกลงไว้พร้อม regression test
2. ทำ Phase 3: เช็ค Figma MCP หน้า PC/Detail ก่อน แล้วแก้ FIX-08 (PC แสดงบรรทัดละ 2 โพสต์), FIX-02 (Mobile สลับ Safari Sheet ได้ทุกโพสต์ + ปุ่มเปิดในกล่อง FB พรีวิวไม่ได้), FIX-01 (ยิงเทสลิงก์ Lemon8 จริง + badge), และตรวจ FIX-06, FIX-07, FIX-02B, OPS-02 เทียบ Figma + ui_eye.py
3. รันเทสทั้งหมด + อัปเดต docs/kanban/board-data.js แล้วหยุดรายงานผลเพื่อรอสั่ง Wave 3
```

### Wave 3 Prompt (สั่งหลังจบ Wave 2 หรือหลัง /compact)
```text
ทำ Wave 3 ต่อจากแผน docs/plans/2026-12-09-sherlink-master-execution-plan.md ที่ C:\Projects\Just-Save-It- (Phase 4 + Phase 5) โดยเช็ค Figma s1TUDdlD6kUjUhvp8or2up และขออนุมัติ UI ใหม่ที่ไม่มีใน Figma ก่อนลงมือแก้เสมอ

1. ทำ Phase 4: แก้ไขชื่อที่บันทึก (FEAT-01), แจ้งเตือนลิงก์ซ้ำ Web/Mobile/iOS (FEAT-04), และปักหมุดโพสต์ในโฟลเดอร์ 📍 (FEAT-03 + supabase/migrations/0011_item_pinning.sql)
2. ทำ Phase 5: รันเทสครบทุกแพลตฟอร์ม, npx expo export --platform android, verify.py --diff, ui_eye.py ทั้ง Light/Dark เทียบ Figma, และส่ง Read-Only Auditor ตรวจ diff ก่อนสรุป
3. อัปเดต docs/kanban/board-data.js ให้ครบทุกใบและอัปเดต C:\Projects\Nous\workspace\memory\just-save-it.md (ห้าม push git)
```
