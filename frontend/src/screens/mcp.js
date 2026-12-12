/**
 * Dedicated Cross-Device External AI (MCP) Screen & OAuth 2.1 Consent Card.
 * - Section 1: 1-Click AI Connection (OAuth 2.1 URL + 3-Step Guide)
 * - Section 2: Connected AI Apps (OAuth 2.1 grants + Disconnect)
 * - Section 3: Personal Access Tokens (jsi_live_... + Copy JSON Config)
 * - Section 4: Advanced Manual OAuth Client ID & Secret (<details> collapsible)
 * - Consent Card: renderMcpConsentScreen(state) for /?mcp_oauth=<request_id>
 */
import { icons, escHtml } from "../components/icons.js";
import { getLang, pickLang, t } from "../i18n/index.js";

function _resolveCanonicalMcpUrl(state) {
  const fromApi = String(state?.ui?.mcpCanonicalUrl || "").trim();
  if (fromApi) return fromApi;
  const base = String(state?.api?.baseUrl || "https://just-save-it-api.onrender.com").replace(/\/+$/, "");
  return `${base}/mcp`;
}

function _formatShortTimestamp(rawIso) {
  if (!rawIso) return "";
  try {
    const dt = new Date(rawIso);
    if (Number.isNaN(dt.getTime())) return "";
    const locale = getLang() === "en" ? "en-US" : "th-TH";
    return dt.toLocaleString(locale, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function renderMcpBody(state) {
  const ui = state?.ui || {};
  const mcpUrl = _resolveCanonicalMcpUrl(state);
  const connections = Array.isArray(ui.mcpConnections) ? ui.mcpConnections : [];
  const activeTokens = (Array.isArray(ui.mcpTokens) ? ui.mcpTokens : []).filter((tok) => !tok?.revoked_at);
  const oauthClients = Array.isArray(ui.mcpOAuthClients) ? ui.mcpOAuthClients : [];
  const latestRawToken = String(ui.latestMcpRawToken || "").trim();
  const latestClient = ui.latestMcpOAuthClient || null;

  return `
    <!-- Section 1: 1-Click OAuth 2.1 URL & Setup Guide -->
    <section class="settings-card" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="color:var(--theme-accent-text);display:inline-flex;">${icons.link(18)}</span>
        <strong style="font-size:15px;color:var(--ink-primary);">${escHtml(t("mcpOneClickTitle"))}</strong>
      </div>
      <p class="tiny-hint" style="margin:0;line-height:1.5;">${escHtml(t("mcpOneClickSub"))}</p>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;padding:10px 12px;">
        <code id="mcpCanonicalUrlCode" style="flex:1;min-width:180px;font-family:var(--font-mono);font-size:12.5px;color:var(--ink-primary);word-break:break-all;">${escHtml(mcpUrl)}</code>
        <button type="button" class="btn-accent-pill" style="min-height:44px;padding:0 16px;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;" data-action="copy-mcp-url">
          ${icons.copy(15)}
          <span>${escHtml(t("mcpCopyUrl"))}</span>
        </button>
      </div>
      <ol class="tiny-hint" style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;line-height:1.5;">
        <li>${escHtml(pickLang("เปิด Gemini Web, Claude Web หรือ ChatGPT → เพิ่ม Custom MCP Connector", "Open Gemini Web, Claude Web, or ChatGPT → Add Custom MCP Connector"))}</li>
        <li>${escHtml(pickLang("วางลิงก์ URL ด้านบนในช่อง Server URL (เลือก OAuth 2.1 / อัตโนมัติ)", "Paste the URL above into Server URL (choose OAuth 2.1 / Auto)"))}</li>
        <li>${escHtml(pickLang("เข้าสู่ระบบ Sherlink แล้วกด \"อนุญาตการเชื่อมต่อ\" ระบบจะเชื่อมให้อัตโนมัติ", "Sign in to Sherlink and tap \"Allow Access\" — connection completes automatically"))}</li>
      </ol>
    </section>

    <!-- Section 2: Connected AI Apps (OAuth 2.1) -->
    <section class="settings-card" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="color:var(--ink-secondary);display:inline-flex;">${icons.bot(18)}</span>
          <strong style="font-size:15px;color:var(--ink-primary);">${escHtml(t("mcpConnectedAppsTitle"))}</strong>
        </div>
        <button type="button" class="figma-detail-edit-pill" style="min-height:36px;" data-action="refresh-mcp-connections">
          ${escHtml(pickLang("รีเฟรช", "Refresh"))}
        </button>
      </div>
      ${
        connections.length > 0
          ? `<div style="display:flex;flex-direction:column;gap:8px;">
               ${connections
                 .map((conn) => {
                   const usedAt = _formatShortTimestamp(conn.last_used_at || conn.created_at);
                   const subtitle = usedAt
                     ? pickLang(`ใช้งานล่าสุด: ${usedAt}`, `Last active: ${usedAt}`)
                     : pickLang("เชื่อมต่อผ่าน OAuth 2.1", "Connected via OAuth 2.1");
                   return `
                     <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;">
                       <div style="min-width:0;flex:1;">
                         <div style="font-size:14px;font-weight:700;color:var(--ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(conn.client_name || "AI App")}</div>
                         <div class="tiny-hint">${escHtml(subtitle)}</div>
                       </div>
                       <button
                         type="button"
                         class="btn-outline-pill"
                         style="min-height:44px;padding:0 14px;color:var(--theme-accent-text);white-space:nowrap;"
                         data-action="revoke-mcp-connection"
                         data-id="${escHtml(conn.family_id)}"
                       >
                         ${escHtml(t("mcpDisconnect"))}
                       </button>
                     </div>`;
                 })
                 .join("")}
             </div>`
          : `<p class="tiny-hint" style="margin:0;">${escHtml(t("mcpConnectedEmpty"))}</p>`
      }
    </section>

    <!-- Section 3: Personal Access Tokens (jsi_live_...) -->
    <section class="settings-card" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <strong style="font-size:15px;color:var(--ink-primary);">${escHtml(t("mcpPatTitle"))}</strong>
        <button type="button" class="figma-detail-edit-pill" style="min-height:36px;" data-action="refresh-mcp-tokens">
          ${escHtml(pickLang("รีเฟรช", "Refresh"))}
        </button>
      </div>
      <p class="tiny-hint" style="margin:0;">${escHtml(t("mcpPatSub"))}</p>
      <div style="display:flex;gap:8px;align-items:center;">
        <input class="field-input" style="flex:1;min-height:44px;" type="text" id="mcpTokenNameInput" placeholder="${escHtml(pickLang("เช่น Cursor หรือ Antigravity", "e.g. Cursor or Antigravity"))}" />
        <button type="button" class="btn-accent-pill" style="min-height:44px;padding:0 16px;white-space:nowrap;" data-action="create-mcp-token">
          ${escHtml(pickLang("สร้าง Token", "Create Token"))}
        </button>
      </div>
      ${
        latestRawToken
          ? `<div style="background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;">
               <strong style="font-size:12.5px;color:var(--theme-accent-text);">${escHtml(pickLang("บันทึก Token นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this token now (shown once):"))}</strong>
               <code style="font-family:var(--font-mono);font-size:12px;word-break:break-all;background:var(--bg-surface);color:var(--ink-primary);padding:8px;border-radius:8px;border:1px solid var(--border-divider);">${escHtml(latestRawToken)}</code>
               <div style="display:flex;gap:8px;flex-wrap:wrap;">
                 <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="copy-mcp-raw-token">${escHtml(pickLang("คัดลอก Token", "Copy Token"))}</button>
                 <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="copy-mcp-config">${escHtml(pickLang("คัดลอก Config (JSON)", "Copy Config (JSON)"))}</button>
                 <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="dismiss-mcp-raw-token">${escHtml(pickLang("ซ่อน", "Dismiss"))}</button>
               </div>
             </div>`
          : ""
      }
      ${
        activeTokens.length > 0
          ? `<div style="display:flex;flex-direction:column;gap:8px;">
               ${activeTokens
                 .map(
                   (tok) => `
                 <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;">
                   <div style="min-width:0;">
                     <div style="font-size:13.5px;font-weight:700;color:var(--ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(tok.name || "MCP Token")}</div>
                     <div class="tiny-hint" style="font-family:var(--font-mono);">${escHtml(tok.token_prefix || "jsi_live_")}…</div>
                   </div>
                   <button type="button" class="btn-outline-pill" style="min-height:44px;padding:0 14px;color:var(--theme-accent-text);" data-action="revoke-mcp-token" data-id="${escHtml(tok.id)}">
                     ${escHtml(pickLang("เพิกถอน", "Revoke"))}
                   </button>
                 </div>`
                 )
                 .join("")}
             </div>`
          : `<p class="tiny-hint" style="margin:0;">${escHtml(pickLang("ยังไม่มี Token ที่ใช้งานอยู่", "No active tokens yet"))}</p>`
      }
    </section>

    <!-- Section 4: Advanced Collapsible Manual OAuth Client ID & Secret -->
    <details class="settings-card" style="padding:14px;" ${latestClient || oauthClients.length > 0 ? "open" : ""}>
      <summary style="cursor:pointer;font-size:14.5px;font-weight:700;color:var(--ink-primary);list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px;">
        <span>${escHtml(t("mcpManualTitle"))}</span>
        ${icons.chevronDown(16)}
      </summary>
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;padding-top:10px;border-top:1px solid var(--border-divider);">
        <p class="tiny-hint" style="margin:0;line-height:1.5;">${escHtml(t("mcpManualSub"))}</p>
        <div class="field-group">
          <label class="field-label" for="mcpManualClientNameInput">${escHtml(pickLang("ชื่อแอป AI", "App name"))}</label>
          <input class="field-input" style="min-height:44px;" type="text" id="mcpManualClientNameInput" placeholder="${escHtml(pickLang("เช่น Gemini Web (Manual)", "e.g. Gemini Web (Manual)"))}" />
        </div>
        <div class="field-group">
          <label class="field-label" for="mcpManualRedirectUriInput">${escHtml(pickLang("Redirect URL (URL การเปลี่ยนเส้นทาง)", "Redirect URL"))}</label>
          <input class="field-input" style="min-height:44px;" type="url" id="mcpManualRedirectUriInput" placeholder="https://gemini.google.com/oauth/callback" />
        </div>
        <button type="button" class="btn-outline-pill" style="min-height:44px;width:100%;" data-action="create-mcp-oauth-client">
          ${escHtml(pickLang("สร้าง OAuth Client ID & Secret", "Create OAuth Client ID & Secret"))}
        </button>

        ${
          latestClient?.client_id
            ? `<div style="background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;">
                 <strong style="font-size:12.5px;color:var(--theme-accent-text);">${escHtml(pickLang("บันทึก Client Secret นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this Client Secret now (shown once):"))}</strong>
                 <div class="tiny-hint">Client ID:</div>
                 <code style="font-family:var(--font-mono);font-size:12px;word-break:break-all;background:var(--bg-surface);color:var(--ink-primary);padding:8px;border-radius:8px;border:1px solid var(--border-divider);">${escHtml(latestClient.client_id)}</code>
                 <div class="tiny-hint">Client Secret:</div>
                 <code style="font-family:var(--font-mono);font-size:12px;word-break:break-all;background:var(--bg-surface);color:var(--ink-primary);padding:8px;border-radius:8px;border:1px solid var(--border-divider);">${escHtml(latestClient.client_secret || "")}</code>
                 <div style="display:flex;gap:8px;flex-wrap:wrap;">
                   <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="copy-mcp-oauth-client-id">${escHtml(pickLang("คัดลอก Client ID", "Copy Client ID"))}</button>
                   <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="copy-mcp-oauth-client-secret">${escHtml(pickLang("คัดลอก Client Secret", "Copy Client Secret"))}</button>
                   <button type="button" class="btn-outline-pill" style="min-height:44px;" data-action="dismiss-mcp-oauth-client">${escHtml(pickLang("ซ่อน", "Dismiss"))}</button>
                 </div>
               </div>`
            : ""
        }

        ${
          oauthClients.length > 0
            ? `<div style="display:flex;flex-direction:column;gap:8px;">
                 ${oauthClients
                   .map((cli) => {
                     const redir = Array.isArray(cli.redirect_uris) ? cli.redirect_uris[0] || "" : "";
                     return `
                       <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:var(--bg-muted);border:1px solid var(--border-card);border-radius:12px;">
                         <div style="min-width:0;flex:1;">
                           <div style="font-size:13.5px;font-weight:700;color:var(--ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(cli.client_name || "OAuth Client")}</div>
                           <div class="tiny-hint" style="font-family:var(--font-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(cli.client_id)}</div>
                           ${redir ? `<div class="tiny-hint" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(redir)}</div>` : ""}
                         </div>
                         <button type="button" class="btn-outline-pill" style="min-height:44px;padding:0 14px;color:var(--theme-accent-text);" data-action="revoke-mcp-oauth-client" data-id="${escHtml(cli.client_id)}">
                           ${escHtml(pickLang("เพิกถอน", "Revoke"))}
                         </button>
                       </div>`;
                   })
                   .join("")}
               </div>`
            : ""
        }
      </div>
    </details>
  `;
}

export function renderMcpScreen(state) {
  return `
    <div class="screen-scroll">
      <div class="sub-topbar">
        <div class="sub-topbar-left">
          <button type="button" class="icon-btn" data-nav="profile" aria-label="${escHtml(t("back"))}">${icons.back(22)}</button>
          <h1 style="margin:0;font-size:21px;font-weight:700;">${escHtml(t("mcpTitle"))}</h1>
        </div>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:14px;">
        ${renderMcpBody(state)}
      </div>
    </div>
  `;
}

export function renderMcpConsentScreen(state) {
  const ui = state?.ui || {};
  const req = ui.mcpOAuthRequest || null;
  const lang = getLang();
  const isWeb = ui.viewportMode === "web";
  const clientName = req?.client_name || pickLang("แอป AI ภายนอก", "External AI App");
  const redirectHost = req?.redirect_host || "";
  const scope = req?.scope || "mcp:tools";
  const isLoading = Boolean(ui.mcpOAuthLoading);
  const isSubmitting = Boolean(ui.mcpOAuthSubmitting);
  const errMsg = String(ui.mcpOAuthError || "").trim();

  const cardInner = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
      <div style="display:inline-flex;align-items:center;gap:8px;">
        <span style="color:var(--theme-swatch);display:inline-flex;">${icons.cherry(22)}</span>
        <strong style="font-size:17px;color:var(--ink-primary);">Sherlink</strong>
      </div>
      <div class="auth-lang-pill" role="group" aria-label="${escHtml(t("language"))}">
        <button type="button" class="auth-lang-opt ${lang === "th" ? "active" : ""}" data-action="set-ui-lang" data-lang="th">TH</button>
        <button type="button" class="auth-lang-opt ${lang === "en" ? "active" : ""}" data-action="set-ui-lang" data-lang="en">EN</button>
      </div>
    </div>

    <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
      <h1 style="margin:0;font-size:21px;font-weight:800;color:var(--ink-primary);line-height:1.3;">${escHtml(t("mcpConsentTitle"))}</h1>
      <p class="tiny-hint" style="margin:0;font-size:13.5px;line-height:1.5;">
        ${escHtml(
          pickLang(
            `แอป "${clientName}" ต้องการเชื่อมต่อกับบัญชี Sherlink ของคุณ`,
            `"${clientName}" is requesting access to your Sherlink library.`
          )
        )}
      </p>
    </div>

    ${
      isLoading
        ? `<div class="settings-card" style="padding:14px;text-align:center;">
             <span class="tiny-hint">${escHtml(pickLang("กำลังตรวจสอบคำขอเชื่อมต่อ...", "Verifying authorization request..."))}</span>
           </div>`
        : errMsg
          ? `<div style="background:var(--bg-danger-soft);color:var(--ink-danger);border:1px solid var(--border-danger-soft);border-radius:12px;padding:12px;font-size:13px;font-weight:600;">
               ${escHtml(errMsg)}
             </div>`
          : `<div class="settings-card" style="padding:14px;display:flex;flex-direction:column;gap:8px;">
               <div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;">
                 <span class="tiny-hint">${escHtml(pickLang("แอปพลิเคชัน", "Application"))}</span>
                 <strong style="color:var(--ink-primary);">${escHtml(clientName)}</strong>
               </div>
               ${
                 redirectHost
                   ? `<div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;">
                        <span class="tiny-hint">${escHtml(pickLang("โดเมนปลายทาง", "Redirect host"))}</span>
                        <code style="font-family:var(--font-mono);color:var(--ink-primary);">${escHtml(redirectHost)}</code>
                      </div>`
                   : ""
               }
               <div style="display:flex;justify-content:space-between;gap:8px;font-size:13px;">
                 <span class="tiny-hint">${escHtml(pickLang("ขอบเขตสิทธิ์", "Scope"))}</span>
                 <code style="font-family:var(--font-mono);color:var(--theme-accent-text);">${escHtml(scope)}</code>
               </div>
             </div>

             <div style="background:var(--bg-muted);border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:8px;">
               <strong style="font-size:13.5px;color:var(--ink-primary);">${escHtml(pickLang("สิทธิ์ที่จะได้รับ", "Permissions requested"))}</strong>
               <div class="inline-flex-row" style="font-size:13px;color:var(--ink-primary);">
                 <span style="color:var(--ink-success);display:inline-flex;">${icons.check(16)}</span>
                 <span>${escHtml(pickLang("อ่าน ค้นหา บันทึก และสรุปลิงก์ โฟลเดอร์ แท็ก และการแจ้งเตือนของคุณ", "Read, search, save, and summarize your links, folders, tags, and reminders"))}</span>
               </div>
               <div class="inline-flex-row" style="font-size:13px;color:var(--ink-secondary);">
                 <span style="color:var(--ink-danger);display:inline-flex;">${icons.shield(16)}</span>
                 <span>${escHtml(pickLang("ไม่สามารถดูรหัสผ่าน สร้าง Token หรือลบบัญชีของคุณได้", "Cannot view your password, create tokens, or delete your account"))}</span>
               </div>
             </div>

             <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:4px;">
               <button
                 type="button"
                 class="btn-outline-pill"
                 style="min-height:46px;"
                 data-action="mcp-oauth-deny"
                 ${isSubmitting ? "disabled" : ""}
               >
                 ${escHtml(t("mcpConsentDeny"))}
               </button>
               <button
                 type="button"
                 class="btn-accent-pill"
                 style="min-height:46px;"
                 data-action="mcp-oauth-approve"
                 ${isSubmitting ? "disabled" : ""}
               >
                 ${escHtml(isSubmitting ? pickLang("กำลังดำเนินการ...", "Authorizing...") : t("mcpConsentAllow"))}
               </button>
             </div>`
    }
  `;

  if (isWeb) {
    return `
      <div class="pc-auth-shell" data-pc-cream="1">
        <div class="pc-auth-card" style="max-width:500px;width:100%;margin:auto;display:flex;flex-direction:column;gap:14px;">
          ${cardInner}
        </div>
      </div>
    `;
  }

  return `
    <div class="screen-scroll">
      <div class="app-pad" style="min-height:100%;display:flex;flex-direction:column;justify-content:center;gap:14px;padding-top:24px;padding-bottom:24px;">
        <div class="settings-card" style="padding:18px;display:flex;flex-direction:column;gap:14px;">
          ${cardInner}
        </div>
      </div>
    </div>
  `;
}
