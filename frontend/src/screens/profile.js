/**
 * Profile, Settings, Appearance Themes & Account Flows:
 * - 19 Profile · โปรไฟล์ (124:360)
 * - 20 Profile · การแสดงผล (128:360 — normal/large text + 3 live themes + preview)
 * - 21 Profile · บัญชีและความปลอดภัย (128:407)
 * - 22 Profile · ศูนย์ช่วยเหลือและแจ้งปัญหา (128:429)
 * - Sheet · แก้ไขชื่อเล่น (128:451) + Sheet · ส่งออกข้อมูล CSV (128:465) + Dialog · ออกจากระบบ (124:433)
 */
import { icons, escHtml } from "../components/icons.js";
import { THEME_OPTIONS } from "../data/seed.js";
import { getAvatarInitial, getLang, pickLang, t, localizeSystemFolderName } from "../i18n/index.js";
import { getAuthMode } from "../services/routeGuard.js";
import { getWebPushPermission } from "../services/pushClient.js";
import { isQaModeEnabled } from "../state/store.js";
import { renderBottomNav } from "./common.js";

export function renderProfileBody(state) {
  const { user } = state.data;
  const lang = getLang();
  const displayName = user.displayName || user.email?.split("@")[0] || pickLang("ผู้ใช้งาน", "User");
  const initial = getAvatarInitial(displayName, user.email);
  const isWeb = state.ui.viewportMode === "web";
  const pushPerm = getWebPushPermission();
  const notifBlocked = pushPerm === "denied";
  const notifOn = !notifBlocked && Boolean(user.notificationsEnabled);
  const pushHint = notifBlocked
    ? pickLang("เบราว์เซอร์บล็อกการแจ้งเตือนไว้ — เปิดได้ในการตั้งค่าไซต์", "Notifications are blocked in browser site settings")
    : notifOn && pushPerm === "granted"
      ? pickLang("เปิดรับแจ้งเตือน Web Push บนเบราว์เซอร์แล้ว", "Web Push notifications enabled in browser")
      : t("notificationsSub");

  return `
        <div class="settings-card">
          <button type="button" class="settings-row" data-open-edit-nickname="1" style="padding:16px;">
            <div class="inline-flex-row" style="gap:14px;">
              <div class="profile-avatar-lg">${escHtml(initial)}</div>
              <div>
                <div style="font-size:20px;font-weight:700;color:var(--ink-primary);">${escHtml(displayName)}</div>
                <div style="font-size:13.5px;color:var(--ink-secondary);">${escHtml(user.email)}</div>
              </div>
            </div>
            ${icons.chevronRight(17)}
          </button>
        </div>

        <div>
          <h2 class="section-title" style="margin-bottom:8px;">${escHtml(t("settings"))}</h2>
          <div class="settings-card">
            <div class="settings-row">
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.bell(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("notifications"))}</div>
                  <div class="tiny-hint">${escHtml(pushHint)}</div>
                </div>
              </div>
              <button type="button" class="toggle-switch ${notifOn ? "on" : ""}" data-toggle-notif-setting="1" ${notifBlocked ? `aria-disabled="true" style="opacity:0.55;"` : ""} aria-label="${escHtml(t("notifications"))}">
                <span class="toggle-knob"></span>
              </button>
            </div>

            <button type="button" class="settings-row" ${isWeb ? `data-pc-section="ai"` : `data-nav="ai"`}>
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.bot(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("aiConnection"))}</div>
                  <div class="tiny-hint">${escHtml(t("aiConnectionSub"))}</div>
                </div>
              </div>
              ${icons.chevronRight(17)}
            </button>

            <button type="button" class="settings-row" ${isWeb ? `data-pc-section="display"` : `data-go-screen="display"`}>
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.palette(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("appearance"))}</div>
                  <div class="tiny-hint">${escHtml(t("appearanceSub"))}</div>
                </div>
              </div>
              ${icons.chevronRight(17)}
            </button>

            <div class="settings-row">
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.globe(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("language"))}</div>
                  <div class="tiny-hint">${escHtml(t("languageSub"))}</div>
                </div>
              </div>
              <div class="auth-lang-pill" role="group" aria-label="${escHtml(t("language"))}">
                <button type="button" class="auth-lang-opt ${lang === "th" ? "active" : ""}" data-action="set-ui-lang" data-lang="th">TH</button>
                <button type="button" class="auth-lang-opt ${lang === "en" ? "active" : ""}" data-action="set-ui-lang" data-lang="en">EN</button>
              </div>
            </div>

            <button type="button" class="settings-row" ${isWeb ? `data-pc-section="security"` : `data-go-screen="security"`}>
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.shield(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("accountSecurity"))}</div>
                  <div class="tiny-hint">${escHtml(t("accountSecuritySub"))}</div>
                </div>
              </div>
              ${icons.chevronRight(17)}
            </button>
          </div>
        </div>

        <div>
          <h2 class="section-title" style="margin-bottom:8px;">${isWeb ? escHtml(t("infoHelp")) : escHtml(pickLang("อื่น ๆ", "Other"))}</h2>
          <div class="settings-card">
            <button type="button" class="settings-row" ${isWeb ? `data-pc-section="help"` : `data-go-screen="help"`}>
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.help(20)}</span>
                <div style="font-size:15px;font-weight:700;">${escHtml(t("helpFeedback"))}</div>
              </div>
              ${icons.chevronRight(17)}
            </button>

            <button type="button" class="settings-row" data-open-export-csv="1">
              <div class="inline-flex-row" style="gap:12px;">
                <span style="color:var(--ink-secondary);display:inline-flex;">${icons.download(20)}</span>
                <div>
                  <div style="font-size:15px;font-weight:700;">${escHtml(t("exportData"))}</div>
                  <div class="tiny-hint">${escHtml(t("exportDataSub"))}</div>
                </div>
              </div>
              ${icons.chevronRight(17)}
            </button>
          </div>
        </div>

        <button type="button" class="btn-logout" data-open-logout-dialog="1">
          ${icons.signout(18)}
          <span>${escHtml(t("signOut"))}</span>
        </button>
  `;
}

export function renderProfileScreen(state) {
  return `
    <div class="screen-scroll with-nav-pad">
      <div class="home-topbar">
        <h1 class="brand-heading">${escHtml(t("navProfile"))}</h1>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:16px;padding-top:4px;">
        ${renderProfileBody(state)}
      </div>

      ${renderBottomNav("profile")}
    </div>
  `;
}

export function renderDisplayBody(state) {
  const { theme } = state.data.appearance;
  const activeThemeMeta = THEME_OPTIONS.find((opt) => opt.id === theme) || THEME_OPTIONS[0];
  const doneAttr = state.ui.viewportMode === "web" ? `data-pc-section="profile"` : `data-nav="profile"`;

  return `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <h2 class="section-title" style="margin-bottom:2px;">${escHtml(t("colorTheme"))}</h2>
          ${THEME_OPTIONS.map(
            (opt) => `
            <button type="button" class="theme-option-card ${theme === opt.id ? "active" : ""}" data-set-theme="${opt.id}">
              <div class="theme-swatch-badge" style="background:${opt.softBg};">
                <span class="theme-swatch-dot" style="background:${opt.swatch};"></span>
              </div>
              <div>
                <div style="font-size:15px;font-weight:700;color:var(--ink-primary);">${escHtml(opt.name)}</div>
                <div class="tiny-hint">${escHtml(pickLang(opt.subtitle, opt.subtitleEn || opt.subtitle))}</div>
              </div>
            </button>`
          ).join("")}
        </div>

        <div class="theme-preview-box">
          <div style="font-size:14.5px;font-weight:700;color:var(--ink-primary);">${escHtml(pickLang("ตัวอย่างการแสดงผล", "Preview"))}</div>
          <div style="font-size:13px;color:var(--ink-secondary);margin-top:4px;">${escHtml(activeThemeMeta.name)}</div>
          <div style="font-size:14px;font-weight:700;color:var(--theme-swatch);margin-top:8px;">${escHtml(pickLang("กลับมาดูลิงก์ที่บันทึกไว้", "Revisit your saved links"))}</div>
        </div>

        <button type="button" class="btn-accent-pill full48" ${doneAttr}>${escHtml(t("done"))}</button>
  `;
}

export function renderDisplayScreen(state) {
  return `
    <div class="screen-scroll">
      <div class="sub-topbar">
        <div class="sub-topbar-left">
          <button type="button" class="icon-btn" data-nav="profile">${icons.back(22)}</button>
          <h1 style="margin:0;font-size:21px;font-weight:700;">${escHtml(t("appearance"))}</h1>
        </div>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:18px;">
        ${renderDisplayBody(state)}
      </div>
    </div>
  `;
}

export function renderSecurityBody(state) {
  const authMode = getAuthMode(state);
  const claims = state.api.jwtClaims;
  return `
        ${
          isQaModeEnabled()
            ? `<div style="background:var(--bg-muted);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:4px;">
                 <strong style="font-size:13.5px;">${escHtml(pickLang("สถานะเซสชัน", "Session status"))} (${escHtml(authMode.toUpperCase())})</strong>
                 <span class="tiny-hint">User ID (sub): ${escHtml(claims?.sub || state.data.user.id || "-")}</span>
                 <span class="tiny-hint">JWT Alg: ${escHtml(claims?.alg || (state.api.bearerToken ? "JWT" : "none"))}</span>
               </div>`
            : `<div style="background:var(--bg-muted);border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:4px;">
                 <strong style="font-size:13.5px;">${escHtml(pickLang("สถานะความปลอดภัย", "Security status"))}</strong>
                 <span class="tiny-hint">${state.data.user?.isAuthenticated ? escHtml(pickLang("เข้าสู่ระบบและเชื่อมต่ออย่างปลอดภัยแล้ว", "Signed in and securely connected")) : escHtml(pickLang("ยังไม่ได้เข้าสู่ระบบ", "Not signed in"))}</span>
               </div>`
        }

        <div>
          <strong style="font-size:15px;">${escHtml(pickLang("อีเมลบัญชี", "Account email"))}</strong>
          <p style="margin:6px 0 10px;font-size:14px;color:var(--ink-secondary);">${escHtml(state.data.user.email)}</p>
          <div class="field-group">
            <label class="field-label">${escHtml(pickLang("อีเมลใหม่", "New email"))}</label>
            <input class="field-input" type="email" placeholder="name@example.com" id="newEmailInput" />
          </div>
          <button type="button" class="btn-outline-pill" style="width:100%;margin-top:10px;" data-update-account-email="1">
            ${escHtml(pickLang("บันทึกอีเมลใหม่", "Save new email"))}
          </button>
        </div>

        <hr style="border:none;border-top:1px solid var(--border-divider);width:100%;" />

        <div style="display:flex;flex-direction:column;gap:10px;">
          <strong style="font-size:15px;">${escHtml(t("password"))}</strong>
          <p class="tiny-hint" style="margin:0;">${escHtml(pickLang("รับลิงก์ทางอีเมลเพื่อตั้งหรือเปลี่ยนรหัสผ่าน", "Receive an email link to set or change your password"))}</p>
          <button type="button" class="btn-accent-pill full48" data-send-password-reset="1">
            ${escHtml(t("sendResetLink"))}
          </button>
        </div>

        <hr style="border:none;border-top:1px solid var(--border-divider);width:100%;" />

        <div style="display:flex;flex-direction:column;gap:8px;">
          <strong style="font-size:15px;">${escHtml(pickLang("เชื่อมต่อ Chrome Extension", "Chrome Extension sync"))}</strong>
          <p class="tiny-hint" style="margin:0;">${escHtml(pickLang("ส่ง Session ปัจจุบันให้ Extension อัตโนมัติ หรือคัดลอก Token ไปวาง (รองรับ Google OAuth) — ห้ามส่งต่อ Token นี้ให้ผู้อื่น", "Automatically share your session with the Chrome Extension or copy your token (supports Google OAuth). Never share your token."))}</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <button type="button" class="btn-accent-pill" data-action="connect-extension">
              ${escHtml(pickLang("เชื่อมต่ออัตโนมัติ", "Auto connect"))}
            </button>
            <button type="button" class="btn-outline-pill" data-copy-extension-token="1">
              ${escHtml(pickLang("คัดลอก Token", "Copy Token"))}
            </button>
          </div>
        </div>

        <hr style="border:none;border-top:1px solid var(--border-divider);width:100%;" />

        <div style="display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <strong style="font-size:15px;">${escHtml(pickLang("เชื่อมต่อ AI ภายนอก (MCP Tokens)", "External AI Integrations (MCP Tokens)"))}</strong>
            <button type="button" class="figma-detail-edit-pill" data-action="refresh-mcp-tokens">${escHtml(pickLang("รีเฟรช", "Refresh"))}</button>
          </div>
          <p class="tiny-hint" style="margin:0;">${escHtml(pickLang("สร้าง Personal Access Token สำหรับเชื่อมต่อ Sherlink เข้ากับ Claude Desktop, Cursor หรือ AI Client อื่น ๆ", "Create a Personal Access Token to connect Sherlink to Claude Desktop, Cursor, or other MCP clients."))}</p>
          <div style="display:flex;gap:8px;align-items:center;">
            <input class="field-input" style="flex:1;" type="text" id="mcpTokenNameInput" placeholder="${escHtml(pickLang("เช่น Claude Desktop", "e.g. Claude Desktop"))}" />
            <button type="button" class="btn-accent-pill" style="height:44px;padding:0 16px;white-space:nowrap;" data-action="create-mcp-token">${escHtml(pickLang("สร้าง Token", "Create Token"))}</button>
          </div>
          ${
            state.ui.latestMcpRawToken
              ? `<div style="background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                   <strong style="font-size:12.5px;color:var(--theme-accent-text);">${escHtml(pickLang("บันทึก Token นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this token now (shown once):"))}</strong>
                   <code style="font-size:12px;word-break:break-all;background:var(--bg-card);padding:6px 8px;border-radius:8px;">${escHtml(state.ui.latestMcpRawToken)}</code>
                   <div style="display:flex;gap:8px;flex-wrap:wrap;">
                     <button type="button" class="btn-outline-pill" data-action="copy-mcp-raw-token">${escHtml(pickLang("คัดลอก Token", "Copy Token"))}</button>
                     <button type="button" class="btn-outline-pill" data-action="copy-mcp-config">${escHtml(pickLang("คัดลอก Config (JSON)", "Copy Config (JSON)"))}</button>
                   </div>
                 </div>`
              : ""
          }
          ${
            Array.isArray(state.ui.mcpTokens) && state.ui.mcpTokens.length > 0
              ? `<div style="display:flex;flex-direction:column;gap:6px;">
                   ${state.ui.mcpTokens
                     .filter((tok) => !tok?.revoked_at)
                     .map(
                       (tok) => `
                     <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border-card);border-radius:10px;">
                       <div style="min-width:0;">
                         <div style="font-size:13.5px;font-weight:700;color:var(--ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(tok.name || "MCP Token")}</div>
                         <div class="tiny-hint">${escHtml(tok.token_prefix || "jsi_live_")}…</div>
                       </div>
                       <button type="button" class="btn-outline-pill" style="min-height:36px;padding:0 12px;color:var(--theme-accent-text);" data-action="revoke-mcp-token" data-id="${escHtml(tok.id)}">${escHtml(pickLang("เพิกถอน", "Revoke"))}</button>
                     </div>`
                     )
                     .join("")}
                 </div>`
              : `<p class="tiny-hint" style="margin:0;">${escHtml(pickLang("ยังไม่มี Token ที่ใช้งานอยู่", "No active tokens yet"))}</p>`
          }
        </div>

        <hr style="border:none;border-top:1px solid var(--border-divider);width:100%;" />

        <div class="settings-card">
          <button type="button" class="settings-row" style="color:var(--theme-accent-text);font-weight:700;" data-action="open-delete-account">
            <span>${escHtml(pickLang("ลบบัญชีผู้ใช้และข้อมูลทั้งหมด", "Delete account and all data"))}</span>
            ${icons.close(16)}
          </button>
        </div>
  `;
}

export function renderSecurityScreen(state) {
  return `
    <div class="screen-scroll">
      <div class="sub-topbar">
        <div class="sub-topbar-left">
          <button type="button" class="icon-btn" data-nav="profile">${icons.back(22)}</button>
          <h1 style="margin:0;font-size:21px;font-weight:700;">${escHtml(t("accountSecurity"))}</h1>
        </div>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:16px;">
        ${renderSecurityBody(state)}
      </div>
    </div>
  `;
}

export function renderHelpBody() {
  return `
        <div style="background:var(--bg-muted);border-radius:14px;padding:14px;">
          <strong style="font-size:14.5px;display:block;margin-bottom:4px;">${escHtml(pickLang("ติดตั้ง Sherlink บน iPhone / iPad (iOS Web App)", "Install Sherlink on iPhone / iPad (iOS Web App)"))}</strong>
          <p class="tiny-hint" style="margin:0;line-height:1.6;">
            ${pickLang(
              pickLang(
                "1. เปิดหน้าเว็บนี้ด้วย <strong>Safari</strong><br />2. แตะปุ่ม <strong>แชร์ (Share)</strong> ที่แถบด้านล่าง<br />3. เลือก <strong>เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)</strong> เพื่อใช้งานแบบเต็มจอเหมือนแอป",
                "1. Open this site in <strong>Safari</strong><br />2. Tap the <strong>Share</strong> button at the bottom<br />3. Choose <strong>Add to Home Screen</strong> to use it full-screen like an app",
              ),
              "1. Open this page in <strong>Safari</strong><br />2. Tap the <strong>Share</strong> button at the bottom<br />3. Choose <strong>Add to Home Screen</strong> for the full-screen app experience"
            )}
          </p>
        </div>

        <div style="background:var(--bg-muted);border-radius:14px;padding:14px;">
          <strong style="font-size:14.5px;display:block;margin-bottom:4px;">${escHtml(pickLang("เปิดโพสต์ต้นฉบับไม่ได้ทำอย่างไร?", "Can’t open an original post?"))}</strong>
          <p class="tiny-hint" style="margin:0;line-height:1.55;">
            ${pickLang(
              pickLang(
                "ลองเปิดจากลิงก์ต้นฉบับอีกครั้ง<br />หากโพสต์ถูกลบหรือเปลี่ยนเป็นส่วนตัว อาจเปิดดูไม่ได้",
                "Try opening the original link again.<br />If the post was deleted or made private, it may not be viewable.",
              ),
              "Try opening the original link again.<br />If the post was deleted or made private, the preview may be unavailable."
            )}
          </p>
        </div>

        <h2 class="section-title">${escHtml(pickLang("แจ้งปัญหา", "Report an issue"))}</h2>

        <div class="field-group">
          <label class="field-label">${escHtml(pickLang("หัวข้อ", "Subject"))}</label>
          <input class="field-input" type="text" placeholder="${escHtml(pickLang("สรุปปัญหาสั้น ๆ", "Brief summary"))}" id="supportTopicInput" />
        </div>

        <div class="field-group">
          <label class="field-label">${escHtml(pickLang("รายละเอียด", "Details"))}</label>
          <textarea class="note-textarea" placeholder="${escHtml(pickLang("เล่าว่าเกิดอะไรขึ้น และเกิดในหน้าไหน", "Describe what happened and which screen you were on"))}" id="supportDetailInput"></textarea>
        </div>

        <button type="button" class="btn-accent-pill full48" data-submit-support="1">${escHtml(pickLang("ส่งรายงาน", "Submit report"))}</button>
  `;
}

export function renderHelpScreen() {
  return `
    <div class="screen-scroll">
      <div class="sub-topbar">
        <div class="sub-topbar-left">
          <button type="button" class="icon-btn" data-nav="profile">${icons.back(22)}</button>
          <h1 style="margin:0;font-size:21px;font-weight:700;">${escHtml(t("helpFeedback"))}</h1>
        </div>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:16px;">
        ${renderHelpBody()}
      </div>
    </div>
  `;
}

export function renderProfileSheets(state) {
  const sheet = state.ui.activeSheet;
  if (!sheet) return "";

  // Sheet · แก้ชื่อเล่น (128:451)
  if (sheet.type === "editNickname") {
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet">
          <h3 style="margin:0;font-size:20px;">${escHtml(pickLang("แก้ไขชื่อเล่น", "Edit nickname"))}</h3>
          <div class="field-group">
            <label class="field-label">${escHtml(pickLang("ชื่อเล่น", "Nickname"))}</label>
            <input class="field-input" type="text" value="${escHtml(sheet.value)}" data-bind-nickname="1" />
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <button class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button class="btn-accent-pill lg" data-save-nickname="1">${escHtml(t("save"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  // Sheet · ส่งออกข้อมูล CSV (128:465)
  if (sheet.type === "exportCsv") {
    const selectedFolderId = state.ui.csvExportFolderId || "all";
    const unreadOnly = Boolean(state.ui.csvExportUnreadOnly);
    const matchingLinks = (state.data.links || []).filter((l) => {
      if (selectedFolderId !== "all" && l.folderId !== selectedFolderId) return false;
      if (unreadOnly && l.status === "read") return false;
      return true;
    });

    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet">
          <h3 style="margin:0;font-size:20px;">${escHtml(pickLang("ส่งออกข้อมูลที่บันทึกไว้", "Export saved data"))}</h3>
          <div class="field-group">
            <label class="field-label">${escHtml(pickLang("เลือกโฟลเดอร์", "Select folder"))}</label>
            <select class="field-input" data-csv-folder="1">
              <option value="all" ${selectedFolderId === "all" ? "selected" : ""}>${escHtml(pickLang("ทุกโฟลเดอร์", "All folders"))}</option>
              ${(state.data.folders || [])
                .map(
                  (f) => `<option value="${escHtml(f.id)}" ${selectedFolderId === f.id ? "selected" : ""}>${escHtml(localizeSystemFolderName(f.name, { asWatchLater: true }))}</option>`
                )
                .join("")}
            </select>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--ink-primary);cursor:pointer;">
            <input type="checkbox" data-csv-unread-only="1" ${unreadOnly ? "checked" : ""} />
            <span>${escHtml(pickLang("เฉพาะรายการที่ยังไม่ได้ดู", "Unviewed items only"))}</span>
          </label>
          <div>
            <strong style="font-size:15px;">${escHtml(pickLang(`จำนวนที่จะส่งออก (${matchingLinks.length} รายการ)`, `Items to export (${matchingLinks.length})`))}</strong>
            <p class="tiny-hint" style="margin:4px 0 0;">${escHtml(pickLang("ไฟล์ CSV หรือ JSON รวมชื่อโพสต์ URL โฟลเดอร์ แท็ก โน้ต และสรุป", "CSV or JSON includes title, URL, folder, tags, note, and summary"))}</p>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
            <button class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button class="btn-outline-pill" data-download-json="1">${escHtml(pickLang("ส่งออก JSON", "Export JSON"))}</button>
            <button class="btn-accent-pill lg" data-download-csv="1">${escHtml(pickLang("ส่งออก CSV", "Export CSV"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (sheet.type === "deleteAccount") {
    return `
      <div class="modal-backdrop center" data-close-sheet="1">
        <div class="center-dialog">
          <h3 style="margin:0;font-size:20px;color:var(--theme-accent-text);">${escHtml(pickLang("ลบบัญชีผู้ใช้ถาวร?", "Permanently delete account?"))}</h3>
          <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);line-height:1.5;">
            ${pickLang(
              "ข้อมูลลิงก์ โฟลเดอร์ แท็ก และการเตือนทั้งหมดใน Sherlink จะถูกลบถาวรและกู้คืนไม่ได้ พิมพ์ <strong>DELETE</strong> เพื่อยืนยัน",
              "All links, folders, tags, and reminders in Sherlink will be permanently deleted and cannot be recovered. Type <strong>DELETE</strong> to confirm.",
            )}
          </p>
          <input class="field-input" type="text" placeholder="${escHtml(pickLang("พิมพ์ DELETE", "Type DELETE"))}" id="deleteAccountConfirmInput" autocomplete="off" />
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <button type="button" class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button type="button" class="btn-accent-pill lg" data-action="confirm-delete-account">${escHtml(pickLang("ยืนยันลบบัญชี", "Confirm delete account"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  // Dialog · ออกจากระบบ (124:433)
  if (sheet.type === "logoutDialog") {
    return `
      <div class="modal-backdrop center" data-close-sheet="1">
        <div class="center-dialog">
          <h3 style="margin:0;font-size:20px;">${escHtml(pickLang("ออกจากระบบใช่ไหม?", "Sign out?"))}</h3>
          <p style="margin:0;font-size:13.5px;color:var(--ink-secondary);">
            ${pickLang(
              `คุณสามารถเข้าสู่ระบบใหม่ด้วย ${escHtml(state.data.user.email)} ได้ทุกเมื่อ`,
              `You can sign back in anytime with ${escHtml(state.data.user.email)}`,
            )}
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <button class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button class="btn-accent-pill lg" data-confirm-logout="1">${escHtml(t("signOut"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}
