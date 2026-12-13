/**
 * Authentication & Folder Invitation Landing Screens:
 * - Mobile 10 Login Landing (319:818)
 * - Mobile 10A Email Login (319:2944)
 * - Mobile 10B Forgot Password (319:2974)
 * - Mobile Check Email (319:2988)
 * - Mobile 25 Sign Up (319:3029)
 * - Desktop PC Auth Cream Cherry Canvas + Floating White Card (390:572 / 383:9076 / 383:11530 / 383:11560 / 383:11574)
 */
import { icons, escHtml, safeImgUrl } from "../components/icons.js";
import { getLang, pickLang, t } from "../i18n/index.js";
import { getAuthMode } from "../services/routeGuard.js";
import { getFolderById, getFolderCount, isQaModeEnabled } from "../state/store.js";

function renderAuthLangPill() {
  const lang = getLang();
  return `
    <div class="auth-lang-pill" role="group" aria-label="${escHtml(t("language"))}">
      <button type="button" class="auth-lang-opt ${lang === "th" ? "active" : ""}" data-action="set-ui-lang" data-lang="th">TH</button>
      <button type="button" class="auth-lang-opt ${lang === "en" ? "active" : ""}" data-action="set-ui-lang" data-lang="en">EN</button>
    </div>
  `;
}

function renderAuthBanner(state) {
  const { authError, postAuthRedirect, mcpOAuthPendingId, mcpOAuthRequest } = state.ui;
  const authMode = getAuthMode(state);
  const modeLabel =
    authMode === "supabase"
      ? "Supabase Cloud Auth"
      : authMode === "backend"
        ? "FastAPI Backend Auth"
        : "Mock Simulator";

  const oauthNote = mcpOAuthPendingId
    ? `<div style="background:var(--bg-lavender-soft);color:var(--ink-ai);border:1px solid var(--border-lavender);border-radius:10px;padding:8px 12px;font-size:12.5px;font-weight:600;">
        ${pickLang(`เข้าสู่ระบบเพื่ออนุญาตให้ "${escHtml(mcpOAuthRequest?.client_name || "แอป AI ภายนอก")}" เชื่อมต่อกับ Sherlink`, `Sign in to authorize "${escHtml(mcpOAuthRequest?.client_name || "External AI App")}" to connect to Sherlink.`)}
      </div>`
    : "";

  const redirectNote = postAuthRedirect?.screen && postAuthRedirect.screen !== "mcpConsent"
    ? `<div style="background:var(--bg-warn-soft);color:var(--ink-warn);border:1px solid var(--border-warn-soft);border-radius:10px;padding:8px 12px;font-size:12.5px;font-weight:600;">
        ${pickLang(`หน้า "${escHtml(postAuthRedirect.screen)}" ต้องเข้าสู่ระบบก่อนใช้งาน`, `Please sign in before accessing "${escHtml(postAuthRedirect.screen)}".`)}
      </div>`
    : "";

  const rawPendingShare = String(state.ui.pendingShareUrl || "").trim();
  let pendingShareDisplay = rawPendingShare;
  if (rawPendingShare) {
    try {
      const parsed = new URL(rawPendingShare);
      pendingShareDisplay = parsed.hostname.replace(/^www\./i, "") + (parsed.pathname !== "/" ? parsed.pathname : "");
    } catch {}
    if (pendingShareDisplay.length > 60) {
      pendingShareDisplay = `${pendingShareDisplay.slice(0, 57)}…`;
    }
  }
  const pendingShareNote = rawPendingShare
    ? `<div class="figma-auth-share-banner" style="background:var(--theme-soft, #fff1f2);color:var(--ink-primary);border:1px solid var(--border-card);border-radius:10px;padding:10px 12px;font-size:12.5px;display:flex;flex-direction:column;gap:3px;">
        <strong style="color:var(--theme-accent-text);font-weight:700;">${escHtml(pickLang("ล็อกอินเพื่อบันทึกลิงก์ที่เลือกต่อได้ทันที", "Sign in to continue saving your shared link"))}</strong>
        <span style="color:var(--ink-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(pendingShareDisplay)}</span>
      </div>`
    : "";

  const errNote = authError
    ? `<div style="background:var(--bg-danger-soft);color:var(--ink-danger);border:1px solid var(--border-danger-soft);border-radius:10px;padding:8px 12px;font-size:12.5px;font-weight:600;">
        ${escHtml(authError)}
      </div>`
    : "";

  const modeBadge = isQaModeEnabled()
    ? `<div style="font-size:11.5px;color:var(--ink-secondary);display:flex;align-items:center;gap:6px;">
    <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${authMode === "supabase" ? "#10b981" : authMode === "backend" ? "#3b82f6" : "#f59e0b"};"></span>
    <span>Auth Provider: <strong>${escHtml(modeLabel)}</strong></span>
  </div>`
    : "";

  return `${modeBadge}${pendingShareNote}${oauthNote}${redirectNote}${errNote}`;
}

function renderSharelyCherryWordmark({ size = "md", withCherry = false } = {}) {
  return `
    <div class="figma-brand-wordmark ${size}">
      ${withCherry ? `<span class="figma-wordmark-cherry">${icons.cherry(28)}</span>` : ""}
      <div class="figma-wordmark-row">
        <span class="figma-wordmark-text">Sherlink</span>
        ${size === "hero" ? `<img class="figma-wordmark-rays" src="./assets/icons/login-wordmark-accent.svg" alt="" />` : ""}
      </div>
    </div>
  `;
}
export { renderSharelyCherryWordmark as renderSherlinkCherryWordmark };

function renderAuthCardFormContent(state, { desktop = false } = {}) {
  const isInviteAuth = state.ui.authContext === "invite";
  const screen = state.ui.screen;
  const rawMode = state.ui.authMode || "login";
  const viewMode = screen === "emailLogin" && rawMode === "login" ? "email" : rawMode;
  const fallbackEmail = state.api.useDevBypass ? state.data.user.email || "" : "";
  const emailVal = state.ui.authEmail || (viewMode === "signup" ? "" : fallbackEmail);
  const nameVal = state.ui.authDisplayName || "";
  const showPw = Boolean(state.ui.showPassword);

  if (viewMode === "forgot") {
    return `
      <div class="figma-auth-subpage" data-node-id="383:11560">
        <div class="figma-auth-topbar clean" style="display:flex;align-items:center;justify-content:space-between;">
          <button type="button" class="figma-back-link" data-action="set-auth-mode" data-mode="email">
            ${icons.back(18)}
            <span>${escHtml(t("backToSignIn"))}</span>
          </button>
          ${desktop ? "" : renderAuthLangPill()}
        </div>

        <div class="figma-auth-subhead left">
          ${desktop ? "" : renderSharelyCherryWordmark({ size: "sm" })}
          <h1 class="figma-auth-title">${escHtml(t("forgotPasswordQ"))}</h1>
          <p class="figma-auth-sub">${escHtml(t("forgotPasswordSub"))}</p>
        </div>

        ${renderAuthBanner(state)}

        <div class="figma-field">
          <input
            id="forgotEmailInput"
            class="figma-input"
            type="email"
            value="${escHtml(emailVal)}"
            placeholder="name@example.com"
            data-bind-email-login="1"
          />
        </div>

        <button type="button" class="figma-primary-btn figma-red-pill" data-action="send-reset-link">
          ${escHtml(t("sendResetLink"))}
        </button>
      </div>
    `;
  }

  if (viewMode === "signup") {
    return `
      <div class="figma-auth-subpage" data-node-id="383:11574">
        <div class="figma-auth-topbar clean" style="display:flex;align-items:center;justify-content:space-between;">
          <button type="button" class="figma-back-link" data-action="set-auth-mode" data-mode="login">
            ${icons.back(18)}
            <span>${escHtml(t("back"))}</span>
          </button>
          ${desktop ? "" : renderAuthLangPill()}
        </div>

        <div class="figma-auth-subhead left">
          ${desktop ? "" : renderSharelyCherryWordmark({ size: "sm", withCherry: true })}
          <h1 class="figma-auth-title">${escHtml(t("signUp"))}</h1>
          <p class="figma-auth-sub">${escHtml(t("signupSub"))}</p>
        </div>

        ${renderAuthBanner(state)}

        <div class="figma-field">
          <label class="figma-label" for="displayNameSignupInput">${escHtml(t("displayName"))}</label>
          <input
            id="displayNameSignupInput"
            class="figma-input"
            type="text"
            value="${escHtml(nameVal)}"
            placeholder="${escHtml(t("displayNamePlaceholder"))}"
            data-bind-displayname-signup="1"
          />
        </div>

        <div class="figma-field">
          <label class="figma-label" for="emailLoginInput">${escHtml(t("email"))}</label>
          <input
            id="emailLoginInput"
            class="figma-input"
            type="email"
            value="${escHtml(emailVal)}"
            placeholder="name@example.com"
            data-bind-email-login="1"
          />
        </div>

        <div class="figma-field">
          <label class="figma-label" for="passwordLoginInput">${escHtml(t("password"))}</label>
          <div class="figma-password-wrap">
            <input
              id="passwordLoginInput"
              class="figma-input"
              type="${showPw ? "text" : "password"}"
              value="${escHtml(state.ui.authPassword || "")}"
              placeholder="${escHtml(t("passwordSetPlaceholder"))}"
              data-bind-password-login="1"
            />
            <button class="figma-pw-toggle" type="button" data-action="toggle-show-password" aria-label="${escHtml(showPw ? t("hidePassword") : t("showPassword"))}">
              ${showPw ? icons.eyeOff(18) : icons.eye(18)}
            </button>
          </div>
        </div>

        <div class="figma-field">
          <label class="figma-label" for="passwordConfirmInput">${escHtml(t("confirmPassword"))}</label>
          <div class="figma-password-wrap">
            <input
              id="passwordConfirmInput"
              class="figma-input"
              type="${showPw ? "text" : "password"}"
              value="${escHtml(state.ui.authPasswordConfirm || "")}"
              placeholder="${escHtml(t("confirmPasswordPlaceholder"))}"
              data-bind-password-confirm="1"
            />
          </div>
        </div>

        <button type="button" class="figma-primary-btn figma-red-pill" data-submit-signup="1">
          ${escHtml(t("createAccount"))}
        </button>

        <div class="figma-auth-footer">
          <span>${escHtml(t("alreadyHaveAccount"))}</span>
          <button type="button" class="figma-inline-link" data-action="set-auth-mode" data-mode="email">
            ${escHtml(t("signIn"))}
          </button>
        </div>
      </div>
    `;
  }

  if (viewMode === "email") {
    return `
      <div class="figma-auth-subpage" data-node-id="383:11530">
        <div class="figma-auth-topbar clean" style="display:flex;align-items:center;justify-content:space-between;">
          <button type="button" class="figma-back-link" data-action="set-auth-mode" data-mode="login">
            ${icons.back(18)}
            <span>${escHtml(t("back"))}</span>
          </button>
          ${desktop ? "" : renderAuthLangPill()}
        </div>

        <div class="figma-auth-subhead left">
          ${desktop ? "" : renderSharelyCherryWordmark({ size: "sm" })}
          <h1 class="figma-auth-title">${escHtml(t("signInWithEmail"))}</h1>
          <p class="figma-auth-sub">${escHtml(t("emailLoginSub"))}</p>
        </div>

        ${renderAuthBanner(state)}

        <div class="figma-field">
          <label class="figma-label" for="emailLoginInput">${escHtml(t("email"))}</label>
          <input
            id="emailLoginInput"
            class="figma-input"
            type="email"
            value="${escHtml(emailVal)}"
            placeholder="name@example.com"
            data-bind-email-login="1"
          />
        </div>

        <div class="figma-field">
          <div class="figma-label-row">
            <label class="figma-label" for="passwordLoginInput">${escHtml(t("password"))}</label>
          </div>
          <div class="figma-password-wrap">
            <input
              id="passwordLoginInput"
              class="figma-input"
              type="${showPw ? "text" : "password"}"
              value="${escHtml(state.ui.authPassword || "")}"
              placeholder="${escHtml(t("passwordEnterPlaceholder"))}"
              data-bind-password-login="1"
            />
            <button class="figma-pw-toggle" type="button" data-action="toggle-show-password" aria-label="${escHtml(showPw ? t("hidePassword") : t("showPassword"))}">
              ${showPw ? icons.eyeOff(18) : icons.eye(18)}
            </button>
          </div>
          <div style="display:flex;justify-content:flex-end;">
            <button type="button" class="figma-inline-link" data-action="set-auth-mode" data-mode="forgot">
              ${escHtml(t("forgotPasswordQ"))}
            </button>
          </div>
        </div>

        <button type="button" class="figma-primary-btn figma-red-pill" data-submit-password-login="1">
          ${escHtml(t("signIn"))}
        </button>

        <div class="figma-auth-footer">
          <span>${escHtml(t("noAccountYet"))}</span>
          <button type="button" class="figma-inline-link" data-action="set-auth-mode" data-mode="signup">
            ${escHtml(t("signUp"))}
          </button>
        </div>
      </div>
    `;
  }

  // Landing mode (Figma 319:818 Mobile / 383:9076 Desktop right card)
  return `
    <div class="figma-landing-card-body" data-node-id="383:9076">
      ${
        desktop
          ? `<div class="figma-pc-card-header">
               <h1 class="figma-auth-title pc-landing-title">${escHtml(t("signIn"))}</h1>
               <p class="figma-auth-sub">${escHtml(t("signInSub"))}</p>
             </div>`
          : ""
      }

      ${renderAuthBanner(state)}

      <div class="figma-landing-actions">
        <button type="button" class="figma-primary-btn figma-red-pill tall" data-action="set-auth-mode" data-mode="email">
          <img src="./assets/icons/email-white.svg" alt="" style="width:20px;height:20px;" />
          <span>${escHtml(t("signInWithEmail"))}</span>
        </button>

        <button type="button" class="figma-oauth-btn figma-google-pill tall" data-oauth-google="${isInviteAuth ? "invite" : "app"}">
          <img src="./assets/icons/google-logo.svg" alt="" style="width:20px;height:20px;" />
          <span>${escHtml(t("continueWithGoogle"))}</span>
        </button>
      </div>

      <div class="figma-auth-divider"></div>

      <div class="figma-auth-footer landing">
        <span>${escHtml(t("noAccountYet"))}</span>
        <button type="button" class="figma-inline-link" data-action="set-auth-mode" data-mode="signup">
          ${escHtml(t("signUp"))}
        </button>
      </div>
    </div>
  `;
}

export function renderLoginScreen(state) {
  const screen = state.ui.screen;
  const rawMode = state.ui.authMode || "login";
  const viewMode = screen === "emailLogin" && rawMode === "login" ? "email" : rawMode;

  if (viewMode !== "login") {
    return `
      <div class="screen-scroll figma-auth-page clean-white" data-node-id="319:2944">
        <div class="figma-auth-body compact-form">
          ${renderAuthCardFormContent(state, { desktop: false })}
        </div>
      </div>
    `;
  }

  return `
    <div class="screen-scroll figma-login-landing" data-node-id="319:818">
      <img class="figma-wave-red-corner" src="./assets/icons/login-red-corner.svg" alt="" />
      <img class="figma-wave-lavender-bottom" src="./assets/icons/login-lavender-wave.svg" alt="" />
      <div class="figma-login-lang-bar">${renderAuthLangPill()}</div>

      <div class="figma-landing-stage">
        <div class="figma-landing-hero">
          <img
            class="figma-landing-cherries"
            src="./assets/icons/login-cherry-illustration.svg"
            alt="Sherlink cherries"
          />
          <div class="figma-landing-brand">
            ${renderSharelyCherryWordmark({ size: "hero" })}
            <p class="figma-landing-subtitle">${escHtml(t("brandSlogan"))}</p>
          </div>
        </div>

        <div class="figma-landing-bottom">
          ${renderAuthCardFormContent(state, { desktop: false })}
        </div>
      </div>
    </div>
  `;
}

export function renderEmailLoginScreen(state) {
  return `
    <div class="screen-scroll figma-auth-page clean-white" data-node-id="319:2944">
      <div class="figma-auth-body compact-form">
        ${renderAuthCardFormContent({ ...state, ui: { ...state.ui, authMode: state.ui.authMode === "login" ? "email" : state.ui.authMode } }, { desktop: false })}
      </div>
    </div>
  `;
}

export function renderCheckEmailScreen(state) {
  const isInvite = state.ui.authContext === "invite";
  const authMode = getAuthMode(state);
  const targetEmail = state.ui.authEmail || state.data.user.email || "name@example.com";
  const verifyFailed = Boolean(state.ui.authVerifyFailed);

  if (verifyFailed) {
    return `
      <div class="screen-scroll figma-auth-page clean-white" data-node-id="383:11637">
        <div class="figma-auth-topbar clean">
          <button type="button" class="figma-back-link" data-action="set-auth-mode" data-mode="email">
            ${icons.back(18)}
            <span>${escHtml(t("back"))}</span>
          </button>
        </div>

        <div class="figma-auth-body left-verify">
          <div class="figma-verify-square-icon">${icons.alertCircle(20)}</div>
          <h2 class="figma-auth-title">${escHtml(pickLang("ยืนยันอีเมลไม่สำเร็จ", "Email verification failed"))}</h2>
          <p class="figma-auth-sub">
            ${pickLang(
              "บัญชีของคุณยังไม่ได้ยืนยัน ลองเปิดลิงก์ล่าสุดจากอีเมล<br />\n            หรือตรวจดูในโฟลเดอร์สแปม",
              "Your account is not verified yet. Try opening the latest link from your email<br />\n            or check your spam folder.",
            )}
          </p>

          <div class="figma-verify-email-pill">${escHtml(targetEmail)}</div>

          <button type="button" class="figma-primary-btn figma-red-pill" data-submit-email-login="1">
            ${escHtml(pickLang("ส่งลิงก์ยืนยันอีกครั้ง", "Resend verification link"))}
          </button>

          <button type="button" class="figma-text-link center" data-action="clear-verify-failed">
            ${escHtml(pickLang("กลับไปตรวจสอบอีเมล", "Back to check email"))}
          </button>
        </div>
      </div>
    `;
  }

  return `
    <div class="screen-scroll figma-auth-page clean-white" data-node-id="383:11615">
      <div class="figma-auth-topbar clean">
        <button type="button" class="figma-back-link" data-action="set-auth-mode" data-mode="email">
          ${icons.back(18)}
          <span>${escHtml(t("back"))}</span>
        </button>
      </div>

      <div class="figma-auth-body left-verify">
        <div class="figma-verify-square-icon">${icons.mail(20)}</div>
        <h2 class="figma-auth-title">${escHtml(pickLang("ตรวจสอบอีเมลของคุณ", "Check your email"))}</h2>
        <p class="figma-auth-sub">
          ${pickLang(
            "เราได้ส่งลิงก์ยืนยันไปยังอีเมลของคุณแล้ว<br />\n          กรุณาเปิดอีเมลและกดลิงก์เพื่อยืนยันบัญชี",
            "We sent a verification link to your email.<br />\n          Please open it and click the link to verify your account.",
          )}
        </p>

        <div class="figma-verify-email-pill">${escHtml(targetEmail)}</div>

        ${
          authMode === "supabase"
            ? `<button type="button" class="figma-primary-btn figma-red-pill" data-check-supabase-session="1">
                ${escHtml(pickLang("ฉันยืนยันอีเมลแล้ว", "I verified my email"))}
              </button>`
            : `<button type="button" class="figma-primary-btn figma-red-pill" data-simulate-magic-link="${isInvite ? "invite" : "app"}">
                ${escHtml(pickLang("ฉันยืนยันอีเมลแล้ว", "I verified my email"))}
              </button>`
        }

        <div class="figma-auth-footer" style="margin-top:4px;">
          <span>${escHtml(pickLang("ยังไม่ได้รับอีเมล?", "Didn't receive the email?"))}</span>
          <button type="button" class="figma-inline-link" data-submit-email-login="1">${escHtml(pickLang("ส่งอีกครั้ง", "Resend"))}</button>
        </div>
      </div>
    </div>
  `;
}

function formatInviteMetaSummary(preview) {
  if (!preview) return "";
  const parts = [];
  if (preview.never_expires || preview.expires_at === null) {
    parts.push(pickLang("ไม่มีวันหมดอายุ", "No expiration"));
  } else if (preview.expires_at) {
    try {
      const dt = new Date(preview.expires_at);
      if (!Number.isNaN(dt.getTime())) {
        const str = new Intl.DateTimeFormat(getLang() === "en" ? "en-US" : "th-TH", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(dt);
        parts.push(pickLang(`หมดอายุ ${str}`, `Expires ${str}`));
      }
    } catch {}
  }
  if (preview.max_uses) {
    const used = Number(preview.use_count || 0);
    const left = Math.max(0, Number(preview.max_uses) - used);
    parts.push(pickLang(`ใช้ได้อีก ${left}/${Number(preview.max_uses)} ครั้ง`, `${left}/${Number(preview.max_uses)} uses left`));
  }
  return parts.join(" · ");
}

export function buildInviteNativeAppUrls(token, currentHref = "") {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return { customSchemeUrl: "", androidIntentUrl: "", fallbackWebUrl: "" };
  const encodedToken = encodeURIComponent(cleanToken);
  const customSchemeUrl = `sharely://invite/${encodedToken}`;
  let fallbackWebUrl = `https://just-save-it-web.onrender.com/invite/${encodedToken}?web=1`;
  if (currentHref) {
    try {
      const parsed = new URL(currentHref);
      parsed.searchParams.set("web", "1");
      fallbackWebUrl = parsed.toString();
    } catch {}
  }
  const androidIntentUrl = `intent://invite/${encodedToken}#Intent;scheme=sharely;package=com.woraset.justsaveit;S.browser_fallback_url=${encodeURIComponent(fallbackWebUrl)};end`;
  return { customSchemeUrl, androidIntentUrl, fallbackWebUrl };
}

export function renderInviteLandingScreen(state) {
  const pendingToken = String(state.ui.pendingInviteToken || "").trim();
  const isLiveTokenFlow = Boolean(pendingToken);
  const preview = state.ui.invitePreview || null;
  const previewError = isLiveTokenFlow && !preview ? String(state.ui.invitePreviewError || "").trim() : "";
  const previewLoading = Boolean(
    isLiveTokenFlow && !preview && !previewError && (state.ui.invitePreviewLoading || !preview)
  );
  const folder = isLiveTokenFlow ? null : (getFolderById(state.ui.inviteFolderId) || null);
  const folderId = preview?.folder_id || folder?.id || (!isLiveTokenFlow ? state.ui.inviteFolderId || "" : "");
  const folderName =
    preview?.folder_name ||
    folder?.name ||
    (previewLoading ? pickLang("กำลังโหลดชื่อโฟลเดอร์...", "Loading folder...") : pickLang("โฟลเดอร์ที่แชร์", "Shared folder"));
  const folderCover = preview?.folder_cover_url || folder?.cover || "";
  const count = preview ? Number(preview.item_count || 0) : folder ? getFolderCount(folder) : 0;
  const memberCount = preview?.member_count ?? folder?.sharedCount ?? 0;
  const inviterName = preview?.inviter_name || (!isLiveTokenFlow && folder && state.data.user?.isAuthenticated ? state.data.user.displayName : pickLang("เพื่อนของคุณ", "Your friend"));
  const isInvalidInvite = Boolean((preview && preview.valid === false) || previewError);
  const invalidReasonMap = {
    revoked: pickLang("ลิงก์คำเชิญนี้ถูกยกเลิกโดยเจ้าของโฟลเดอร์แล้ว", "This invite link was revoked by the folder owner"),
    expired: pickLang("ลิงก์คำเชิญนี้หมดอายุแล้ว", "This invite link has expired"),
    max_uses_reached: pickLang("ลิงก์คำเชิญนี้ถูกใช้งานครบตามจำนวนที่กำหนดแล้ว", "This invite link has reached its maximum uses"),
  };
  const invalidMessage =
    previewError ||
    invalidReasonMap[preview?.reason] ||
    pickLang("ลิงก์คำเชิญไม่ถูกต้องหรือหมดอายุแล้ว", "Invite link is invalid or expired");
  const isEditor = preview?.role === "editor";
  const roleBadge = isEditor ? pickLang("ผู้แก้ไข (Editor)", "Editor") : pickLang("ผู้ดู (Viewer)", "Viewer");
  const roleLabel = isEditor ? pickLang("เพิ่มและแก้ไขลิงก์ในโฟลเดอร์ได้", "Can add and edit links in this folder") : pickLang("เปิดดูลิงก์ในโฟลเดอร์ได้ (อ่านอย่างเดียว)", "Can view links in this folder (read-only)");
  const inviteMeta = formatInviteMetaSummary(preview);
  const isLoggedIn = Boolean(state.data.user?.isAuthenticated);
  const safeCover = safeImgUrl(folderCover);
  const joinDisabled = Boolean(isInvalidInvite || previewLoading || (isLiveTokenFlow && !preview));

  return `
    <div class="screen-scroll">
      <div class="app-pad" style="display:flex;flex-direction:column;gap:18px;min-height:100%;">
        <div style="display:flex;align-items:center;justify-content:space-between;">
          <span class="brand-heading" style="font-size:25px;">Sherlink</span>
          <span class="tb-pill-badge" style="border:none;">
            ${icons.folder(14)} ${escHtml(pickLang("คำเชิญ", "Invite"))} · ${escHtml(roleBadge)}
          </span>
        </div>

        <div>
          <h2 style="margin:0 0 5px;font-size:24px;">${escHtml(pickLang("คำเชิญเข้าโฟลเดอร์", "Folder invitation"))}</h2>
          <p style="margin:0;font-size:14px;color:var(--ink-secondary);">
            ${escHtml(
              previewLoading
                ? pickLang("กำลังตรวจสอบรายละเอียดคำเชิญโฟลเดอร์...", "Loading folder invitation details...")
                : pickLang(`${inviterName} ชวนคุณเข้าร่วมโฟลเดอร์ "${folderName}"`, `${inviterName} invited you to join "${folderName}"`)
            )}
          </p>
        </div>

        ${
          previewLoading
            ? `<div class="settings-card" style="padding:18px;text-align:center;color:var(--ink-secondary);font-size:13.5px;">
                 ${escHtml(pickLang("กำลังโหลดข้อมูลโฟลเดอร์ที่ได้รับเชิญ...", "Fetching invited folder details..."))}
               </div>`
            : isInvalidInvite
            ? `<div style="background:var(--bg-danger-soft);color:var(--ink-danger);border:1px solid var(--border-danger-soft);border-radius:12px;padding:12px;font-size:13px;font-weight:600;">
                 ${escHtml(invalidMessage)}
               </div>`
            : ""
        }

        ${
          !previewLoading && !previewError
            ? `<div class="settings-card" style="border-color:var(--border-divider);">
          <div style="height:148px;overflow:hidden;background:var(--bg-thumb);display:flex;align-items:center;justify-content:center;">
            ${
              safeCover
                ? `<img src="${escHtml(safeCover)}" alt="" style="width:100%;height:100%;object-fit:cover;" />`
                : `<span style="color:var(--ink-secondary);display:inline-flex;">${icons.folder(38)}</span>`
            }
          </div>
          <div style="padding:13px;">
            <h3 style="margin:0 0 6px;font-size:20px;">${escHtml(folderName)}</h3>
            <p style="margin:0;font-size:13px;color:var(--ink-secondary);display:flex;align-items:center;gap:7px;">
              ${icons.people(17)}
              <span>${escHtml(pickLang(`${count} ลิงก์`, `${count} links`))}${memberCount ? ` · ${escHtml(pickLang(`${Number(memberCount)} สมาชิก`, `${Number(memberCount)} members`))}` : ""} · ${escHtml(roleLabel)}</span>
            </p>
            ${
              inviteMeta
                ? `<p style="margin:6px 0 0;font-size:12px;color:var(--ink-muted);">${escHtml(inviteMeta)}</p>`
                : ""
            }
          </div>
        </div>`
            : ""
        }

        <div style="background:var(--bg-muted);border-radius:13px;padding:13px;display:flex;flex-direction:column;gap:8px;">
          <strong style="font-size:15px;">${escHtml(pickLang(`สิทธิ์เมื่อเข้าร่วมโฟลเดอร์ (${roleBadge})`, `Folder permissions (${roleBadge})`))}</strong>
          <div class="inline-flex-row" style="font-size:13px;">
            <span style="color:var(--theme-accent-text);display:inline-flex;">${icons.check(17)}</span>
            <span>${escHtml(pickLang("เปิดดูโพสต์และคำอธิบายที่เก็บไว้ในโฟลเดอร์", "View saved posts and descriptions in this folder"))}</span>
          </div>
          <div class="inline-flex-row" style="font-size:13px;">
            <span style="color:var(--theme-accent-text);display:inline-flex;">${icons.check(17)}</span>
            <span>${escHtml(isEditor ? pickLang("เพิ่ม ย้าย และจัดระเบียบลิงก์ร่วมกับเพื่อนได้", "Add, move, and organize links with others") : pickLang("ติดตามอัปเดตลิงก์ใหม่ในโฟลเดอร์ได้ (ไม่สามารถลบหรือแก้ไขโฟลเดอร์)", "Follow new links in this folder (cannot edit or delete folder)"))}</span>
          </div>
        </div>

        <div style="margin-top:auto;display:flex;flex-direction:column;gap:8px;">
          ${
            isLiveTokenFlow && !isInvalidInvite
              ? `<button
                   type="button"
                   class="btn-outline-pill"
                   style="min-height:46px;width:100%;font-weight:700;"
                   data-open-invite-in-app="${escHtml(pendingToken)}"
                 >
                   ${escHtml(pickLang("เปิดในแอป Sherlink", "Open in Sherlink App"))}
                 </button>`
              : ""
          }
          <button
            type="button"
            class="btn-accent-pill full48"
            data-accept-invite="${escHtml(folderId)}"
            ${joinDisabled ? "disabled" : ""}
          >
            ${escHtml(
              previewLoading
                ? pickLang("กำลังโหลด...", "Loading...")
                : isLoggedIn
                  ? pickLang("เข้าร่วมโฟลเดอร์", "Join folder")
                  : pickLang("เข้าสู่ระบบเพื่อเข้าร่วมโฟลเดอร์นี้", "Sign in to join this folder")
            )}
          </button>
          ${
            isLoggedIn
              ? `<button type="button" class="link-more-btn" style="text-decoration:none;color:var(--ink-secondary);font-weight:400;" data-go-screen="login" data-auth-ctx="invite">
                   ${escHtml(pickLang("สลับบัญชีก่อนเข้าร่วมโฟลเดอร์", "Switch account before joining"))}
                 </button>`
              : ""
          }
        </div>
      </div>
    </div>
  `;
}

export function renderWebAuthView(state) {
  const screen = state.ui.screen;
  const preview = state.ui.invitePreview || null;
  const hasLiveInviteToken = Boolean(String(state.ui.pendingInviteToken || "").trim());
  const invFolder = preview || (!hasLiveInviteToken ? getFolderById(state.ui.inviteFolderId) : null);
  const invCover = safeImgUrl(preview?.folder_cover_url || invFolder?.cover || "");
  const isInvite = screen === "inviteLanding" || state.ui.authContext === "invite";

  const rightBody =
    screen === "inviteLanding"
      ? renderInviteLandingScreen(state)
      : screen === "checkEmail"
        ? renderCheckEmailScreen(state)
        : renderAuthCardFormContent(state, { desktop: true });

  return `
    <div class="pc-auth-shell" data-pc-cream="1" data-node-id="383:9076">
      <img class="pc-auth-wave-red" src="./assets/icons/pc-auth-red-corner.svg" alt="" />
      <img class="pc-auth-wave-lavender" src="./assets/icons/pc-auth-lavender-wave.svg" alt="" />

      <div class="pc-auth-inner">
        <section class="pc-auth-brand-stage">
          <div class="pc-auth-brand-copy">
            <div class="figma-wordmark-row desktop-hero">
              <span class="pc-auth-wordmark">Sherlink</span>
              <img class="figma-wordmark-rays pc" src="./assets/icons/login-wordmark-accent.svg?v=2" alt="" />
            </div>
            <p class="pc-auth-tagline">${pickLang("เซฟลิงก์ที่ชอบ<br />กลับมาดูได้ทุกเมื่อ", "Save what you love.<br />Come back to it anytime.")}</p>
          </div>

          <img
            class="pc-auth-cherries-art"
            src="./assets/icons/login-cherry-illustration.svg?v=2"
            alt="Sherlink cherries illustration"
          />
        </section>

        <section class="pc-auth-form-col">
          <div class="pc-auth-card">
            <div class="pc-auth-lang-row">${renderAuthLangPill()}</div>
            ${
              isInvite && preview && screen !== "inviteLanding"
                ? `
              <div class="pc-invite-preview-banner">
                <div class="pc-invite-preview-thumb">
                  ${
                    invCover
                      ? `<img src="${escHtml(invCover)}" alt="" />`
                      : `<span style="color:var(--ink-secondary);display:inline-flex;">${icons.folder(22)}</span>`
                  }
                </div>
                <div style="min-width:0;">
                  <strong style="display:block;font-size:14px;color:var(--ink-primary);">${escHtml(pickLang(`เข้าร่วม "${preview.folder_name || "โฟลเดอร์ที่แชร์"}"`, `Join "${preview.folder_name || "Shared folder"}"`))}</strong>
                  <span style="font-size:12.5px;color:var(--ink-secondary);">${escHtml(pickLang(`คำเชิญจาก ${preview.inviter_name || "เพื่อนของคุณ"}`, `Invited by ${preview.inviter_name || "your friend"}`))}</span>
                </div>
              </div>`
                : ""
            }
            ${rightBody}
          </div>
        </section>
      </div>
    </div>
  `;
}
