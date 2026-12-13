/**
 * Application Entrypoint, Event Dispatcher & Focus-Preserving Renderer for Sherlink Web App.
 */
import { COVER_CHOICES, FOLDER_NAME_SUGGESTIONS } from "./data/seed.js";
import { extractFirstStandardEmoji } from "./data/emojiCatalog.js";
import {
  store,
  inferPlatform,
  filterLinks,
  sortFolderLinksPinnedFirst,
  getFolderById,
  getLinkById,
  isQaModeEnabled,
  resolveDefaultViewportMode,
  getBangkokTodayIso,
  formatThaiMonthYear,
  getDaysInMonth,
  stepYearMonth,
  canEditItemContent,
  canDeleteItem,
  savePendingShareDraft,
  loadPendingShareDraft,
} from "./state/store.js";
import { apiClient } from "./services/apiClient.js";
import {
  getAuthMode,
  hasValidSession,
  hasRefreshableSession,
  isProtectedScreen,
  isProtectedViewport,
  handleSupabaseAuthChange,
  createFrameCoalescer,
} from "./services/routeGuard.js";
import { supabaseAuth } from "./services/supabaseAuth.js";
import { enableWebPush, disableWebPush } from "./services/pushClient.js";
import { startRealtimeSync, stopRealtimeSync, refreshRealtimeAccessToken } from "./services/realtimeClient.js";
import { icons, escHtml } from "./components/icons.js";
import { getLang, setLang, pickLang } from "./i18n/index.js";

if (typeof document !== "undefined") {
  if (document.documentElement) {
    document.documentElement.lang = getLang();
  }
  document.title = pickLang("Sherlink — เก็บลิงก์ไว้ในที่เดียว", "Sherlink — Save all your links in one place");
}
import { renderPostMenuAndDialog } from "./screens/common.js";
import {
  buildInviteNativeAppUrls,
  renderLoginScreen,
  renderEmailLoginScreen,
  renderCheckEmailScreen,
  renderInviteLandingScreen,
} from "./screens/auth.js";
import { renderHomeScreen, renderHomeLinksSectionInner } from "./screens/home.js";
import {
  WATCH_LATER_FOLDER_ID,
  renderFoldersScreen,
  renderFolderDetailScreen,
  renderFolderSheets,
  renderFoldersGridInner,
  renderFolderDetailLinksInner,
  getLinksForFolderDetail,
  resolveFolderDetailTarget,
} from "./screens/folders.js";
import {
  canEditItemTitle,
  canPinItemInFolder,
  formatPostDetailTitleAndDesc,
  getPreviewMediaImages,
  renderLinkDetailScreen,
  renderSavedPreviewScreen,
  renderSaveAndReminderSheets,
  renderDuplicateUrlWarningBanner,
  isGenericOrNoisyTitle,
  isFolderSharedFlag,
  resolveDetailNavIds,
} from "./screens/links.js";
import { renderAiScreen } from "./screens/ai.js";
import { renderMcpScreen, renderMcpConsentScreen } from "./screens/mcp.js";
import {
  renderProfileScreen,
  renderDisplayScreen,
  renderSecurityScreen,
  renderHelpScreen,
  renderProfileSheets,
} from "./screens/profile.js";
import {
  renderWebView,
  renderExtensionPopup,
  renderPcHomeLinksSectionInner,
  renderPcFoldersGridInner,
  renderPcFolderDetailLinksInner,
  renderPcFavoriteListInner,
} from "./screens/webExtension.js";
import { renderTestbedPanel } from "./screens/testbed.js";

const appEl = document.getElementById("app");

function captureAuthSnapshot() {
  return {
    gen: store.state.api?.authGeneration || 0,
    uid: String(store.state.data.user?.id || ""),
  };
}

function isSameAuthSnapshot(snap) {
  return (
    Boolean(snap) &&
    (store.state.api?.authGeneration || 0) === snap.gen &&
    String(store.state.data.user?.id || "") === snap.uid
  );
}

function isFolderOwnerRole(folder, memberBundle = null) {
  if (!folder) return false;
  const role = String(memberBundle?.caller_role || folder.role || "")
    .trim()
    .toLowerCase();
  return !role || role === "owner";
}

let _folderCoverUploadSeq = 0;
let _aiTestSeq = 0;

function renderActiveMobileScreen(state) {
  switch (state.ui.screen) {
    case "login":
      return renderLoginScreen(state);
    case "emailLogin":
      return renderEmailLoginScreen(state);
    case "checkEmail":
      return renderCheckEmailScreen(state);
    case "inviteLanding":
      return renderInviteLandingScreen(state);
    case "home":
      return renderHomeScreen(state);
    case "folders":
      return renderFoldersScreen(state);
    case "folderDetail":
      return renderFolderDetailScreen(state);
    case "linkDetail":
      return renderLinkDetailScreen(state);
    case "savedPreview":
      return renderSavedPreviewScreen(state);
    case "ai":
      return renderAiScreen(state);
    case "mcp":
      return renderMcpScreen(state);
    case "mcpConsent":
      return renderMcpConsentScreen(state);
    case "profile":
      return renderProfileScreen(state);
    case "display":
      return renderDisplayScreen(state);
    case "security":
      return renderSecurityScreen(state);
    case "help":
      return renderHelpScreen(state);
    default:
      return renderHomeScreen(state);
  }
}

function renderSimulatedHostApp(appName) {
  const isTikTok = appName === "tiktok";
  const isIG = appName === "instagram";
  const isYT = appName === "youtube";
  const isTwitter = appName === "twitter";

  return `
    <div class="simulated-host-app">
      <div class="sim-host-topbar">
        <button style="background:rgba(0,0,0,0.6);color:#fff;border:none;border-radius:20px;padding:5px 12px;font-size:11.5px;cursor:pointer;" data-close-host-app="1">
          ${escHtml(pickLang("ปิดโหมดจำลองแอป", "Exit App Preview"))}
        </button>
        <span style="font-weight:700;">${isTikTok ? pickLang("TikTok (กำลังเล่นคลิป)", "TikTok (Playing)") : isIG ? "Instagram Reels" : isYT ? "YouTube" : "𝕏 X"}</span>
        <span style="font-size:11px;opacity:0.85;">Host App</span>
      </div>
      <div class="sim-host-content" style="background-image:url('./assets/covers/coffee.png');">
        <div class="sim-host-sidebar">
          <div class="sim-host-action-btn">
            <div class="sim-host-action-icon">${icons.profile(20)}</div>
            <span>+</span>
          </div>
          <div class="sim-host-action-btn">
            <div class="sim-host-action-icon" style="color:#ef4444;">${icons.cherry(18)}</div>
            <span>89.2K</span>
          </div>
          <div class="sim-host-action-btn">
            <div class="sim-host-action-icon" style="background:#fed053;color:#000;border:1.5px solid #000;">${icons.share(18)}</div>
            <span style="font-weight:800;color:#fed053;">${escHtml(pickLang("แชร์", "Share"))}</span>
          </div>
        </div>
        <div class="sim-host-meta">
          <strong style="font-size:15px;">${isTikTok ? "@minimal.lifestyle" : isIG ? "@cafe.hopping" : "@traveler.bkk"}</strong>
          <p style="margin:0;font-size:13px;line-height:1.4;opacity:0.95;">
            ${isTikTok ? pickLang("TikTok - Make Your Day — แนะนำคลิปไวรัลยอดนิยม", "TikTok - Make Your Day — Trending Clips") : pickLang("รีวิวคาเฟ่มินิมอลย่านอารีย์ 2026", "Minimalist Cafe Review in Ari 2026")}
          </p>
        </div>
      </div>
    </div>
  `;
}

function renderViewportContent(state) {
  const isAuthScreen = ["login", "emailLogin", "checkEmail", "inviteLanding"].includes(state.ui.screen);
  if (state.ui.viewportMode === "web") {
    return `
      ${renderWebView(state)}
      ${state.ui.activeSheet ? `<div class="pc-modal-portal">${[renderPostMenuAndDialog(state.ui, state.data.links, state.data.folders, state.data.user?.id), renderFolderSheets(state), renderSaveAndReminderSheets(state), renderProfileSheets(state)].join("")}</div>` : ""}
      ${state.ui.toast ? `<div class="toast-banner pc-toast-banner">${escHtml(state.ui.toast)}</div>` : ""}
    `;
  }
  if (state.ui.viewportMode === "extension" && isQaModeEnabled()) {
    return renderExtensionPopup(state);
  }

  const sheetsHtml = [
    renderPostMenuAndDialog(state.ui, state.data.links, state.data.folders, state.data.user?.id),
    renderFolderSheets(state),
    renderSaveAndReminderSheets(state),
    renderProfileSheets(state),
  ].join("");

  const hostAppBackdrop =
    isQaModeEnabled() && state.ui.simulatedSourceApp ? renderSimulatedHostApp(state.ui.simulatedSourceApp) : "";

  return `
    <div class="phone-bezel ${isQaModeEnabled() ? "qa-bezel" : "responsive-mobile"}">
      <main class="phone-frame" aria-label="Sherlink">
        ${hostAppBackdrop}
        ${renderActiveMobileScreen(state)}
        ${sheetsHtml}
        ${state.ui.toast ? `<div class="toast-banner">${escHtml(state.ui.toast)}</div>` : ""}
      </main>
    </div>
  `;
}

function ensureActiveLinkDetailEngagementLoaded(state) {
  const ui = state?.ui;
  if (!ui || (ui.screen !== "linkDetail" && ui.pcSection !== "linkDetail")) return;
  const targetItem = (ui.activeLinkId ? getLinkById(ui.activeLinkId) : null) || state.data?.links?.[0] || null;
  const activeId = targetItem?.id || ui.activeLinkId;
  if (!activeId || ui.itemEngagementById?.[activeId]) return;
  if (state.api?.mode !== "mock" && !state.data?.user?.isAuthenticated) return;
  maybeFetchItemEngagement(activeId);
}

let _lastMobileDetailKey = "";

function renderApp() {
  const state = store.state;
  ensureActiveLinkDetailEngagementLoaded(state);
  const activeEl = document.activeElement;
  let focusInfo = null;
  if (activeEl && activeEl.tagName && ["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName)) {
    const dataAttrs = Array.from(activeEl.attributes)
      .filter((a) => a.name.startsWith("data-") || a.name === "id")
      .map((a) => `[${a.name}="${CSS.escape(a.value)}"]`)
      .join("");
    if (dataAttrs) {
      focusInfo = {
        selector: `${activeEl.tagName.toLowerCase()}${dataAttrs}`,
        start: activeEl.selectionStart,
        end: activeEl.selectionEnd,
      };
    }
  }

  const scrollSelectors = [
    ".screen-scroll",
    ".tb-ins-body",
    ".pc-main",
    ".pc-sidebar",
    ".figma-detail-scroll",
    ".figma-add-sheet-scroll",
    ".bottom-sheet",
    ".pc-modal-portal",
  ];
  const isMobileDetail =
    state.ui.viewportMode !== "web" &&
    (state.ui.screen === "linkDetail" || state.ui.screen === "savedPreview");
  const mobileDetailKey = isMobileDetail
    ? `${state.ui.screen}|${state.ui.activeLinkId || ""}|${state.ui.previewIndex ?? ""}`
    : "";
  const resetMobileDetailScroll = Boolean(isMobileDetail && mobileDetailKey !== _lastMobileDetailKey);
  _lastMobileDetailKey = mobileDetailKey;
  const savedScrolls = scrollSelectors.map((sel) => appEl.querySelector(sel)?.scrollTop || 0);

  const healthDotClass =
    state.api.mode === "mock"
      ? "mock"
      : state.api.healthStatus === "healthy"
        ? "ok"
        : state.api.healthStatus === "offline"
          ? "err"
          : "";

  const isUnlocked = hasRefreshableSession(state) || state.ui.authGuardEnabled === false;
  const quickButtons = [
    { id: "login", label: "10 Login", protected: false },
    { id: "home", label: "11 Home", protected: true },
    { id: "folders", label: "14 Folders", protected: true },
    { id: "folderDetail", label: "15 Folder Detail", protected: true },
    { id: "saveSheet", label: "1 Save Link", protected: true },
    { id: "linkDetail", label: "5 Link Detail", protected: true },
    { id: "reminderSheet", label: "6 Reminder", protected: true },
    { id: "savedPreview", label: "7 Preview", protected: true },
    { id: "ai", label: "18 AI Config", protected: true },
    { id: "profile", label: "19 Profile", protected: true },
    { id: "display", label: "20 Themes", protected: true },
    { id: "inviteLanding", label: "23 Invite", protected: false },
    { id: "inviteSheet", label: "24 Share", protected: true },
  ];

  const showQaToggle = isQaModeEnabled();
  const isCollapsed = !showQaToggle || state.ui.qaPanelCollapsed !== false;

  appEl.innerHTML = isCollapsed
    ? `
      <div class="tb-clean-stage ${state.ui.viewportMode === "web" ? "is-pc-stage" : "is-mobile-stage"}">
        ${renderViewportContent(state)}
        ${
          showQaToggle
            ? `<button class="qa-floating-toggle" data-action="toggle-qa-panel" title="${escHtml(pickLang("เปิด QA & API Testbed Panel", "Open QA & API Testbed Panel"))}" style="display:inline-flex;align-items:center;gap:6px;">
          ${icons.shield(14)} <span>QA &amp; API</span>
        </button>`
            : ""
        }
      </div>
    `
    : `
      <div class="tb-root">
        <header class="tb-topbar">
          <div class="tb-brand">
            <span style="color:var(--theme-swatch);display:inline-flex;">${icons.cherry(22)}</span>
            <span class="tb-brand-logo">Sherlink</span>
            <span class="tb-pill-badge">Interactive UI &amp; Backend Testbed</span>
          </div>

          <div class="tb-segmented" role="tablist" aria-label="Viewport Mode">
            <button class="tb-seg-btn ${state.ui.viewportMode === "mobile" ? "active" : ""}" data-viewport-switch="mobile">
              Mobile (390×844)
            </button>
            <button class="tb-seg-btn ${state.ui.viewportMode === "web" ? "active" : ""}" data-viewport-switch="web">
              W1 Web View
            </button>
            <button class="tb-seg-btn ${state.ui.viewportMode === "extension" ? "active" : ""}" data-viewport-switch="extension">
              E1 Extension
            </button>
          </div>

          <div class="tb-topbar-actions">
            <button class="tb-status-pill" data-ping-health="1" title="${escHtml(pickLang("คลิกเพื่อตรวจสอบ Backend Health", "Click to check Backend Health"))}">
              <span class="tb-dot ${healthDotClass}"></span>
              <span>
                ${
                  state.api.mode === "mock"
                    ? "Mock Mode Active"
                    : state.api.healthStatus === "healthy"
                      ? "FastAPI Healthy"
                      : "FastAPI Live Mode"
                }
              </span>
            </button>
            <button class="tb-btn" data-toggle-inspector="1">
              ${state.ui.inspectorVisible ? escHtml(pickLang("ซ่อน Inspector", "Hide Inspector")) : escHtml(pickLang("แสดง Inspector", "Show Inspector"))}
            </button>
            <button class="tb-btn" data-action="toggle-qa-panel">
              ${escHtml(pickLang("ย่อเป็นโหมด Figma 1:1", "Minimize to Figma 1:1"))}
            </button>
          </div>
        </header>

        <div class="tb-workspace ${state.ui.inspectorVisible ? "" : "inspector-hidden"}">
          <div class="tb-stage-col">
            <div class="tb-quick-nav" aria-label="Screen quick switcher">
              ${quickButtons
                .map((b) => {
                  const isActive =
                    (b.id === "saveSheet" && state.ui.activeSheet?.type === "saveLink") ||
                    (b.id === "reminderSheet" && state.ui.activeSheet?.type === "reminder") ||
                    (b.id === "inviteSheet" && state.ui.activeSheet?.type === "invite") ||
                    (state.ui.viewportMode === "mobile" && !state.ui.activeSheet && state.ui.screen === b.id);
                  return `<button class="tb-qbtn ${isActive ? "active" : ""}" data-quick-jump="${b.id}" style="display:inline-flex;align-items:center;gap:4px;">${b.protected && !isUnlocked ? icons.lock(12) : ""}${b.label}</button>`;
                })
                .join("")}
            </div>

            ${renderViewportContent(state)}
          </div>

          ${state.ui.inspectorVisible ? renderTestbedPanel(state) : ""}
        </div>
      </div>
    `;

  scrollSelectors.forEach((sel, idx) => {
    const el = appEl.querySelector(sel);
    if (!el) return;
    if (resetMobileDetailScroll && (sel === ".figma-detail-scroll" || sel === ".screen-scroll")) {
      el.scrollTop = 0;
      return;
    }
    if (savedScrolls[idx]) el.scrollTop = savedScrolls[idx];
  });
  if (resetMobileDetailScroll && typeof window !== "undefined" && typeof window.scrollTo === "function") {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }

  if (focusInfo) {
    const target = appEl.querySelector(focusInfo.selector);
    if (target) {
      target.focus();
      if (typeof focusInfo.start === "number" && target.setSelectionRange) {
        try {
          target.setSelectionRange(focusInfo.start, focusInfo.end);
        } catch {
          // Non-text inputs ignore setSelectionRange
        }
      }
    }
  }
}

function openSaveSheet(prefill = {}) {
  const state = store.state;
  const folderId =
    prefill.folderId !== undefined
      ? prefill.folderId
      : state.ui.activeFolderId || state.data.folders[0]?.id || null;
  const url = prefill.url || "";
  const { platform, domain } = inferPlatform(url || "https://www.instagram.com/reel/SharelyDemo");

  const currentViewport = state.ui.viewportMode === "web" ? "web" : "mobile";
  const targetScreen = ["home", "folders", "folderDetail", "linkDetail"].includes(state.ui.screen)
    ? state.ui.screen
    : "home";
  const allowed = store.navigate(targetScreen, { viewportMode: currentViewport });
  if (!allowed) return false;

  if (typeof prefill.simulatedSourceApp !== "undefined") {
    store.state.ui.simulatedSourceApp = prefill.simulatedSourceApp;
  }
  store.state.ui.addLinkExpanded = false;
  store.state.ui.folderPickerSheetOpen = false;
  store.state.ui.createFolderSheetOpen = false;
  store.openSheet({
    type: "saveLink",
    draft: {
      url,
      platform: prefill.platform || platform,
      domain: prefill.domain || domain,
      title: prefill.title || "",
      description: prefill.description || "",
      coverUrl: prefill.coverUrl || null,
      media_items: prefill.media_items || [],
      embed_url: prefill.embed_url || null,
      embed_type: prefill.embed_type || "none",
      preview_status: prefill.preview_status || "ok",
      previewLoading: Boolean(prefill.previewLoading),
      folderId,
      pinned: Boolean(prefill.pinned),
      showAdvanced: false,
      tags: prefill.tags || [],
      note: prefill.note || "",
      reminder: "",
      reminderDate: null,
      reminderTime: "18:00",
      scheduleType: "once",
      repeatEveryDays: null,
      sourceApp: prefill.sourceApp || platform,
    },
  });
  return true;
}

function clampReminderMonthAndDay(rawYm, rawDay) {
  const todayIso = getBangkokTodayIso();
  const todayYm = todayIso.slice(0, 7);
  const todayDay = Number(todayIso.slice(8, 10)) || 1;
  const ym = rawYm && rawYm >= todayYm ? rawYm : todayYm;
  const maxDay = getDaysInMonth(ym);
  let day = Math.min(Math.max(1, Number(rawDay || todayDay)), maxDay);
  if (ym === todayYm && day < todayDay) {
    day = todayDay;
  }
  return { ym, day };
}

function openReminderSheet(linkId) {
  const item = getLinkById(linkId) || store.state.data.links[0];
  if (!item) return;
  const todayIso = getBangkokTodayIso();
  const initialYm = item.reminderDate ? item.reminderDate.slice(0, 7) : todayIso.slice(0, 7);
  const initialDay = Number(item.reminderDate?.slice(8, 10)) || Number(todayIso.slice(8, 10)) || 1;
  const { ym, day } = clampReminderMonthAndDay(initialYm, initialDay);
  store.state.ui.reminderScheduleType = item.scheduleType || "once";
  store.state.ui.reminderRepeatDays = item.repeatEveryDays || 3;
  store.openSheet({
    type: "reminder",
    linkId: item.id,
    day,
    monthLabel: formatThaiMonthYear(ym),
    yearMonth: ym,
    time: item.reminderTime || "18:00",
    scheduleType: item.scheduleType || "once",
    repeatEveryDays: item.repeatEveryDays || 3,
  });
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function copyText(text) {
  if (!navigator.clipboard?.writeText) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const _autoEnrichedItemIds = new Set();
const _failedDirectVideoIds = new Set();
const scheduleSearchEmit = createFrameCoalescer(() => store.emit());

function patchSearchResultsInPlace(scope, prevValue, nextValue) {
  if (typeof document === "undefined" || !appEl) return false;
  const hadQuery = Boolean(String(prevValue || "").trim());
  const hasQuery = Boolean(String(nextValue || "").trim());
  if (scope === "home") {
    const pcHome = appEl.querySelector('[data-search-list-host="pc-home"]');
    if (pcHome) {
      pcHome.innerHTML = renderPcHomeLinksSectionInner(store.state);
      return true;
    }
    const pcFav = appEl.querySelector('[data-search-list-host="pc-favorite"]');
    if (pcFav) {
      pcFav.innerHTML = renderPcFavoriteListInner(store.state);
      const countEl = appEl.querySelector('[data-search-count="pc-favorite"]');
      if (countEl) {
        const grid = pcFav.firstElementChild;
        countEl.textContent = String(grid?.classList?.contains("pc-link-grid") ? grid.children.length : 0);
      }
      return true;
    }
    const mobileHome = appEl.querySelector('[data-search-list-host="mobile-home"]');
    if (mobileHome && hadQuery === hasQuery) {
      mobileHome.innerHTML = renderHomeLinksSectionInner(store.state);
      return true;
    }
    return false;
  }
  if (scope === "folders") {
    const pcFolders = appEl.querySelector('[data-search-list-host="pc-folders"]');
    if (pcFolders) {
      pcFolders.innerHTML = renderPcFoldersGridInner(store.state);
      return true;
    }
    const mobileFolders = appEl.querySelector('[data-search-list-host="mobile-folders"]');
    if (mobileFolders) {
      mobileFolders.innerHTML = renderFoldersGridInner(store.state);
      return true;
    }
    return false;
  }
  if (scope === "folderDetail") {
    const pcDetail = appEl.querySelector('[data-search-list-host="pc-folder-detail"]');
    if (pcDetail) {
      pcDetail.innerHTML = renderPcFolderDetailLinksInner(store.state);
      return true;
    }
    const mobileDetail = appEl.querySelector('[data-search-list-host="mobile-folder-detail"]');
    if (mobileDetail) {
      mobileDetail.innerHTML = renderFolderDetailLinksInner(store.state);
      return true;
    }
    return false;
  }
  return false;
}

function maybeFetchItemEngagement(itemId) {
  if (!itemId) return;
  apiClient.fetchItemEngagement(itemId).catch(() => {});
}

function buildDetailNavContext(targetId) {
  const { ui, data } = store.state;
  const inFolderView = ui.screen === "folderDetail" || (ui.viewportMode === "web" && ui.pcSection === "folderDetail");
  const inFavView = ui.viewportMode === "web" && ui.pcSection === "favorite";
  let list = data.links || [];
  let detailContextLabel = "";
  if (inFolderView) {
    const f = resolveFolderDetailTarget(store.state);
    const folderLinks = getLinksForFolderDetail(store.state, f);
    list = sortFolderLinksPinnedFirst(
      filterLinks(folderLinks, ui.folderDetailSearch, ui.folderDetailFilter, {
        platform: ui.folderPlatformFilter || "all",
        contentType: ui.folderContentTypeFilter || "all",
      })
    );
    detailContextLabel = f?.name || "";
  } else if (inFavView) {
    list = filterLinks(list.filter((l) => Boolean(l.favorite)), ui.homeSearch, "all");
    detailContextLabel = pickLang("ชื่นชอบ", "Favorites");
  } else if (ui.screen === "savedPreview") {
    const unread = list.filter((l) => l.status === "unread");
    list = unread.length ? unread : list;
    detailContextLabel = pickLang("ยังไม่ได้ดู", "Unviewed");
  } else {
    list = filterLinks(list, ui.homeSearch, ui.homeFilter, {
      platform: ui.homePlatformFilter || "all",
      contentType: ui.homeContentTypeFilter || "all",
    });
  }
  const detailNavIds = list.map((l) => l.id);
  if (targetId && !detailNavIds.includes(targetId)) detailNavIds.unshift(targetId);
  return { detailNavIds, detailContextLabel };
}

function navigateToLinkDetail(itemId, extras = {}) {
  const targetId = itemId || store.state.ui.activeLinkId;
  const ok = store.navigate("linkDetail", {
    ...(targetId ? { activeLinkId: targetId } : {}),
    ...extras,
    viewportMode: extras.viewportMode || (store.state.ui.viewportMode === "web" ? "web" : "mobile"),
  });
  if (ok && targetId) {
    maybeFetchItemEngagement(targetId);
  }
  return ok;
}

function maybeAutoEnrichItem(itemId) {
  if (!itemId || store.state.api.mode !== "live" || _autoEnrichedItemIds.has(itemId)) return;
  const item = getLinkById(itemId);
  if (!item || item.previewStatus === "private_or_restricted" || item.enrichStatus === "failed") return;
  const desc = String(item.description || "").trim();
  const targetUrl = String(item.canonicalUrl || item.url || "");
  const isYt = /youtube\.com|youtu\.be/i.test(targetUrl) || String(item.platform || "").toLowerCase() === "youtube";
  const isYtPlaceholderDesc = isYt && (desc.startsWith("By ") || desc.startsWith("วิดีโอ YouTube"));
  const hasGenericTitle = isGenericOrNoisyTitle(item.title, item.platform, targetUrl);
  const needsEnrich =
    !item.coverUrl ||
    !desc ||
    isYtPlaceholderDesc ||
    hasGenericTitle ||
    (isYt && !item.embed_url && !/youtube\.com\/(?:post\/|@|channel\/|c\/|user\/)/i.test(targetUrl));
  if (!needsEnrich) return;
  _autoEnrichedItemIds.add(itemId);
  apiClient.refreshItemPreview(itemId, { silent: true }).catch(() => {});
}

// =========================================================
// DELEGATED INPUT / CHANGE HANDLERS
// =========================================================
appEl.addEventListener("input", (e) => {
  const el = e.target;
  const { ui, data, api } = store.state;

  if (el.dataset.searchInput === "home") {
    const prev = ui.homeSearch;
    ui.homeSearch = el.value;
    if (!patchSearchResultsInPlace("home", prev, el.value)) scheduleSearchEmit();
  } else if (el.dataset.searchInput === "folders") {
    const prev = ui.folderSearch;
    ui.folderSearch = el.value;
    if (!patchSearchResultsInPlace("folders", prev, el.value)) scheduleSearchEmit();
  } else if (el.dataset.searchInput === "folderDetail") {
    const prev = ui.folderDetailSearch;
    ui.folderDetailSearch = el.value;
    if (!patchSearchResultsInPlace("folderDetail", prev, el.value)) scheduleSearchEmit();
  } else if (el.dataset.bindDisplaynameSignup) {
    ui.authDisplayName = el.value;
    ui.authError = null;
  } else if (el.dataset.bindEmailLogin) {
    ui.authEmail = el.value;
    ui.authError = null;
  } else if (el.dataset.bindPasswordLogin) {
    ui.authPassword = el.value;
    ui.authError = null;
  } else if (el.dataset.editNote) {
    const item = getLinkById(el.dataset.editNote);
    if (item) {
      item.note = el.value;
      store.save();
    }
  } else if (el.dataset.bindNoteDraft !== undefined) {
    ui.noteDraft = el.value;
  } else if (el.dataset.bindTitleDraft !== undefined) {
    ui.titleDraft = el.value;
  } else if (el.dataset.bindTagDraft !== undefined) {
    ui.tagDraft = el.value;
  } else if (el.dataset.bindInlineFolderName !== undefined) {
    ui.inlineFolderName = el.value;
  } else if (el.dataset.bindInlineFolderEmoji !== undefined) {
    ui.inlineFolderEmoji = el.value;
  } else if (el.dataset.bindPasswordConfirm !== undefined) {
    ui.authPasswordConfirm = el.value;
  } else if (el.dataset.bindSaveUrl && ui.activeSheet?.type === "saveLink") {
    const prevUrl = String(ui.activeSheet.draft.url || "");
    ui.activeSheet.draft.url = el.value;
    if (prevUrl.trim() !== String(el.value || "").trim()) {
      _savePreviewReqSeq += 1;
      ui.activeSheet.draft.title = "";
      ui.activeSheet.draft.description = "";
      ui.activeSheet.draft.coverUrl = null;
      ui.activeSheet.draft.media_items = [];
      ui.activeSheet.draft.embed_url = null;
      ui.activeSheet.draft.embed_type = "none";
      ui.activeSheet.draft.preview_status = "ok";
      ui.activeSheet.draft.previewLoading = false;
      ui.activeSheet.draft.existingCount = 0;
      ui.activeSheet.draft.existingItems = [];
    }
    const { platform, domain } = inferPlatform(el.value);
    ui.activeSheet.draft.platform = platform;
    ui.activeSheet.draft.domain = domain;
    const dupHost = document.querySelector("[data-dup-warning-host]");
    if (dupHost) {
      dupHost.innerHTML = renderDuplicateUrlWarningBanner(el.value, data.links || [], data.folders || [], {
        existingCount: ui.activeSheet.draft.existingCount,
        existingItems: ui.activeSheet.draft.existingItems,
      });
    }
  } else if (el.dataset.bindSaveTitle && ui.activeSheet?.type === "saveLink") {
    ui.activeSheet.draft.title = el.value;
  } else if (el.dataset.bindSaveNote && ui.activeSheet?.type === "saveLink") {
    ui.activeSheet.draft.note = el.value;
  } else if (el.dataset.bindFolderName && ui.activeSheet) {
    ui.activeSheet.nameDraft = el.value;
  } else if (el.dataset.bindCalTime && ui.activeSheet?.type === "reminder") {
    ui.activeSheet.time = el.value;
  } else if (el.dataset.bindAiEndpoint) {
    data.aiConfig.endpointUrl = el.value;
    store.save();
  } else if (el.dataset.bindAiModel) {
    data.aiConfig.model = el.value;
    store.save();
  } else if (el.dataset.bindAiKey) {
    data.aiConfig.apiKey = el.value;
    store.save();
  } else if (el.dataset.bindNickname && ui.activeSheet?.type === "editNickname") {
    ui.activeSheet.value = el.value;
  } else if (el.dataset.extUrl) {
    ui.extensionDraft = ui.extensionDraft || {};
    const prevExtUrl = String(ui.extensionDraft.url || "").trim();
    const nextExtUrl = String(el.value || "").trim();
    if (prevExtUrl !== nextExtUrl) {
      _extPreviewReqSeq += 1;
      ui.extensionDraft.title = "";
      ui.extensionDraft.description = "";
      ui.extensionDraft.coverUrl = null;
      ui.extensionDraft.media_items = [];
      ui.extensionDraft.embed_url = null;
      ui.extensionDraft.embed_type = "none";
    }
    ui.extensionDraft.url = el.value;
    Object.assign(ui.extensionDraft, inferPlatform(el.value));
  } else if (el.dataset.extNote) {
    ui.extensionDraft = ui.extensionDraft || {};
    ui.extensionDraft.note = el.value;
  } else if (el.dataset.bindApiBase) {
    api.baseUrl = el.value;
  } else if (el.dataset.bindSupabaseUrl) {
    api.supabaseUrl = el.value;
  } else if (el.dataset.bindSupabaseKey) {
    api.supabaseAnonKey = el.value;
  } else if (el.dataset.bindUserId) {
    api.userId = el.value;
  } else if (el.dataset.bindLatency) {
    api.latencyMs = Number(el.value) || 0;
  } else if (el.dataset.commentInput) {
    ui.commentDraftByItemId = ui.commentDraftByItemId || {};
    ui.commentDraftByItemId[el.dataset.commentInput] = el.value;
  } else if (el.dataset.editCommentInput) {
    ui.editingCommentDraft = el.value;
  }
});

appEl.addEventListener("change", async (e) => {
  const el = e.target;
  const ui = store.state.ui;
  if (el.dataset.selectTestItem) {
    ui.activeLinkId = el.value;
    ui.descExpanded = false;
    store.emit();
  } else if (el.dataset.folderCoverInput) {
    const file = el.files?.[0];
    const targetSheet = ui.activeSheet;
    if (!file || !targetSheet) return;
    if (file.size > 5 * 1024 * 1024) {
      ui.folderCoverError = pickLang("ไฟล์รูปต้องมีขนาดไม่เกิน 5 MB", "Image file must be 5 MB or smaller");
      store.emit();
      return;
    }
    const startAuth = captureAuthSnapshot();
    const uploadSeq = (_folderCoverUploadSeq += 1);
    ui.folderCoverUploading = true;
    ui.folderCoverError = "";
    store.emit();
    try {
      const res = await apiClient.uploadFolderCover(file);
      if (ui.activeSheet !== targetSheet || !isSameAuthSnapshot(startAuth)) {
        return;
      }
      if (res?.ok && res.data?.cover_url) {
        targetSheet.coverDraft = res.data.cover_url;
        targetSheet.resetCover = false;
        store.showToast(pickLang("อัปโหลดรูปปกเรียบร้อย", "Cover image uploaded"));
      } else {
        ui.folderCoverError = res?.error || pickLang("อัปโหลดรูปปกไม่สำเร็จ", "Failed to upload cover");
      }
    } catch (err) {
      if (ui.activeSheet === targetSheet && isSameAuthSnapshot(startAuth)) {
        ui.folderCoverError = err?.message || pickLang("อัปโหลดรูปปกไม่สำเร็จ", "Failed to upload cover");
      }
    } finally {
      if (uploadSeq === _folderCoverUploadSeq && isSameAuthSnapshot(startAuth)) {
        ui.folderCoverUploading = false;
        store.emit();
      }
    }
  } else if (el.dataset.inviteExpiry) {
    ui.inviteExpiry = el.value || "7d";
    store.emit();
  } else if (el.dataset.inviteMaxUses !== undefined) {
    ui.inviteMaxUses = el.value ?? "";
    store.emit();
  } else if (el.dataset.toggleForceRefresh) {
    store.state.api.summarizeOptions.forceRefresh = el.checked;
    store.emit();
  } else if (el.dataset.toggleSaveNote) {
    store.state.api.summarizeOptions.saveToNote = el.checked;
    store.emit();
  } else if (el.dataset.toggleAuthGuard) {
    ui.authGuardEnabled = el.checked;
    if (
      el.checked &&
      !hasValidSession(store.state) &&
      (isProtectedScreen(ui.screen) || isProtectedViewport(ui.viewportMode))
    ) {
      store.navigate(ui.screen, { viewportMode: ui.viewportMode });
    } else {
      store.emit();
    }
  } else if (el.dataset.toggleDevBypass) {
    store.state.api.useDevBypass = el.checked;
    store.emit();
  } else if (el.dataset.toggleSeen) {
    const item = getLinkById(el.dataset.toggleSeen);
    if (item && canEditItemContent(item, store.state.data.folders, store.state.data.user?.id)) {
      apiClient.patchLink(el.dataset.toggleSeen, { status: el.checked ? "read" : "unread" });
    } else {
      el.checked = !el.checked;
      store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
    }
  } else if (el.dataset.csvFolder !== undefined) {
    ui.csvExportFolderId = el.value || "all";
    store.emit();
  } else if (el.dataset.csvUnreadOnly !== undefined) {
    ui.csvExportUnreadOnly = el.checked;
    store.emit();
  }
});

const PENDING_INVITE_STORAGE_KEY = "sharely_pending_invite_v1";
const PENDING_MCP_OAUTH_STORAGE_KEY = "sherlink_pending_mcp_oauth_v1";

function savePendingMcpOAuthId(requestId) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (requestId) {
      sessionStorage.setItem(PENDING_MCP_OAUTH_STORAGE_KEY, String(requestId).trim());
    } else {
      sessionStorage.removeItem(PENDING_MCP_OAUTH_STORAGE_KEY);
    }
  } catch {}
}

function loadPendingMcpOAuthId() {
  try {
    if (typeof sessionStorage === "undefined") return "";
    return String(sessionStorage.getItem(PENDING_MCP_OAUTH_STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

function loadMcpPageData() {
  if (store.state.api.mode === "live" && store.state.data.user?.isAuthenticated) {
    apiClient.listMcpConnections().catch(() => {});
    apiClient.listMcpTokens().catch(() => {});
  }
}

const _mcpActionInFlight = new Set();

async function _runConfirmedMcpAction({
  inFlightKey,
  confirmMessage,
  requestFn,
  successMessage,
  failMessage,
}) {
  if (!inFlightKey || _mcpActionInFlight.has(inFlightKey)) return;
  if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm(confirmMessage)) {
    return;
  }
  _mcpActionInFlight.add(inFlightKey);
  try {
    const res = await requestFn();
    if (res?.stale) return;
    if (res?.ok) {
      store.showToast(successMessage);
    } else {
      store.showToast(res?.error || failMessage);
    }
  } finally {
    _mcpActionInFlight.delete(inFlightKey);
  }
}

function savePendingInvite(token, role = "viewer") {
  try {
    if (typeof localStorage === "undefined") return;
    if (token) {
      localStorage.setItem(PENDING_INVITE_STORAGE_KEY, JSON.stringify({ token, role }));
    } else {
      localStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    }
  } catch {}
}

function loadPendingInvite() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(PENDING_INVITE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

let _invitePreviewReqSeq = 0;

function loadInvitePreviewForToken(rawToken) {
  const cleanToken = String(rawToken || "").trim();
  if (!cleanToken) return Promise.resolve(null);
  const seq = (_invitePreviewReqSeq += 1);
  store.state.ui.invitePreviewLoading = true;
  store.state.ui.invitePreviewError = "";
  store.state.ui.invitePreview = null;
  store.emit();

  return apiClient
    .previewInvite(cleanToken)
    .then((res) => {
      if (seq !== _invitePreviewReqSeq || String(store.state.ui.pendingInviteToken || "").trim() !== cleanToken) {
        return res;
      }
      store.state.ui.invitePreviewLoading = false;
      if (res?.ok && res.data) {
        store.state.ui.invitePreview = res.data;
        store.state.ui.invitePreviewError = "";
        if (res.data.valid === false) {
          savePendingInvite(null);
        }
      } else {
        store.state.ui.invitePreview = null;
        store.state.ui.invitePreviewError =
          res?.error || pickLang("ไม่พบลิงก์คำเชิญนี้หรือลิงก์หมดอายุแล้ว", "This invite link is invalid or has expired");
        if (res?.status === 404 || res?.status === 410) {
          savePendingInvite(null);
        }
      }
      store.emit();
      return res;
    })
    .catch(() => {
      if (seq !== _invitePreviewReqSeq || String(store.state.ui.pendingInviteToken || "").trim() !== cleanToken) {
        return null;
      }
      store.state.ui.invitePreviewLoading = false;
      store.state.ui.invitePreview = null;
      store.state.ui.invitePreviewError = pickLang(
        "ไม่สามารถโหลดรายละเอียดคำเชิญได้ กรุณาลองใหม่อีกครั้ง",
        "Could not load invite details. Please try again."
      );
      store.emit();
      return null;
    });
}

function openInviteInNativeApp(rawToken, { autoAttempt = false } = {}) {
  const cleanToken = String(rawToken || "").trim();
  if (!cleanToken || typeof window === "undefined") return false;
  const ua = String(navigator?.userAgent || "");
  const isAndroid = /\bAndroid\b/i.test(ua);
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const { customSchemeUrl, androidIntentUrl } = buildInviteNativeAppUrls(cleanToken, window.location.href);

  if (isAndroid && androidIntentUrl) {
    window.location.href = androidIntentUrl;
    return true;
  }
  if (isIos && customSchemeUrl && !autoAttempt) {
    window.location.href = customSchemeUrl;
    return true;
  }
  if (!autoAttempt) {
    store.showToast(
      pickLang(
        "เปิดลิงก์นี้บนมือถือ Android หรือ iOS เพื่อเข้าผ่านแอป Sherlink",
        "Open this link on Android or iOS to launch the Sherlink app"
      )
    );
  }
  return false;
}

function cleanInvitePathFromHistory() {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  try {
    const cleanUrl = new URL(window.location.href);
    const hadInvitePath = /^\/invite\/[^/?#]+/i.test(cleanUrl.pathname);
    const hadInviteParam = cleanUrl.searchParams.has("invite") || cleanUrl.searchParams.has("web");
    if (hadInvitePath || hadInviteParam) {
      if (hadInvitePath) cleanUrl.pathname = "/";
      cleanUrl.searchParams.delete("invite");
      cleanUrl.searchParams.delete("role");
      cleanUrl.searchParams.delete("web");
      window.history.replaceState({}, "", cleanUrl.toString());
    }
  } catch {}
}

function completePostAuthNavigation(fallbackScreen = "home") {
  if (store.state.api.mode === "live") {
    apiClient.hydrateWorkspace().catch(() => {});
  }
  const activeVp = store.state.ui.viewportMode === "web" ? "web" : "mobile";
  const redirect = store.state.ui.postAuthRedirect;
  store.state.ui.postAuthRedirect = null;
  if (store.state.ui.authContext === "invite" || store.state.ui.pendingInviteToken) {
    store.navigate("inviteLanding", { viewportMode: activeVp, allowGuestSwitch: true });
    if (store.state.ui.pendingInviteToken && !store.state.ui.invitePreview && !store.state.ui.invitePreviewLoading) {
      void loadInvitePreviewForToken(store.state.ui.pendingInviteToken);
    }
    return;
  }
  const pendingMcpId = store.state.ui.mcpOAuthPendingId || loadPendingMcpOAuthId();
  if (pendingMcpId) {
    store.state.ui.mcpOAuthPendingId = pendingMcpId;
    store.navigate("mcpConsent", { viewportMode: activeVp });
    apiClient.fetchMcpOAuthRequest(pendingMcpId).catch(() => {});
    return;
  }
  if (redirect && redirect.screen) {
    if (redirect.screen === "linkDetail") {
      navigateToLinkDetail(redirect.activeLinkId ?? store.state.ui.activeLinkId, {
        viewportMode: redirect.viewportMode || activeVp,
        activeFolderId: redirect.activeFolderId ?? store.state.ui.activeFolderId,
      });
      return;
    }
    if (redirect.screen === "mcp") {
      _pendingOpenSection = null;
      cleanHandledQueryParams(["section"]);
      store.navigate("mcp", {
        viewportMode: redirect.viewportMode || activeVp,
        pcSection: redirect.pcSection || "mcp",
      });
      loadMcpPageData();
      return;
    }
    store.navigate(redirect.screen, {
      viewportMode: redirect.viewportMode || activeVp,
      activeFolderId: redirect.activeFolderId ?? store.state.ui.activeFolderId,
      activeLinkId: redirect.activeLinkId ?? store.state.ui.activeLinkId,
    });
    applyPendingDeepLinks();
    return;
  }
  if (store.state.ui.activeSheet?.type !== "saveLink" || ["login", "emailLogin", "checkEmail"].includes(store.state.ui.screen)) {
    store.navigate(fallbackScreen, { viewportMode: activeVp });
  }
  applyPendingDeepLinks();
}

const PASSIVE_DATASET_KEYS = new Set([
  "testid",
  "id",
  "index",
  "role",
  "deleteMode",
  "folderId",
  "menuFolder",
  "filterScope",
  "authCtx",
  "shareApp",
  "forceRefresh",
  "itemId",
  "platform",
  "contentType",
  "fallback",
  "emoji",
  "tag",
  "scheduleType",
  "delta",
  "commentInput",
  "editCommentInput",
  "customEmojiInput",
  "sharedEngagement",
  "commentId",
  "slideImg",
]);

const _pinInFlightIds = new Set();
const _titleSaveInFlightIds = new Set();
const _commentSubmitInFlightIds = new Set();
const _commentSaveEditInFlightIds = new Set();
const _commentDeleteInFlightIds = new Set();
const _reactionInFlightKeys = new Set();

async function submitCommentGuarded(targetId, rawDraft) {
  if (!targetId || _commentSubmitInFlightIds.has(targetId)) return;
  const trimmed = String(rawDraft || "").trim();
  if (!trimmed) {
    store.showToast(pickLang("กรุณาพิมพ์ความคิดเห็นก่อนส่ง", "Please enter a comment before sending"));
    return;
  }
  _commentSubmitInFlightIds.add(targetId);
  try {
    await apiClient.createItemComment(targetId, trimmed);
  } finally {
    _commentSubmitInFlightIds.delete(targetId);
  }
}

async function toggleReactionGuarded(targetId, emoji) {
  if (!targetId || !emoji) return;
  const lockKey = `${targetId}:${emoji}`;
  if (_reactionInFlightKeys.has(lockKey)) return;
  _reactionInFlightKeys.add(lockKey);
  try {
    await apiClient.toggleItemReaction(targetId, emoji);
  } finally {
    _reactionInFlightKeys.delete(lockKey);
  }
}

function findInteractiveTarget(startEl) {
  let cur = startEl;
  while (cur && cur !== appEl) {
    if (cur.dataset) {
      const actionKeys = Object.keys(cur.dataset).filter(
        (k) =>
          !k.startsWith("bind") &&
          !PASSIVE_DATASET_KEYS.has(k) &&
          k !== "searchInput" &&
          k !== "editNote"
      );
      if (actionKeys.length > 0) {
        if (cur.classList?.contains("modal-backdrop") && startEl !== cur) {
          cur = cur.parentElement;
          continue;
        }
        return cur;
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

const _autoRefreshedBrokenSlideIds = new Set();
let _savePreviewReqSeq = 0;
let _extPreviewReqSeq = 0;

// Fallback cleanly to official embed iframe if a resolved CDN <video> stream expires or fails to play,
// and handle broken multi-image slide <img> elements with silent refresh + fallback UI.
appEl.addEventListener(
  "error",
  (e) => {
    const el = e.target;
    if (!el) return;
    if (el.tagName === "IMG" && el.dataset?.slideImg === "1") {
      el.style.display = "none";
      const fallback = el.parentElement?.querySelector?.('[data-slide-fallback="1"]');
      if (fallback) fallback.hidden = false;
      const itemId = String(el.dataset.itemId || "").trim();
      if (itemId && store.state.api.mode === "live" && !_autoRefreshedBrokenSlideIds.has(itemId)) {
        _autoRefreshedBrokenSlideIds.add(itemId);
        apiClient.refreshItemPreview(itemId, { silent: true, preserveTitle: true }).catch(() => {});
      }
      return;
    }
    if (el.tagName !== "VIDEO" || !el.classList?.contains("figma-preview-video")) return;
    const ui = store.state.ui;
    if (ui.activeLinkId) {
      _failedDirectVideoIds.add(ui.activeLinkId);
    }
    if (ui.playingVideoDirectUrl) {
      ui.playingVideoDirectUrl = "";
      ui.videoPlaying = true;
      store.emit();
    }
  },
  true
);

// =========================================================
// DELEGATED CLICK HANDLERS
// =========================================================
appEl.addEventListener("click", async (e) => {
  const target = findInteractiveTarget(e.target);
  if (!target) return;

  const d = target.dataset;
  const { ui, data, api } = store.state;

  // 0. Unified Figma data-action handlers
  if (d.action) {
    const act = d.action;
    if (act === "toggle-qa-panel") {
      if (!isQaModeEnabled()) return;
      ui.qaPanelCollapsed = !(ui.qaPanelCollapsed !== false);
      ui.inspectorVisible = !ui.qaPanelCollapsed;
      store.emit();
      return;
    }
    if (act === "toggle-home-all-links") {
      ui.showAllHomeLinks = !ui.showAllHomeLinks;
      store.emit();
      return;
    }
    if (act === "toggle-desc-expand") {
      ui.descExpanded = !ui.descExpanded;
      store.emit();
      return;
    }
    if (act === "trigger-folder-cover-upload") {
      appEl.querySelector('[data-folder-cover-input="1"]')?.click();
      return;
    }
    if (act === "reset-folder-cover" && ui.activeSheet) {
      ui.activeSheet.coverDraft = null;
      ui.activeSheet.resetCover = true;
      ui.folderCoverError = "";
      store.emit();
      return;
    }
    if (act === "set-invite-role") {
      const nextRole = d.role === "editor" ? "editor" : "viewer";
      ui.sharePermission = nextRole;
      store.emit();
      return;
    }
    if (act === "toggle-filter-drawer") {
      ui.filterDrawerOpen = !ui.filterDrawerOpen;
      store.emit();
      return;
    }
    if (act === "create-mcp-token") {
      const nameInput = document.getElementById("mcpTokenNameInput");
      const tokenName = nameInput?.value?.trim() || "MCP Client";
      const res = await apiClient.createMcpToken(tokenName);
      if (res?.stale) return;
      if (res?.ok) {
        if (nameInput) nameInput.value = "";
        store.showToast(pickLang(`สร้าง MCP Token "${tokenName}" แล้ว`, `Created MCP Token "${tokenName}"`));
      } else {
        store.showToast(res?.error || pickLang("สร้าง MCP Token ไม่สำเร็จ", "Failed to create MCP Token"));
      }
      return;
    }
    if (act === "refresh-mcp-tokens") {
      const res = await apiClient.listMcpTokens();
      if (res?.stale) return;
      if (res?.ok) {
        store.showToast(pickLang("รีเฟรชรายการ MCP Token แล้ว", "MCP Token list refreshed"));
      } else {
        store.showToast(res?.error || pickLang("โหลดรายการ MCP Token ไม่สำเร็จ", "Failed to load MCP Token list"));
      }
      return;
    }
    if (act === "copy-mcp-raw-token") {
      const raw = (ui.latestMcpRawToken || store.state.api.mcpApiToken || "").trim();
      if (!raw) {
        store.showToast(pickLang("ยังไม่มี Token ให้คัดลอก", "No token to copy yet"));
        return;
      }
      const copied = await copyText(raw);
      store.showToast(copied ? pickLang("คัดลอก MCP Token แล้ว", "MCP Token copied") : pickLang("คัดลอกอัตโนมัติไม่สำเร็จ", "Auto-copy failed"));
      return;
    }
    if (act === "copy-mcp-config") {
      const raw = (ui.latestMcpRawToken || store.state.api.mcpApiToken || "").trim();
      if (!raw) {
        store.showToast(pickLang("กรุณาสร้าง Token ก่อนคัดลอก Config", "Please create a token before copying config"));
        return;
      }
      const base = (store.state.api.baseUrl || "https://just-save-it-api.onrender.com").replace(/\/+$/, "");
      const cfgSnippet = JSON.stringify(
        {
          mcpServers: {
            sherlink: {
              url: `${base}/mcp`,
              headers: {
                Authorization: `Bearer ${raw}`,
              },
            },
          },
        },
        null,
        2
      );
      const copied = await copyText(cfgSnippet);
      store.showToast(copied ? pickLang("คัดลอก MCP Config (JSON) แล้ว", "MCP Config (JSON) copied") : pickLang("คัดลอกอัตโนมัติไม่สำเร็จ", "Auto-copy failed"));
      return;
    }
    if (act === "dismiss-mcp-raw-token") {
      ui.latestMcpRawToken = "";
      store.emit();
      return;
    }
    if (act === "revoke-mcp-token") {
      const tokId = d.id || d.tokenId;
      if (!tokId) return;
      await _runConfirmedMcpAction({
        inFlightKey: `tok:${tokId}`,
        confirmMessage: pickLang(
          "ต้องการเพิกถอน MCP Token นี้ใช่ไหม? AI Client ที่ใช้ Token นี้จะเชื่อมต่อไม่ได้อีก",
          "Revoke this MCP Token? Clients using it will lose access.",
        ),
        requestFn: () => apiClient.revokeMcpToken(tokId),
        successMessage: pickLang("เพิกถอน MCP Token แล้ว", "MCP Token revoked"),
        failMessage: pickLang("เพิกถอน MCP Token ไม่สำเร็จ", "Failed to revoke MCP Token"),
      });
      return;
    }
    if (act === "copy-mcp-url") {
      const base = (store.state.api.baseUrl || "https://just-save-it-api.onrender.com").replace(/\/+$/, "");
      const mcpUrl = (ui.mcpCanonicalUrl || `${base}/mcp`).trim();
      const copied = await copyText(mcpUrl);
      store.showToast(copied ? pickLang("คัดลอก MCP URL แล้ว", "MCP URL copied") : pickLang("คัดลอกอัตโนมัติไม่สำเร็จ", "Auto-copy failed"));
      return;
    }
    if (act === "refresh-mcp-connections") {
      const res = await apiClient.listMcpConnections();
      if (res?.stale) return;
      if (res?.ok) {
        store.showToast(pickLang("รีเฟรชรายการแอป AI ที่เชื่อมต่อแล้ว", "Connected AI apps refreshed"));
      } else {
        store.showToast(res?.error || pickLang("โหลดรายการเชื่อมต่อไม่สำเร็จ", "Failed to load connected AI apps"));
      }
      return;
    }
    if (act === "revoke-mcp-connection") {
      const famId = d.id;
      if (!famId) return;
      await _runConfirmedMcpAction({
        inFlightKey: `conn:${famId}`,
        confirmMessage: pickLang(
          "ต้องการยกเลิกการเชื่อมต่อแอป AI นี้ใช่ไหม? แอปจะต้องขออนุญาตเข้าสู่ระบบใหม่",
          "Disconnect this AI app? It will need to sign in and authorize again.",
        ),
        requestFn: () => apiClient.revokeMcpConnection(famId),
        successMessage: pickLang("ยกเลิกการเชื่อมต่อแอป AI แล้ว", "AI app disconnected"),
        failMessage: pickLang("ยกเลิกการเชื่อมต่อไม่สำเร็จ", "Failed to disconnect AI app"),
      });
      return;
    }
    if (act === "create-mcp-oauth-client") {
      const nameInput = document.getElementById("mcpManualClientNameInput");
      const redirectInput = document.getElementById("mcpManualRedirectUriInput");
      const clientName = nameInput?.value?.trim() || "MCP Client";
      const redirectUri = redirectInput?.value?.trim() || "";
      if (!redirectUri) {
        store.showToast(pickLang("กรุณากรอก Redirect URL ก่อนสร้าง Client", "Please enter a Redirect URL first"));
        return;
      }
      const res = await apiClient.createManualMcpOAuthClient(clientName, redirectUri);
      if (res?.stale) return;
      if (res?.ok) {
        if (nameInput) nameInput.value = "";
        if (redirectInput) redirectInput.value = "";
        store.showToast(pickLang(`สร้าง OAuth Client "${clientName}" แล้ว`, `Created OAuth Client "${clientName}"`));
      } else {
        store.showToast(res?.error || pickLang("สร้าง OAuth Client ไม่สำเร็จ", "Failed to create OAuth Client"));
      }
      return;
    }
    if (act === "dismiss-mcp-oauth-client") {
      ui.latestMcpOAuthClient = null;
      store.emit();
      return;
    }
    if (act === "copy-mcp-oauth-client-id") {
      const cid = String(ui.latestMcpOAuthClient?.client_id || "").trim();
      if (!cid) return;
      const copied = await copyText(cid);
      store.showToast(copied ? pickLang("คัดลอก Client ID แล้ว", "Client ID copied") : pickLang("คัดลอกอัตโนมัติไม่สำเร็จ", "Auto-copy failed"));
      return;
    }
    if (act === "copy-mcp-oauth-client-secret") {
      const csec = String(ui.latestMcpOAuthClient?.client_secret || "").trim();
      if (!csec) return;
      const copied = await copyText(csec);
      store.showToast(copied ? pickLang("คัดลอก Client Secret แล้ว", "Client Secret copied") : pickLang("คัดลอกอัตโนมัติไม่สำเร็จ", "Auto-copy failed"));
      return;
    }
    if (act === "revoke-mcp-oauth-client") {
      const cid = d.id;
      if (!cid) return;
      await _runConfirmedMcpAction({
        inFlightKey: `client:${cid}`,
        confirmMessage: pickLang(
          "ต้องการเพิกถอน OAuth Client นี้ใช่ไหม? แอปที่ใช้ Client ID นี้จะเชื่อมต่อไม่ได้อีก",
          "Revoke this OAuth Client? Apps using this Client ID will lose access.",
        ),
        requestFn: () => apiClient.revokeManualMcpOAuthClient(cid),
        successMessage: pickLang("เพิกถอน OAuth Client แล้ว", "OAuth Client revoked"),
        failMessage: pickLang("เพิกถอน OAuth Client ไม่สำเร็จ", "Failed to revoke OAuth Client"),
      });
      return;
    }
    if (act === "mcp-oauth-approve" || act === "mcp-oauth-deny") {
      if (ui.mcpOAuthSubmitting) return;
      const reqId = String(ui.mcpOAuthRequest?.request_id || ui.mcpOAuthPendingId || loadPendingMcpOAuthId() || "").trim();
      if (!reqId) {
        store.showToast(pickLang("ไม่พบรหัสคำขอ OAuth", "Missing OAuth request ID"));
        return;
      }
      const approved = act === "mcp-oauth-approve";
      const res = await apiClient.submitMcpOAuthDecision(reqId, approved);
      if (res?.stale) return;
      if (res?.ok && res.data?.redirect_url && /^https?:\/\//i.test(res.data.redirect_url)) {
        savePendingMcpOAuthId(null);
        ui.mcpOAuthPendingId = "";
        ui.mcpOAuthRequest = null;
        if (typeof window !== "undefined") {
          window.location.replace(res.data.redirect_url);
        }
      } else {
        const msg = res?.error || pickLang("ไม่สามารถดำเนินการอนุญาต OAuth ได้", "Could not complete OAuth authorization");
        if (res?.status === 404 || res?.status === 410) {
          savePendingMcpOAuthId(null);
          ui.mcpOAuthPendingId = "";
          ui.mcpOAuthError = msg;
          store.emit();
        }
        store.showToast(msg);
      }
      return;
    }
    if (act === "connect-extension") {
      const token = (store.state.api.bearerToken || "").trim();
      if (!token) {
        store.showToast(pickLang("ยังไม่มี Live Access Token (โปรดเข้าสู่ระบบก่อน)", "No Live Access Token yet (please sign in first)"));
        return;
      }
      const mintRes = await apiClient.mintExtensionSession();
      if (!mintRes?.ok || !mintRes.data?.access_token) {
        store.showToast(
          mintRes?.error || pickLang("เชื่อมต่อ Extension ไม่สำเร็จชั่วคราว กรุณาลองใหม่", "Could not connect Extension right now. Please retry.")
        );
        return;
      }
      const mintedAccess = mintRes.data.access_token;
      if (typeof window !== "undefined") {
        const extPayload = {
          accessToken: mintedAccess,
          refreshToken: mintRes.data.refresh_token || "",
          expiresAt: mintRes.data.expires_at ?? null,
          user: mintRes.data.user || null,
          apiBaseUrl: store.state.api.baseUrl || "",
          supabaseUrl: store.state.api.supabaseUrl || "",
          supabaseAnonKey: store.state.api.supabaseAnonKey || "",
        };
        window.postMessage(
          { type: "SHERLINK_EXTENSION_CONNECT", source: "sherlink-web", ...extPayload },
          window.location.origin
        );
        window.postMessage(
          { type: "SHARELY_EXTENSION_CONNECT", source: "sharely-web", ...extPayload },
          window.location.origin
        );
      }
      const copied = await copyText(mintedAccess);
      store.showToast(
        copied
          ? pickLang("ส่ง Session แยกไปยัง Extension และคัดลอก Token แล้ว", "Independent session sent to Extension and token copied")
          : pickLang("ส่ง Session แยกไปยังหน้าต่าง Extension แล้ว", "Independent session sent to Extension window")
      );
      return;
    }
    if (act === "open-pdpa-policy") {
      store.openSheet({ type: "pdpaPolicy" });
      return;
    }
    if (act === "open-delete-account") {
      store.openSheet({ type: "deleteAccount" });
      return;
    }
    if (act === "confirm-delete-account") {
      if (ui.deleteAccountBusy) return;
      const confirmVal = (document.getElementById("deleteAccountConfirmInput")?.value || "").trim();
      if (confirmVal !== "DELETE") {
        store.showToast(pickLang("กรุณาพิมพ์ DELETE ให้ถูกต้องเพื่อยืนยัน", "Please type DELETE accurately to confirm"));
        return;
      }
      const startGen = store.state.api?.authGeneration || 0;
      ui.deleteAccountBusy = true;
      store.emit();
      try {
        const res = await apiClient.deleteAccount();
        if (res?.stale) {
          return;
        }
        if (!res?.ok) {
          if ((store.state.api?.authGeneration || 0) === startGen) {
            store.showToast(res?.error || pickLang("ลบบัญชีไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to delete account. Please try again."));
          }
          return;
        }
        if (!store.state.data.user?.isAuthenticated) {
          savePendingShareDraft(null);
          _pendingShareDraft = null;
          store.state.ui.pendingShareUrl = "";
          stopRealtimeSync();
          store.closeSheet();
          store.navigate("login", { allowGuestSwitch: true });
        }
      } finally {
        ui.deleteAccountBusy = false;
        store.emit();
      }
      return;
    }
    if (act === "open-notifications") {
      ui.notificationScreenOpen = true;
      ui.showNotifications = true;
      if (ui.viewportMode === "web") ui.pcSection = "notifications";
      store.emit();
      return;
    }
    if (act === "close-notifications") {
      ui.notificationScreenOpen = false;
      ui.showNotifications = false;
      if (ui.viewportMode === "web" && ui.pcSection === "notifications") ui.pcSection = "home";
      store.emit();
      return;
    }
    if (act === "mark-all-notifications-read") {
      store.markAllNotificationsRead();
      store.showToast(pickLang("อ่านแจ้งเตือนทั้งหมดแล้ว", "All notifications marked read"));
      return;
    }
    if (act === "open-notification-item") {
      const n = data.notifications.find((item) => item.id === d.id);
      store.markNotificationRead(d.id);
      ui.notificationScreenOpen = false;
      ui.showNotifications = false;
      if (n?.linkId) {
        navigateToLinkDetail(n.linkId, {
          detailNavIds: [n.linkId],
          detailContextLabel: pickLang("การแจ้งเตือน", "Notifications"),
        });
      } else if (n?.folderId) {
        store.navigate("folderDetail", {
          activeFolderId: n.folderId,
          viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
        });
      } else {
        if (ui.viewportMode === "web") ui.pcSection = "home";
        store.emit();
      }
      return;
    }
    if (act === "set-ui-lang") {
      const next = setLang(d.lang);
      if (typeof document !== "undefined") {
        document.title = pickLang("Sherlink — เก็บลิงก์ไว้ในที่เดียว", "Sherlink — Save all your links in one place");
      }
      for (const link of store.state.data.links || []) {
        if (!link) continue;
        if (link.savedAgo === "เมื่อสักครู่" || link.savedAgo === "Just now") {
          link.savedAgo = pickLang("เมื่อสักครู่", "Just now");
        }
        if (link.scheduleType === "every_n_days" && link.repeatEveryDays && link.reminderTime) {
          link.reminder = pickLang(`ทุก ${link.repeatEveryDays} วัน · ${link.reminderTime}`, `Every ${link.repeatEveryDays}d · ${link.reminderTime}`);
        }
      }
      if (store.state.ui.activeSheet?.type === "reminder") {
        store.state.ui.activeSheet.monthLabel = null;
      }
      store.rebuildNotificationsFromWorkspace();
      try {
        if (typeof window !== "undefined" && typeof window.postMessage === "function") {
          window.postMessage({ type: "SHERLINK_EXTENSION_LANG", lang: next }, window.location.origin);
        }
      } catch {
        // ignore cross-frame postMessage errors
      }
      store.emit();
      store.showToast(next === "en" ? "Switched language to English" : "เปลี่ยนภาษาเป็นภาษาไทยแล้ว");
      return;
    }
    if (act === "reset-home-filters") {
      ui.homeSearch = "";
      ui.homeFilter = "all";
      ui.homePlatformFilter = "all";
      ui.homeContentTypeFilter = "all";
      ui.filterDrawerOpen = false;
      store.emit();
      return;
    }
    if (act === "set-auth-mode") {
      ui.authMode = d.mode || "login";
      ui.authError = null;
      ui.authVerifyFailed = false;
      if (d.mode === "checkEmail") {
        store.navigate("checkEmail", { allowGuestSwitch: true });
      } else {
        store.navigate("login", { allowGuestSwitch: true });
      }
      return;
    }
    if (act === "clear-verify-failed") {
      ui.authVerifyFailed = false;
      ui.authError = null;
      store.emit();
      return;
    }
    if (act === "toggle-show-password") {
      ui.showPassword = !ui.showPassword;
      store.emit();
      return;
    }
    if (act === "send-reset-link") {
      const email = (ui.authEmail || data.user.email || "").trim();
      if (!email) {
        ui.authError = pickLang("กรุณากรอกอีเมลที่ใช้สมัคร", "Please enter your registered email");
        store.emit();
        return;
      }
      const res = await apiClient.sendPasswordReset(email);
      if (res && !res.ok) {
        ui.authError = res.error || pickLang("ส่งลิงก์ตั้งรหัสผ่านไม่สำเร็จ", "Failed to send password reset link");
        store.emit();
        store.showToast(ui.authError);
        return;
      }
      ui.authMode = "login";
      store.showToast(pickLang(`ส่งลิงก์ตั้งรหัสผ่านใหม่ไปที่ ${email} แล้ว`, `Password reset link sent to ${email}`));
      store.navigate("checkEmail", { allowGuestSwitch: true });
      return;
    }
    if (act === "toggle-add-link-expand" && ui.activeSheet?.type === "saveLink") {
      ui.addLinkExpanded = !ui.addLinkExpanded;
      ui.activeSheet.draft.showAdvanced = ui.addLinkExpanded;
      store.emit();
      return;
    }
    if (act === "paste-clipboard-url" && ui.activeSheet?.type === "saveLink") {
      let clip = "";
      try {
        clip = (await navigator.clipboard.readText()) || "";
      } catch {}
      const trimmedClip = clip.trim();
      if (!/^https?:\/\//i.test(trimmedClip)) {
        store.showToast(pickLang("ไม่พบลิงก์ในคลิปบอร์ด กรุณาวางลิงก์เอง (Ctrl+V)", "No link found in clipboard. Please paste manually (Ctrl+V)"));
        return;
      }
      const reqSeq = ++_savePreviewReqSeq;
      const reqUrl = trimmedClip;
      ui.activeSheet.draft.title = "";
      ui.activeSheet.draft.description = "";
      ui.activeSheet.draft.coverUrl = null;
      ui.activeSheet.draft.media_items = [];
      ui.activeSheet.draft.embed_url = null;
      ui.activeSheet.draft.embed_type = "none";
      ui.activeSheet.draft.preview_status = "ok";
      ui.activeSheet.draft.previewLoading = true;
      ui.activeSheet.draft.existingCount = 0;
      ui.activeSheet.draft.existingItems = [];
      ui.activeSheet.draft.url = trimmedClip;
      const pastedPlatform = inferPlatform(trimmedClip);
      ui.activeSheet.draft.platform = pastedPlatform.platform;
      ui.activeSheet.draft.domain = pastedPlatform.domain;
      store.emit();
      try {
        const pv = await apiClient.previewUrl(trimmedClip);
        if (
          reqSeq === _savePreviewReqSeq &&
          pv.ok &&
          pv.data &&
          ui.activeSheet?.type === "saveLink" &&
          String(ui.activeSheet.draft.url || "").trim() === reqUrl
        ) {
          ui.activeSheet.draft.title = pv.data.title || ui.activeSheet.draft.title;
          ui.activeSheet.draft.description = pv.data.description || "";
          ui.activeSheet.draft.platform = pv.data.platform || ui.activeSheet.draft.platform;
          ui.activeSheet.draft.domain = pv.data.domain || ui.activeSheet.draft.domain;
          ui.activeSheet.draft.coverUrl = pv.data.image_url || pv.data.media_items?.[0] || ui.activeSheet.draft.coverUrl;
          ui.activeSheet.draft.media_items = Array.isArray(pv.data.media_items) ? pv.data.media_items : [];
          ui.activeSheet.draft.embed_url = pv.data.embed_url || null;
          ui.activeSheet.draft.embed_type = pv.data.embed_type || "none";
          ui.activeSheet.draft.preview_status = pv.data.preview_status || "ok";
          ui.activeSheet.draft.existingCount = Number(pv.data.existing_count || 0);
          ui.activeSheet.draft.existingItems = Array.isArray(pv.data.existing_items) ? pv.data.existing_items : [];
        }
      } finally {
        if (
          reqSeq === _savePreviewReqSeq &&
          ui.activeSheet?.type === "saveLink" &&
          String(ui.activeSheet.draft.url || "").trim() === reqUrl
        ) {
          ui.activeSheet.draft.previewLoading = false;
        }
        store.emit();
      }
      return;
    }
    if (act === "open-folder-picker-sheet") {
      ui.folderPickerSheetOpen = true;
      store.emit();
      return;
    }
    if (act === "close-folder-picker-sheet") {
      ui.folderPickerSheetOpen = false;
      store.emit();
      return;
    }
    if (act === "open-create-folder-sheet") {
      ui.createFolderSheetOpen = true;
      ui.inlineFolderName = "";
      ui.inlineFolderEmoji = "";
      store.emit();
      return;
    }
    if (act === "close-create-folder-sheet") {
      ui.createFolderSheetOpen = false;
      store.emit();
      return;
    }
    if (act === "select-inline-emoji") {
      ui.inlineFolderEmoji = d.emoji || "";
      store.emit();
      return;
    }
    if (act === "create-folder-inline") {
      const name = (ui.inlineFolderName || "").trim() || pickLang("โฟลเดอร์ใหม่", "New Folder");
    const created = await apiClient.saveFolder({ name, emoji: ui.inlineFolderEmoji || "" });
    if (!created) return;
    ui.createFolderSheetOpen = false;
    ui.folderPickerSheetOpen = false;
    if (ui.activeSheet?.type === "saveLink") {
      ui.activeSheet.draft.folderId = created.id;
    }
    store.showToast(pickLang(`สร้างโฟลเดอร์ "${name}" แล้ว`, `Created folder "${name}"`));
    return;
    }
    if (act === "open-ai-confirm") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      ui.aiConfirmModalOpen = true;
      ui.aiSummaryStatus = "confirm";
      store.emit();
      return;
    }
    if (act === "close-ai-confirm") {
      store.dismissAiSummaryModal();
      return;
    }
    if (act === "confirm-ai-summarize") {
      const targetId = d.id || ui.activeLinkId;
      const reqId = (ui.aiRequestId || 0) + 1;
      ui.aiRequestId = reqId;
      ui.aiConfirmModalOpen = false;
      ui.aiSummaryStatus = "loading";
      store.emit();
      const res = await apiClient.summarizeLink(targetId, {
        forceRefresh: Boolean(d.forceRefresh),
        saveToNote: false,
      });
      if (!res || res.aborted || ui.aiRequestId !== reqId || ui.activeLinkId !== targetId) return;
      ui.aiSummaryStatus = res.ok ? "success" : "error";
      store.showToast(res.ok ? pickLang("สรุปเนื้อหาด้วย AI สำเร็จ", "AI summary completed") : pickLang(`สรุปไม่สำเร็จ: ${res.error || "ลองใหม่"}`, `Summary failed: ${res.error || "Try again"}`));
      return;
    }
    if (act === "open-edit-title") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemTitle(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      ui.titleEditing = true;
      ui.titleDraft = (item ? formatPostDetailTitleAndDesc(item).displayTitle : "") || item?.title || "";
      store.emit();
      return;
    }
    if (act === "save-title-inline") {
      const targetId = d.id || ui.activeLinkId;
      if (!targetId || _titleSaveInFlightIds.has(targetId)) return;
      const nextTitle = String(ui.titleDraft || "").trim();
      if (!nextTitle) {
        store.showToast(pickLang("กรุณากรอกชื่อลิงก์", "Please enter link title"));
        return;
      }
      _titleSaveInFlightIds.add(targetId);
      try {
        const updated = await apiClient.patchLink(targetId, { title: nextTitle });
        if (!updated) {
          if (!store.state.ui.toast) store.showToast(pickLang("อัปเดตชื่อลิงก์ไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to update title. Please try again."));
          return;
        }
        ui.titleEditing = false;
        store.showToast(pickLang("อัปเดตชื่อลิงก์แล้ว", "Link title updated"));
      } finally {
        _titleSaveInFlightIds.delete(targetId);
      }
      return;
    }
    if (act === "cancel-title-edit") {
      ui.titleEditing = false;
      store.emit();
      return;
    }
    if (act === "toggle-note-edit") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      ui.noteEditing = !ui.noteEditing;
      ui.noteDraft = item?.note || "";
      store.emit();
      return;
    }
    if (act === "save-note-inline") {
      const targetId = d.id || ui.activeLinkId;
      const targetItem = getLinkById(targetId);
      if (!targetItem || !canEditItemContent(targetItem, data.folders, data.user?.id)) {
        ui.noteEditing = false;
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      const updated = await apiClient.patchLink(targetId, { note: ui.noteDraft ?? "" });
      if (!updated) {
        store.showToast(pickLang("บันทึกโน้ตไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to save note. Please try again."));
        return;
      }
      ui.noteEditing = false;
      store.showToast(pickLang("บันทึกโน้ตแล้ว", "Note saved"));
      return;
    }
    if (act === "cancel-note-edit") {
      ui.noteEditing = false;
      store.emit();
      return;
    }
    if (act === "toggle-tag-popover") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      ui.tagPopoverOpen = !ui.tagPopoverOpen;
      ui.tagDraft = "";
      store.emit();
      return;
    }
    if (act === "add-tag-inline") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      const raw = (d.tag || ui.tagDraft || "").trim();
      if (item && raw) {
        const formatted = raw.startsWith("#") ? raw : `#${raw}`;
        const nextTags = item.tags.includes(formatted) ? item.tags : [...item.tags, formatted];
        const updated = await apiClient.patchLink(item.id, { tags: nextTags });
        if (!updated) {
          store.showToast(pickLang("เพิ่มแท็กไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to add tag. Please try again."));
          return;
        }
        ui.tagDraft = "";
        ui.tagPopoverOpen = false;
        store.showToast(pickLang(`เพิ่มแท็ก ${formatted} แล้ว`, `Added tag ${formatted}`));
      }
      return;
    }
    if (act === "remove-tag-inline") {
      const item = getLinkById(d.id || ui.activeLinkId);
      if (!item || !canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      if (item && d.tag) {
        await apiClient.patchLink(item.id, { tags: item.tags.filter((t) => t !== d.tag) });
      }
      return;
    }
    if (act === "carousel-prev" || act === "carousel-next" || act === "carousel-dot") {
      const item = getLinkById(d.id || ui.activeLinkId);
      const list = item ? getPreviewMediaImages(item) : [];
      const total = Math.max(1, list.length);
      if (act === "carousel-dot") ui.carouselIndex = Number(d.index || 0) % total;
      else if (act === "carousel-prev") ui.carouselIndex = ((Number(ui.carouselIndex || 0) - 1) % total + total) % total;
      else ui.carouselIndex = (Number(ui.carouselIndex || 0) + 1) % total;
      store.emit();
      return;
    }
    if (act === "open-image-lightbox") {
      ui.imageLightboxOpen = true;
      store.emit();
      return;
    }
    if (act === "close-image-lightbox") {
      if (target.classList.contains("figma-lightbox-img") || target.closest(".figma-lightbox-arrow") || target.closest(".figma-lightbox-more-link")) {
        return;
      }
      ui.imageLightboxOpen = false;
      store.emit();
      return;
    }
    if (act === "play-embed-video") {
      if (ui.playingVideoLoading) return;
      const box = target.closest(".figma-rich-preview-box");
      const img = box ? box.querySelector(".figma-preview-img") : null;
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        ui.playingVideoIsVertical = img.naturalHeight > img.naturalWidth;
        ui.playingVideoAspect = `${img.naturalWidth} / ${img.naturalHeight}`;
      }
      const item = getLinkById(ui.activeLinkId);
      const isIg =
        String(item?.platform || "").toLowerCase() === "instagram" ||
        /instagram\.com/i.test(String(item?.url || ""));
      if (isIg && store.state.api.mode === "live" && item?.id && !_failedDirectVideoIds.has(item.id)) {
        const targetLinkId = item.id;
        ui.playingVideoLoading = true;
        ui.playingVideoDirectUrl = "";
        store.emit();
        try {
          const res = await apiClient.resolveItemVideo(targetLinkId);
          if (store.state.ui.activeLinkId !== targetLinkId) return;
          store.state.ui.playingVideoLoading = false;
          store.state.ui.playingVideoDirectUrl =
            res?.ok && res?.data?.video_url ? String(res.data.video_url) : "";
          store.state.ui.videoPlaying = true;
          store.emit();
        } catch {
          if (store.state.ui.activeLinkId !== targetLinkId) return;
          store.state.ui.playingVideoLoading = false;
          store.state.ui.playingVideoDirectUrl = "";
          store.state.ui.videoPlaying = true;
          store.emit();
        }
        return;
      }
      ui.playingVideoLoading = false;
      ui.playingVideoDirectUrl = "";
      ui.videoPlaying = true;
      store.emit();
      return;
    }
    if (act === "stop-embed-video") {
      ui.videoPlaying = false;
      ui.playingVideoLoading = false;
      ui.playingVideoDirectUrl = "";
      ui.playingVideoIsVertical = false;
      ui.playingVideoAspect = "";
      store.emit();
      return;
    }
    if (act === "set-reminder-schedule-type" && ui.activeSheet?.type === "reminder") {
      const nextType = d.scheduleType === "every_n_days" ? "every_n_days" : "once";
      ui.reminderScheduleType = nextType;
      ui.activeSheet.scheduleType = nextType;
      if (nextType === "every_n_days" && !ui.activeSheet.repeatEveryDays) {
        ui.activeSheet.repeatEveryDays = ui.reminderRepeatDays || 3;
      }
      store.emit();
      return;
    }
    if (act === "step-reminder-repeat-days" && ui.activeSheet?.type === "reminder") {
      const nextDays = Math.max(1, Math.min(365, (Number(ui.activeSheet.repeatEveryDays || 3)) + Number(d.delta || 1)));
      ui.reminderRepeatDays = nextDays;
      ui.activeSheet.repeatEveryDays = nextDays;
      store.emit();
      return;
    }
    if (act === "set-share-permission" && ui.activeSheet?.type === "invite") {
      const nextRole = d.role === "editor" ? "editor" : "viewer";
      ui.sharePermission = nextRole;
      store.emit();
      return;
    }
    if (act === "generate-share-link" && ui.activeSheet?.type === "invite") {
      const folderId = ui.activeSheet.folderId;
      if (!isFolderOwnerRole(getFolderById(folderId), ui.folderMembers?.[folderId])) return;
      const startAuth = captureAuthSnapshot();
      ui.shareSheetState = "loading";
      store.emit();
      const role = ui.sharePermission === "editor" ? "editor" : "viewer";
      const res = await apiClient.createFolderInvite(folderId, {
        role,
        expiry: ui.inviteExpiry || "7d",
        maxUses: ui.inviteMaxUses,
      });
      if (!isSameAuthSnapshot(startAuth)) return;
      if (res.ok) {
        const m = await apiClient.listFolderMembers(folderId).catch(() => null);
        if (!isSameAuthSnapshot(startAuth)) return;
        if (m?.ok && m.data) {
          ui.folderMembers = ui.folderMembers || {};
          ui.folderMembers[folderId] = m.data;
        }
        store.showToast(pickLang("สร้างลิงก์คำเชิญใหม่แล้ว", "New invite link created"));
      }
      if (ui.activeSheet?.type === "invite" && ui.activeSheet?.folderId === folderId) {
        ui.shareSheetState = res.ok ? "idle" : "error";
        store.emit();
      }
      return;
    }
  }

  // 1. Viewport & Inspector controls
  if (d.viewportSwitch) {
    if (!isQaModeEnabled()) return;
    ui.qaViewportLocked = true;
    store.setViewport(d.viewportSwitch, d.goScreen ? { screen: d.goScreen } : {});
    return;
  }
  if (d.toggleInspector) {
    if (!isQaModeEnabled()) return;
    ui.inspectorVisible = !ui.inspectorVisible;
    store.emit();
    return;
  }
  if (d.insTab) {
    ui.inspectorTab = d.insTab;
    store.emit();
    return;
  }
  if (d.quickJump) {
    if (d.quickJump === "saveSheet") {
      openSaveSheet();
      return;
    }
    if (d.quickJump === "reminderSheet") {
      if (navigateToLinkDetail(ui.activeLinkId)) {
        openReminderSheet(ui.activeLinkId);
      }
      return;
    }
    if (d.quickJump === "inviteSheet") {
      if (store.navigate("folderDetail", { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" })) {
        const targetFolderId = ui.activeFolderId;
        if (!isFolderOwnerRole(getFolderById(targetFolderId), ui.folderMembers?.[targetFolderId])) return;
        ui.shareSheetState = "idle";
        store.openSheet({ type: "invite", folderId: targetFolderId });
      }
      return;
    }
    if (d.quickJump === "linkDetail") {
      navigateToLinkDetail(ui.activeLinkId, {
        viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
      });
      return;
    }
    store.navigate(d.quickJump, {
      viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
      allowGuestSwitch: ["login", "emailLogin", "checkEmail", "inviteLanding"].includes(d.quickJump),
    });
    return;
  }

  // 2. Navigation
  if (d.nav) {
    if (d.nav === "linkDetail") {
      navigateToLinkDetail(ui.activeLinkId, { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
      return;
    }
    store.navigate(d.nav, { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    return;
  }
  if (d.pcSection) {
    if (d.pcSection === "linkDetail") {
      if (navigateToLinkDetail(ui.activeLinkId, { viewportMode: "web" })) {
        ui.pcSection = "linkDetail";
        ui.notificationScreenOpen = false;
        store.emit();
      }
      return;
    }
    const allowed = store.navigate(d.pcSection === "favorite" ? "home" : d.pcSection === "notifications" ? "home" : d.pcSection, {
      viewportMode: "web",
      allowGuestSwitch: ["login", "emailLogin", "checkEmail", "inviteLanding"].includes(d.pcSection),
    });
    if (allowed) {
      ui.pcSection = d.pcSection;
      ui.notificationScreenOpen = d.pcSection === "notifications";
      store.emit();
      if (d.pcSection === "mcp") {
        loadMcpPageData();
      }
    }
    return;
  }
  if (d.goScreen) {
    if (d.authCtx) ui.authContext = d.authCtx;
    else ui.authContext = "app";
    if (d.goScreen === "linkDetail") {
      navigateToLinkDetail(ui.activeLinkId, { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
      return;
    }
    const navOk = store.navigate(d.goScreen, {
      viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
      allowGuestSwitch: ui.authContext === "invite" || ["login", "emailLogin", "checkEmail"].includes(d.goScreen),
    });
    if (navOk && d.goScreen === "mcp") {
      loadMcpPageData();
    }
    return;
  }
  if (d.openEditFolder) {
    const folder = getFolderById(d.openEditFolder);
    if (isFolderOwnerRole(folder, ui.folderMembers?.[d.openEditFolder])) {
      ui.folderCoverError = "";
      store.openSheet({
        type: "editFolder",
        folderId: folder.id,
        nameDraft: folder.name,
        coverDraft: folder.cover || null,
        resetCover: false,
      });
    }
    return;
  }
  if (d.openFolder) {
    const fid = d.openFolder;
    const startAuth = captureAuthSnapshot();
    store.navigate("folderDetail", { activeFolderId: fid, viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    if (fid === WATCH_LATER_FOLDER_ID) return;
    apiClient.listFolderMembers(fid).then((membersRes) => {
      if (!isSameAuthSnapshot(startAuth)) return;
      if (membersRes.ok && membersRes.data) {
        ui.folderMembers = ui.folderMembers || {};
        ui.folderMembers[fid] = membersRes.data;
        if (ui.activeFolderId === fid) store.emit();
      }
    }).catch(() => {});
    return;
  }
  if (d.openLink) {
    const { detailNavIds, detailContextLabel } = buildDetailNavContext(d.openLink);
    navigateToLinkDetail(d.openLink, {
      detailNavIds,
      detailContextLabel,
      descExpanded: false,
      prevPcSection: ui.pcSection && ui.pcSection !== "linkDetail" ? ui.pcSection : ui.prevPcSection || "home",
    });
    maybeAutoEnrichItem(d.openLink);
    return;
  }
  if (d.linkNav) {
    const navIds = resolveDetailNavIds(store.state);
    if (navIds.length > 1) {
      const curIdx = Math.max(0, navIds.indexOf(ui.activeLinkId));
      const nextIdx = (curIdx + Number(d.linkNav) + navIds.length) % navIds.length;
      const nextId = navIds[nextIdx];
      navigateToLinkDetail(nextId, { descExpanded: false });
      maybeAutoEnrichItem(nextId);
    }
    return;
  }
  if (d.openPreview) {
    store.navigate("savedPreview", {
      previewIndex: 0,
      viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
    });
    return;
  }

  // 3. Auth flows
  if (d.toggleAuthMode) {
    ui.authMode = ui.authMode === "login" ? "signup" : "login";
    ui.authError = null;
    store.emit();
    return;
  }
  if (d.oauthGoogle) {
    if (ui.pendingInviteToken) savePendingInvite(ui.pendingInviteToken, ui.pendingInviteRole || "viewer");
    if (_pendingShareDraft) savePendingShareDraft(_pendingShareDraft);
    const res = await apiClient.signInGoogle();
    if (!res.ok) {
      store.showToast(res.error || pickLang("ไม่รองรับ Google OAuth ในการตั้งค่านี้", "Google OAuth is not supported in this configuration"));
      return;
    }
    if (res.data?.url && !res.isMock) {
      store.showToast(pickLang("กำลังเปลี่ยนเส้นทางไปยัง Google OAuth...", "Redirecting to Google OAuth..."));
      window.location.assign(res.data.url);
      return;
    }
    completePostAuthNavigation(d.oauthGoogle === "invite" ? "inviteLanding" : "home");
    store.showToast(pickLang("เข้าสู่ระบบด้วย Google สำเร็จ", "Signed in with Google"));
    return;
  }
  if (d.submitEmailLogin) {
    const email = (ui.authEmail || (api.useDevBypass ? data.user.email || "may@example.com" : "")).trim();
    if (!email) {
      ui.authError = pickLang("กรุณากรอกอีเมลก่อนดำเนินการต่อ", "Please enter your email first");
      store.emit();
      store.showToast(ui.authError);
      return;
    }
    ui.authEmail = email;
    ui.authVerifyFailed = false;
    const authMode = getAuthMode(store.state);
    if (authMode === "supabase") {
      const res = await apiClient.signInEmail(email);
      if (!res.ok) {
        ui.authError = res.error || pickLang("ส่ง Magic Link ไม่สำเร็จ", "Failed to send Magic Link");
        store.emit();
        store.showToast(ui.authError);
        return;
      }
      store.showToast(pickLang("ส่ง Magic Link จริงไปทางอีเมลแล้ว", "Magic Link sent to your email"));
    }
    store.navigate("checkEmail", { allowGuestSwitch: true });
    return;
  }
  if (d.submitSignup) {
    const email = (ui.authEmail || "").trim();
    const password = ui.authPassword || "";
    const confirmPw = ui.authPasswordConfirm ?? "";
    const displayName = (ui.authDisplayName || "").trim();
    if (!email || !password || password.length < 8) {
      ui.authError = pickLang("กรุณากรอกอีเมลและรหัสผ่านอย่างน้อย 8 ตัวอักษร", "Please enter email and password (at least 8 characters)");
      store.emit();
      store.showToast(ui.authError);
      return;
    }
    if (ui.authMode === "signup" && confirmPw !== password) {
      ui.authError = pickLang("รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน", "Passwords do not match");
      store.emit();
      store.showToast(ui.authError);
      return;
    }
    const res = await apiClient.registerUser(email, password, displayName);
    if (res?.stale) return;
    if (!res.ok) {
      store.showToast(res.error || pickLang("สมัครสมาชิกไม่สำเร็จ", "Sign-up failed"));
      return;
    }
    if (res.data?.needs_email_confirmation) {
      store.navigate("checkEmail", { allowGuestSwitch: true });
      store.showToast(pickLang("สมัครสำเร็จ! กรุณายืนยันอีเมลในกล่องข้อความ", "Signed up! Please verify your email in your inbox."));
      return;
    }
    completePostAuthNavigation("home");
    store.showToast(pickLang("สมัครใช้งานและเข้าสู่ระบบสำเร็จ", "Signed up and signed in"));
    return;
  }
  if (d.submitPasswordLogin) {
    const email = (ui.authEmail || (api.useDevBypass ? data.user.email || "may@example.com" : "")).trim();
    const password = ui.authPassword || (api.useDevBypass ? "password123" : "");
    if (!email || !password) {
      ui.authError = pickLang("กรุณากรอกอีเมลและรหัสผ่านก่อนเข้าสู่ระบบ", "Please enter both email and password");
      store.emit();
      store.showToast(ui.authError);
      return;
    }
    const res = await apiClient.signInPassword(email, password);
    if (res?.stale) return;
    if (res.ok && hasValidSession(store.state)) {
      completePostAuthNavigation("home");
      store.showToast(pickLang("เข้าสู่ระบบด้วยรหัสผ่านสำเร็จ", "Signed in with password"));
    } else {
      store.showToast(res.error || pickLang("อีเมลหรือรหัสผ่านไม่ถูกต้อง", "Incorrect email or password"));
    }
    return;
  }
  if (d.checkSupabaseSession) {
    const res = await apiClient.checkSupabaseSession();
    if (res.ok && hasValidSession(store.state)) {
      ui.authVerifyFailed = false;
      completePostAuthNavigation("home");
      store.showToast(pickLang("ยืนยันเซสชัน Supabase สำเร็จ", "Supabase session verified"));
    } else {
      ui.authVerifyFailed = true;
      store.emit();
      store.showToast(res.error || pickLang("ยังไม่มีเซสชันที่ยืนยันแล้ว", "No verified session yet"));
    }
    return;
  }
  if (d.simulateMagicLink) {
    const res = await apiClient.signInEmail(ui.authEmail);
    if (res.ok && hasValidSession(store.state)) {
      ui.authVerifyFailed = false;
      completePostAuthNavigation(d.simulateMagicLink === "invite" ? "inviteLanding" : "home");
      store.showToast(pickLang("ยืนยัน Magic Link สำเร็จ", "Magic Link verified"));
    } else {
      ui.authVerifyFailed = true;
      store.emit();
      store.showToast(res.error || pickLang("ยืนยันไม่สำเร็จ", "Verification failed"));
    }
    return;
  }
  if (d.openInviteInApp) {
    openInviteInNativeApp(d.openInviteInApp, { autoAttempt: false });
    return;
  }
  if (d.acceptInvite) {
    const tokenOrFolder = ui.pendingInviteToken || d.acceptInvite;
    if (!hasValidSession(store.state) && store.state.api.mode === "live") {
      savePendingInvite(tokenOrFolder, ui.pendingInviteRole || "viewer");
      ui.postAuthRedirect = {
        screen: "inviteLanding",
        viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
      };
      ui.authContext = "invite";
      store.navigate("login", {
        allowGuestSwitch: true,
        viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
      });
      store.showToast(pickLang("กรุณาเข้าสู่ระบบก่อนเพื่อเข้าร่วมโฟลเดอร์", "Please sign in first to join this folder"));
      return;
    }
    const startAuthGen = store.state.api.authGeneration || 0;
    const startUid = String(store.state.data.user?.id || "");
    const joined = await apiClient.acceptInvite(tokenOrFolder);
    if (
      (store.state.api.authGeneration || 0) !== startAuthGen ||
      String(store.state.data.user?.id || "") !== startUid
    ) {
      return;
    }
    if (!joined) {
      store.showToast(pickLang("ไม่สามารถเข้าร่วมโฟลเดอร์ได้ กรุณาตรวจสอบสิทธิ์หรือลิงก์คำเชิญ", "Unable to join folder. Please check your permissions or invite link."));
      return;
    }
    ui.pendingInviteToken = null;
    ui.invitePreview = null;
    ui.invitePreviewLoading = false;
    ui.invitePreviewError = "";
    ui.authContext = "app";
    savePendingInvite(null);
    cleanInvitePathFromHistory();
    store.navigate("folderDetail", {
      activeFolderId: joined.id || d.acceptInvite,
      viewportMode: ui.viewportMode === "web" ? "web" : "mobile",
    });
    store.showToast(pickLang(`เข้าร่วมโฟลเดอร์ "${joined.name || ""}" สำเร็จ`, `Joined folder "${joined.name || ""}"`));
    return;
  }

  // 4. Home & Filters
  if (d.toggleNotifs) {
    ui.showNotifications = !ui.showNotifications;
    store.emit();
    return;
  }
  if (d.markNotifsRead) {
    store.markAllNotificationsRead();
    ui.showNotifications = false;
    store.emit();
    return;
  }
  if (d.filterChip) {
    if (d.filterScope === "dark") ui.folderDetailFilter = d.filterChip;
    else ui.homeFilter = d.filterChip;
    store.emit();
    return;
  }
  if (d.setPlatformFilter) {
    if (d.filterScope === "folder") ui.folderPlatformFilter = d.setPlatformFilter;
    else ui.homePlatformFilter = d.setPlatformFilter;
    store.emit();
    return;
  }
  if (d.setContentTypeFilter) {
    if (d.filterScope === "folder") ui.folderContentTypeFilter = d.setContentTypeFilter;
    else ui.homeContentTypeFilter = d.setContentTypeFilter;
    store.emit();
    return;
  }
  if (d.togglePin) {
    const item = getLinkById(d.togglePin);
    if (item && !_pinInFlightIds.has(item.id)) {
      if (!canPinItemInFolder(item, data.folders)) {
        store.showToast(pickLang("สามารถปักหมุดได้เฉพาะโพสต์ในโฟลเดอร์ที่มีสิทธิ์แก้ไข", "Only posts in editable folders can be pinned"));
        return;
      }
      _pinInFlightIds.add(item.id);
      try {
        const nextPinned = !Boolean(item.isPinned);
        const updated = await apiClient.patchLink(item.id, { isPinned: nextPinned });
        if (!updated) {
          if (!store.state.ui.toast) store.showToast(pickLang("ปักหมุดโพสต์ไม่สำเร็จ", "Failed to pin post"));
          return;
        }
        store.showToast(updated.isPinned ? pickLang("ปักหมุดโพสต์ในโฟลเดอร์แล้ว", "Pinned post in folder") : pickLang("ถอนหมุดโพสต์แล้ว", "Unpinned post"));
      } finally {
        _pinInFlightIds.delete(item.id);
      }
    }
    return;
  }
  if (d.toggleFav) {
    const item = getLinkById(d.toggleFav);
    if (item) {
      if (!canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      const updated = await apiClient.patchLink(item.id, { favorite: !item.favorite });
      if (!updated) {
        store.showToast(pickLang("อัปเดตรายการชื่นชอบไม่สำเร็จ", "Failed to update favorites"));
        return;
      }
      store.showToast(item.favorite ? pickLang("เพิ่มในรายการชื่นชอบแล้ว", "Added to favorites") : pickLang("นำออกจากรายการชื่นชอบ", "Removed from favorites"));
    }
    return;
  }

  // 4B. Shared Folder Comments & IG-Style Standard Emoji Reactions (F20)
  if (d.toggleEmojiPicker) {
    ui.emojiPickerOpenForItemId = ui.emojiPickerOpenForItemId === d.toggleEmojiPicker ? null : d.toggleEmojiPicker;
    store.emit();
    return;
  }
  if (d.emojiPickerTab) {
    ui.emojiPickerTab = d.emojiPickerTab;
    store.emit();
    return;
  }
  if (d.retryEngagement) {
    await apiClient.fetchItemEngagement(d.retryEngagement);
    return;
  }
  if (d.toggleReaction) {
    await toggleReactionGuarded(d.toggleReaction, d.emoji);
    return;
  }
  if (d.submitCustomEmoji) {
    const targetId = d.submitCustomEmoji;
    const escId = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(String(targetId)) : String(targetId).replace(/"/g, '\\"');
    const inputEl = appEl.querySelector(`[data-custom-emoji-input="${escId}"]`);
    const emoji = extractFirstStandardEmoji(inputEl?.value || "");
    if (!emoji) {
      store.showToast(pickLang("กรุณาเลือกหรือพิมพ์อิโมจิมาตรฐาน 1 ตัว", "Please select or enter 1 standard emoji"));
      return;
    }
    await toggleReactionGuarded(targetId, emoji);
    return;
  }
  if (d.submitComment) {
    const targetId = d.submitComment;
    const escId = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(String(targetId)) : String(targetId).replace(/"/g, '\\"');
    const inputEl = appEl.querySelector(`[data-comment-input="${escId}"]`);
    const draft = (inputEl ? inputEl.value : ui.commentDraftByItemId?.[targetId]) || "";
    await submitCommentGuarded(targetId, draft);
    return;
  }
  if (d.editComment) {
    const targetId = d.itemId || ui.activeLinkId;
    const comments = ui.itemEngagementById?.[targetId]?.comments || [];
    const found = comments.find((c) => c.id === d.editComment);
    ui.editingCommentId = d.editComment;
    ui.editingCommentDraft = found?.body || "";
    store.emit();
    return;
  }
  if (d.cancelCommentEdit) {
    ui.editingCommentId = null;
    ui.editingCommentDraft = "";
    store.emit();
    return;
  }
  if (d.saveCommentEdit) {
    const targetId = d.itemId || ui.activeLinkId;
    const commentId = d.saveCommentEdit;
    if (!targetId || !commentId || _commentSaveEditInFlightIds.has(commentId)) return;
    const escCid = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(String(commentId)) : String(commentId).replace(/"/g, '\\"');
    const inputEl = appEl.querySelector(`[data-edit-comment-input="${escCid}"]`);
    const nextBody = (inputEl ? inputEl.value : ui.editingCommentDraft) || "";
    if (!nextBody.trim()) {
      store.showToast(pickLang("ข้อความคอมเมนต์ห้ามว่าง", "Comment cannot be empty"));
      return;
    }
    _commentSaveEditInFlightIds.add(commentId);
    try {
      await apiClient.updateItemComment(targetId, commentId, nextBody);
    } finally {
      _commentSaveEditInFlightIds.delete(commentId);
    }
    return;
  }
  if (d.deleteComment) {
    const targetId = d.itemId || ui.activeLinkId;
    const commentId = d.deleteComment;
    if (!targetId || !commentId || _commentDeleteInFlightIds.has(commentId)) return;
    if (
      typeof window !== "undefined" &&
      typeof window.confirm === "function" &&
      !window.confirm(pickLang("ลบความคิดเห็นนี้ถาวรหรือไม่?", "Delete this comment permanently?"))
    ) {
      return;
    }
    _commentDeleteInFlightIds.add(commentId);
    try {
      await apiClient.deleteItemComment(targetId, commentId);
    } finally {
      _commentDeleteInFlightIds.delete(commentId);
    }
    return;
  }

  // 5. Post Menu & Delete Dialog
  if (d.openPostMenu) {
    store.openSheet({
      type: "postMenu",
      linkId: d.openPostMenu,
      folderContextId: d.menuFolder || null,
    });
    return;
  }
  if (d.openMoveFolder) {
    store.openSheet({
      type: "movePostFolder",
      linkId: d.openMoveFolder,
    });
    return;
  }
  if (d.movePostFolder) {
    const targetId = ui.activeSheet?.linkId;
    const nextFolderId = d.movePostFolder === "__none__" ? null : d.movePostFolder;
    if (targetId) {
      const updated = await apiClient.patchLink(targetId, { folderId: nextFolderId });
      if (!updated) {
        store.showToast(pickLang("ย้ายโฟลเดอร์ไม่สำเร็จ", "Failed to move folder"));
        return;
      }
      store.closeSheet();
      const targetFolder = nextFolderId ? getFolderById(nextFolderId) : null;
      store.showToast(targetFolder ? pickLang(`ย้ายไป "${targetFolder.name}" แล้ว`, `Moved to "${targetFolder.name}"`) : pickLang("ย้ายไป รวมไว้ดูทีหลัง แล้ว", "Moved to Watch Later"));
    }
    return;
  }
  if (d.closeSheet) {
    if (target.classList.contains("modal-backdrop") && e.target !== target) {
      return;
    }
    ui.simulatedSourceApp = null;
    store.closeSheet();
    return;
  }
  if (d.closeHostApp) {
    ui.simulatedSourceApp = null;
    store.emit();
    return;
  }
  if (d.togglePinLink && ui.activeSheet?.type === "saveLink") {
    ui.activeSheet.draft.pinned = !ui.activeSheet.draft.pinned;
    store.emit();
    return;
  }
  if (d.toggleSaveAdvanced && ui.activeSheet?.type === "saveLink") {
    ui.activeSheet.draft.showAdvanced = !ui.activeSheet.draft.showAdvanced;
    store.emit();
    return;
  }
  if (d.toggleStatusSheet) {
    const item = getLinkById(d.toggleStatusSheet);
    if (item) {
      const updated = await apiClient.patchLink(item.id, { status: item.status === "read" ? "unread" : "read" });
      if (!updated) {
        store.showToast(pickLang("อัปเดตสถานะไม่สำเร็จ", "Failed to update status"));
        return;
      }
      store.closeSheet();
    }
    return;
  }
  if (d.setWorkflowStatus) {
    const itemId = d.itemId || ui.activeSheet?.linkId;
    if (itemId) {
      const updated = await apiClient.patchLink(itemId, { status: d.setWorkflowStatus });
      if (!updated) {
        store.showToast(pickLang("อัปเดตสถานะไม่สำเร็จ", "Failed to update status"));
        return;
      }
      store.closeSheet();
      store.showToast(pickLang("อัปเดตสถานะรายการแล้ว", "Status updated"));
    }
    return;
  }
  if (d.refreshPreviewSheet) {
    store.closeSheet();
    await apiClient.refreshItemPreview(d.refreshPreviewSheet);
    return;
  }
  if (d.triggerAiSheet) {
    store.closeSheet();
    navigateToLinkDetail(d.triggerAiSheet, {
      prevPcSection: ui.pcSection && ui.pcSection !== "linkDetail" ? ui.pcSection : ui.prevPcSection || "home",
    });
    ui.aiConfirmModalOpen = true;
    ui.aiSummaryStatus = "confirm";
    store.emit();
    return;
  }
  if (d.confirmDeletePost) {
    store.openSheet({
      type: "deletePostDialog",
      linkId: d.confirmDeletePost,
      mode: d.deleteMode || "delete",
      folderId: d.folderId || null,
    });
    return;
  }
  if (d.executeDeletePost) {
    if (d.deleteMode === "removeFromFolder") {
      const updated = await apiClient.patchLink(d.executeDeletePost, { folderId: null });
      if (!updated) return;
      store.closeSheet();
      store.showToast(pickLang("นำโพสต์ออกจากโฟลเดอร์แล้ว", "Removed post from folder"));
      return;
    }
    const ok = await apiClient.deleteLink(d.executeDeletePost);
    if (!ok) return;
    store.closeSheet();
    if (ui.screen === "linkDetail" && ui.activeLinkId === d.executeDeletePost) {
      store.navigate("home", { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    }
    store.showToast(pickLang("ลบโพสต์เรียบร้อย", "Post deleted"));
    return;
  }

  // 6. Save Link Sheet & Unfurl
  if (d.openSaveSheet) {
    const rawFolderId = d.openSaveSheet === "1" ? ui.activeFolderId : d.openSaveSheet;
    const folderId = rawFolderId === WATCH_LATER_FOLDER_ID ? null : rawFolderId;
    openSaveSheet({ folderId });
    return;
  }
  if (d.runUnfurl && ui.activeSheet?.type === "saveLink") {
    const reqSeq = ++_savePreviewReqSeq;
    const reqUrl = String(ui.activeSheet.draft.url || "").trim();
    ui.activeSheet.draft.previewLoading = true;
    ui.activeSheet.draft.preview_status = "ok";
    store.emit();
    try {
      const res = await apiClient.previewUrl(reqUrl);
      if (
        reqSeq !== _savePreviewReqSeq ||
        ui.activeSheet?.type !== "saveLink" ||
        String(ui.activeSheet.draft.url || "").trim() !== reqUrl
      ) {
        return;
      }
      ui.activeSheet.draft.previewLoading = false;
      if (res.ok && res.data) {
        ui.activeSheet.draft.title = res.data.title || ui.activeSheet.draft.title;
        ui.activeSheet.draft.description = res.data.description || "";
        ui.activeSheet.draft.platform = res.data.platform || ui.activeSheet.draft.platform;
        ui.activeSheet.draft.domain = res.data.domain || ui.activeSheet.draft.domain;
        ui.activeSheet.draft.media_items = Array.isArray(res.data.media_items) ? res.data.media_items : [];
        ui.activeSheet.draft.coverUrl = res.data.image_url || res.data.media_items?.[0] || ui.activeSheet.draft.coverUrl;
        ui.activeSheet.draft.embed_url = res.data.embed_url || null;
        ui.activeSheet.draft.embed_type = res.data.embed_type || "none";
        ui.activeSheet.draft.preview_status = res.data.preview_status || "ok";
        ui.activeSheet.draft.existingCount = Number(res.data.existing_count || 0);
        ui.activeSheet.draft.existingItems = Array.isArray(res.data.existing_items) ? res.data.existing_items : [];
        if (res.data.suggested_tags?.length) ui.activeSheet.draft.tags = [...res.data.suggested_tags];
        store.emit();
        store.showToast(pickLang("ดึงข้อมูลตัวอย่างลิงก์แล้ว", "Link preview fetched"));
      } else {
        store.emit();
        store.showToast(res.error || pickLang("ไม่สามารถดึงข้อมูลจาก /api/preview ได้", "Unable to fetch preview from /api/preview"));
      }
    } catch {
      if (
        reqSeq === _savePreviewReqSeq &&
        ui.activeSheet?.type === "saveLink" &&
        String(ui.activeSheet.draft.url || "").trim() === reqUrl
      ) {
        ui.activeSheet.draft.previewLoading = false;
        store.emit();
      }
    }
    return;
  }
  if (d.selectSaveFolder && ui.activeSheet?.type === "saveLink") {
    ui.activeSheet.draft.folderId = d.selectSaveFolder === "__none__" ? null : d.selectSaveFolder;
    ui.folderPickerSheetOpen = false;
    store.emit();
    return;
  }
  if (d.toggleSaveTag && ui.activeSheet?.type === "saveLink") {
    const tags = ui.activeSheet.draft.tags;
    const i = tags.indexOf(d.toggleSaveTag);
    if (i >= 0) tags.splice(i, 1);
    else tags.push(d.toggleSaveTag);
    store.emit();
    return;
  }
  if (d.toggleDraftReminder && ui.activeSheet?.type === "saveLink") {
    const todayIso = getBangkokTodayIso();
    ui.activeSheet.draft.reminder = ui.activeSheet.draft.reminder ? "" : `${todayIso} 18:00`;
    ui.activeSheet.draft.reminderDate = ui.activeSheet.draft.reminder ? todayIso : null;
    store.emit();
    return;
  }
  if (d.submitSaveLink && ui.activeSheet?.type === "saveLink") {
    const draft = ui.activeSheet.draft;
    const created = await apiClient.createLink(draft);
    if (!created) return;
    ui.activeLinkId = created.id;
    ui.simulatedSourceApp = null;
    ui.addLinkExpanded = false;
    store.closeSheet();
    store.navigate("home", { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    const totalCopies = Number(created.total_copies || (Number(created.duplicate_count || 1) + 1));
    store.showToast(
      created.is_duplicate || created.deduplicated
        ? pickLang(`บันทึกซ้ำเป็นรายการใหม่แล้ว (รวม ${totalCopies} รายการ)`, `Saved as a separate copy (${totalCopies} total)`)
        : pickLang(`บันทึกลิงก์เข้าคอลเลกชันสำเร็จ! (${created.platform})`, `Saved link! (${created.platform})`)
    );
    return;
  }

  // 7. Link Detail, Tags, AI, Reminder, Saved Preview
  if (d.toggleVideoPlay) {
    ui.videoPlaying = !ui.videoPlaying;
    store.emit();
    return;
  }
  if (d.toggleSeen && target.tagName !== "INPUT") {
    const item = getLinkById(d.toggleSeen);
    if (item) {
      if (!canEditItemContent(item, data.folders, data.user?.id)) {
        store.showToast(pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"));
        return;
      }
      await apiClient.patchLink(item.id, { status: item.status === "read" ? "unread" : "read" });
    }
    return;
  }
  if (d.runAiSummarize) {
    const res = await apiClient.summarizeLink(d.runAiSummarize);
    if (!res || res.aborted) return;
    if (res.ok) store.showToast(pickLang("สรุปเนื้อหาด้วย AI สำเร็จ", "AI summary completed"));
    else store.showToast(`AI Error: ${res.error || pickLang("ไม่สำเร็จ", "Failed")}`);
    return;
  }
  if (d.openReminder) {
    openReminderSheet(d.openReminder);
    return;
  }
  if (d.selectCalDay && ui.activeSheet?.type === "reminder") {
    ui.activeSheet.day = Number(d.selectCalDay);
    store.emit();
    return;
  }
  if (d.calMonth && ui.activeSheet?.type === "reminder") {
    const curYm = ui.activeSheet.yearMonth || getBangkokTodayIso().slice(0, 7);
    const nextYm = stepYearMonth(curYm, Number(d.calMonth || 1));
    const { ym, day } = clampReminderMonthAndDay(nextYm, ui.activeSheet.day || 1);
    ui.activeSheet.yearMonth = ym;
    ui.activeSheet.monthLabel = formatThaiMonthYear(ym);
    ui.activeSheet.day = day;
    store.emit();
    return;
  }
  if (d.clearReminder) {
    const res = await apiClient.deleteReminder(d.clearReminder);
    if (!res || res.aborted) return;
    if (!res.ok && store.state.api.mode === "live") {
      store.showToast(res.error || pickLang("ลบการตั้งเตือนไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to delete reminder. Please try again."));
      return;
    }
    store.closeSheet();
    store.showToast(pickLang("ลบการตั้งเตือนแล้ว", "Reminder deleted"));
    return;
  }
  if (d.saveReminder && ui.activeSheet?.type === "reminder") {
    const scheduleType = ui.activeSheet.scheduleType || ui.reminderScheduleType || "once";
    const repeatEveryDays = scheduleType === "every_n_days" ? Number(ui.activeSheet.repeatEveryDays || ui.reminderRepeatDays || 3) : null;
    const ym = ui.activeSheet.yearMonth || new Date().toISOString().slice(0, 7);
    const dateStr = `${ym}-${String(ui.activeSheet.day || 15).padStart(2, "0")}`;
    const res = await apiClient.saveReminder(d.saveReminder, {
      scheduleType,
      reminderDate: dateStr,
      reminderTime: ui.activeSheet.time || "18:00",
      repeatEveryDays,
    });
    if (!res || res.aborted) return;
    if (!res.ok && store.state.api.mode === "live") {
      store.showToast(res.error || pickLang("ตั้งเตือนไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to set reminder. Please try again."));
      return;
    }
    const label =
      scheduleType === "every_n_days"
        ? pickLang(`ทุก ${repeatEveryDays} วัน ${ui.activeSheet.time}`, `every ${repeatEveryDays} days at ${ui.activeSheet.time}`)
        : pickLang(`วันที่ ${ui.activeSheet.day} · ${ui.activeSheet.time}`, `day ${ui.activeSheet.day} at ${ui.activeSheet.time}`);
    store.closeSheet();
    store.showToast(pickLang(`ตั้งเตือน ${label} เรียบร้อย`, `Reminder set for ${label}`));
    return;
  }
  if (d.previewMarkRead) {
    const updated = await apiClient.patchLink(d.previewMarkRead, { status: "read" });
    if (!updated) {
      store.showToast(pickLang("อัปเดตสถานะไม่สำเร็จ", "Failed to update status"));
      return;
    }
    store.showToast(pickLang("ทำเครื่องหมายว่าดูแล้ว", "Marked as viewed"));
    return;
  }
  if (d.previewStep) {
    const unread = (data.links || []).filter((l) => l.status === "unread");
    const pool = unread.length ? unread : (data.links || []);
    ui.previewIndex = Math.max(0, Math.min(Math.max(0, pool.length - 1), (ui.previewIndex || 0) + Number(d.previewStep)));
    store.emit();
    return;
  }

  // 8. Folders Edit, Cover Picker, Invite
  if (d.openCreateFolder) {
    ui.folderCoverError = "";
    store.openSheet({
      type: "createFolder",
      nameDraft: "",
      coverDraft: null,
      resetCover: false,
    });
    return;
  }
  if (d.suggestFolderName && ui.activeSheet) {
    const pick = FOLDER_NAME_SUGGESTIONS[Math.floor(Math.random() * FOLDER_NAME_SUGGESTIONS.length)];
    ui.activeSheet.nameDraft = pick;
    store.emit();
    return;
  }
  if (d.openPickCover && ui.activeSheet) {
    if (ui.folderCoverUploading) {
      store.showToast(pickLang("กำลังอัปโหลดรูปปก กรุณารอสักครู่", "Uploading cover image, please wait"));
      return;
    }
    store.openSheet({
      type: "pickCover",
      folderId: ui.activeSheet.folderId || null,
      returnSheet: { ...ui.activeSheet },
    });
    return;
  }
  if (d.selectCover && ui.activeSheet?.type === "pickCover") {
    ui.activeSheet.returnSheet.coverDraft = d.selectCover;
    ui.activeSheet.returnSheet.resetCover = false;
    store.openSheet(ui.activeSheet.returnSheet);
    return;
  }
  if (d.backToFolderEdit && ui.activeSheet?.type === "pickCover") {
    store.openSheet(ui.activeSheet.returnSheet);
    return;
  }
  if (d.saveFolderSheet && ui.activeSheet) {
    if (ui.folderCoverUploading) {
      store.showToast(pickLang("กำลังอัปโหลดรูปปก กรุณารอสักครู่", "Uploading cover image, please wait"));
      return;
    }
    const cleanName = (ui.activeSheet.nameDraft || "").trim() || pickLang("โฟลเดอร์ใหม่", "New Folder");
    const saved = await apiClient.saveFolder({
      folderId: ui.activeSheet.folderId || null,
      name: cleanName,
      cover: ui.activeSheet.coverDraft,
      resetCover: Boolean(ui.activeSheet.resetCover),
    });
    if (!saved) return;
    ui.activeFolderId = saved.id;
    store.closeSheet();
    store.showToast(pickLang("บันทึกโฟลเดอร์เรียบร้อย", "Folder saved"));
    return;
  }
  if (d.confirmDeleteFolder) {
    const folder = getFolderById(d.confirmDeleteFolder);
    if (!isFolderOwnerRole(folder, ui.folderMembers?.[d.confirmDeleteFolder])) return;
    store.openSheet({
      type: "deleteFolderDialog",
      folderId: d.confirmDeleteFolder,
    });
    return;
  }
  if (d.executeDeleteFolder) {
    const folder = getFolderById(d.executeDeleteFolder);
    if (!isFolderOwnerRole(folder, ui.folderMembers?.[d.executeDeleteFolder])) return;
    const startAuth = captureAuthSnapshot();
    const res = await apiClient.deleteFolder(d.executeDeleteFolder);
    if (!isSameAuthSnapshot(startAuth)) return;
    if (!res?.ok && store.state.api.mode === "live") return;
    store.closeSheet();
    store.navigate("folders", { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    store.showToast(pickLang("ลบโฟลเดอร์เรียบร้อย", "Folder deleted"));
    return;
  }
  if (d.openInviteSheet) {
    const folderId = d.openInviteSheet;
    const folder = getFolderById(folderId);
    if (!isFolderOwnerRole(folder, ui.folderMembers?.[folderId])) return;
    const startAuth = captureAuthSnapshot();
    ui.shareSheetState = "loading";
    store.openSheet({ type: "invite", folderId });
    const membersRes = await apiClient.listFolderMembers(folderId).catch(() => ({ ok: false }));
    if (!isSameAuthSnapshot(startAuth)) return;
    if (membersRes?.ok && membersRes.data) {
      ui.folderMembers = ui.folderMembers || {};
      ui.folderMembers[folderId] = membersRes.data;
    }
    const activeInvites = membersRes?.ok && Array.isArray(membersRes.data?.active_invites) ? membersRes.data.active_invites : [];
    let inviteOk = true;
    if (folder && !folder.inviteUrl && activeInvites.length > 0 && activeInvites[0].invite_url) {
      folder.inviteUrl = activeInvites[0].invite_url;
      folder.inviteSlug = activeInvites[0].token || folder.inviteSlug;
    } else if (activeInvites.length === 0) {
      const role = ui.sharePermission === "editor" ? "editor" : "viewer";
      const created = await apiClient.createFolderInvite(folderId, {
        role,
        expiry: ui.inviteExpiry || "7d",
        maxUses: ui.inviteMaxUses,
      }).catch(() => ({ ok: false }));
      if (!isSameAuthSnapshot(startAuth)) return;
      inviteOk = Boolean(created?.ok);
      if (inviteOk) {
        const refreshed = await apiClient.listFolderMembers(folderId).catch(() => null);
        if (!isSameAuthSnapshot(startAuth)) return;
        if (refreshed?.ok && refreshed.data) {
          ui.folderMembers = ui.folderMembers || {};
          ui.folderMembers[folderId] = refreshed.data;
        }
      }
    }
    if (ui.activeSheet?.type === "invite" && ui.activeSheet?.folderId === folderId) {
      ui.shareSheetState = inviteOk ? "idle" : "error";
      store.emit();
    }
    return;
  }
  if (d.changeMemberRole && ui.activeSheet?.folderId) {
    const folderId = ui.activeSheet.folderId;
    if (!isFolderOwnerRole(getFolderById(folderId), ui.folderMembers?.[folderId])) return;
    const startAuth = captureAuthSnapshot();
    const res = await apiClient.updateFolderMemberRole(folderId, d.changeMemberRole, d.role || "editor");
    if (!isSameAuthSnapshot(startAuth)) return;
    if (res.ok) {
      const m = await apiClient.listFolderMembers(folderId).catch(() => null);
      if (!isSameAuthSnapshot(startAuth)) return;
      if (m?.ok && m.data) {
        ui.folderMembers = ui.folderMembers || {};
        ui.folderMembers[folderId] = m.data;
      }
      store.showToast(pickLang("อัปเดตสิทธิ์สมาชิกแล้ว", "Member role updated"));
    } else {
      store.showToast(res.error || pickLang("อัปเดตสิทธิ์ไม่สำเร็จ", "Failed to update role"));
    }
    store.emit();
    return;
  }
  if (d.removeMember && ui.activeSheet?.folderId) {
    const folderId = ui.activeSheet.folderId;
    if (!isFolderOwnerRole(getFolderById(folderId), ui.folderMembers?.[folderId])) return;
    const startAuth = captureAuthSnapshot();
    const res = await apiClient.removeFolderMember(folderId, d.removeMember);
    if (!isSameAuthSnapshot(startAuth)) return;
    if (res.ok) {
      const m = await apiClient.listFolderMembers(folderId).catch(() => null);
      if (!isSameAuthSnapshot(startAuth)) return;
      if (m?.ok && m.data) {
        ui.folderMembers = ui.folderMembers || {};
        ui.folderMembers[folderId] = m.data;
      }
      store.showToast(pickLang("นำสมาชิกออกจากโฟลเดอร์แล้ว", "Member removed from folder"));
    } else {
      store.showToast(res.error || pickLang("ลบสมาชิกไม่สำเร็จ", "Failed to remove member"));
    }
    store.emit();
    return;
  }
  if (d.revokeInvite && ui.activeSheet?.folderId) {
    const folderId = ui.activeSheet.folderId;
    if (!isFolderOwnerRole(getFolderById(folderId), ui.folderMembers?.[folderId])) return;
    const startAuth = captureAuthSnapshot();
    const res = await apiClient.revokeFolderInvite(folderId, d.revokeInvite);
    if (!isSameAuthSnapshot(startAuth)) return;
    if (res.ok) {
      const m = await apiClient.listFolderMembers(folderId).catch(() => null);
      if (!isSameAuthSnapshot(startAuth)) return;
      if (m?.ok && m.data) {
        ui.folderMembers = ui.folderMembers || {};
        ui.folderMembers[folderId] = m.data;
      }
      store.showToast(pickLang("เพิกถอนลิงก์คำเชิญแล้ว", "Invite link revoked"));
    } else {
      store.showToast(res.error || pickLang("เพิกถอนลิงก์ไม่สำเร็จ", "Failed to revoke invite link"));
    }
    store.emit();
    return;
  }
  if (d.copyInvite) {
    copyText(d.copyInvite);
    store.showToast(pickLang("คัดลอกลิงก์คำเชิญแล้ว", "Invite link copied"));
    return;
  }
  if (d.openInviteApps) {
    store.openSheet({ type: "inviteShareApp", folderId: d.openInviteApps });
    return;
  }
  if (d.openInvitePreview) {
    store.openSheet({
      type: "invitePreview",
      folderId: d.openInvitePreview,
      appName: d.shareApp || "LINE",
    });
    return;
  }
  if (d.previewRecipientInvite) {
    ui.pendingInviteToken = "";
    ui.invitePreview = null;
    ui.invitePreviewLoading = false;
    ui.invitePreviewError = "";
    store.navigate("inviteLanding", { inviteFolderId: d.previewRecipientInvite });
    return;
  }

  // 9. AI Screen
  if (d.toggleAiDropdown) {
    ui.aiDropdown = ui.aiDropdown === d.toggleAiDropdown ? null : d.toggleAiDropdown;
    store.emit();
    return;
  }
  if (d.selectAiProvider) {
    store.selectAiProvider(d.selectAiProvider);
    return;
  }
  if (d.selectAiModel) {
    data.aiConfig.model = d.selectAiModel;
    ui.aiDropdown = null;
    store.emit();
    return;
  }
  if (d.toggleAiKeyless) {
    data.aiConfig.keyless = !data.aiConfig.keyless;
    store.emit();
    return;
  }
  if (d.saveAiConfig) {
    const startAuth = captureAuthSnapshot();
    const testSeq = (_aiTestSeq += 1);
    const testedProvider = data.aiConfig.provider;
    ui.aiTesting = true;
    store.emit();
    try {
      const res = await apiClient.testAiConnection();
      if (!isSameAuthSnapshot(startAuth) || testSeq !== _aiTestSeq) return;
      if (data.aiConfig.provider !== testedProvider) {
        ui.aiTesting = false;
        store.emit();
        return;
      }
      ui.aiTesting = false;
      data.aiConfig.connected = Boolean(res.ok);
      data.aiConfig.lastTestedAt = new Date().toISOString();
      data.aiConfig.lastTestError = res.ok ? "" : res.error || pickLang("เชื่อมต่อไม่สำเร็จ", "Connection failed");
      store.save();
      store.emit();
      store.showToast(
        res.ok
          ? pickLang(`ทดสอบและเชื่อมต่อ ${data.aiConfig.provider} สำเร็จ`, `Tested and connected ${data.aiConfig.provider}`)
          : pickLang(`ทดสอบการเชื่อมต่อไม่สำเร็จ: ${res.error || "ตรวจสอบ API Key / Endpoint"}`, `Connection test failed: ${res.error || "Check API Key / Endpoint"}`)
      );
    } finally {
      if (isSameAuthSnapshot(startAuth) && testSeq === _aiTestSeq && ui.aiTesting) {
        ui.aiTesting = false;
        store.emit();
      }
    }
    return;
  }

  // 10. Profile, Appearance, Security, Help, Export, Logout
  if (d.openEditNickname) {
    store.openSheet({ type: "editNickname", value: data.user.displayName });
    return;
  }
  if (d.saveNickname && ui.activeSheet?.type === "editNickname") {
    const val = (ui.activeSheet.value || "").trim();
    if (!val) {
      store.showToast(pickLang("กรุณากรอกชื่อที่ต้องการแสดง", "Please enter a display name"));
      return;
    }
    const res = await apiClient.updateProfile({ displayName: val });
    if (store.state.api.mode === "live" && !res?.ok) {
      store.showToast(res?.error || pickLang("อัปเดตชื่อเล่นไม่สำเร็จ", "Failed to update nickname"));
      return;
    }
    store.closeSheet();
    store.showToast(pickLang("อัปเดตชื่อเล่นเรียบร้อย", "Nickname updated"));
    return;
  }
  if (d.toggleNotifSetting) {
    if (typeof Notification !== "undefined" && Notification.permission === "denied") {
      data.user.notificationsEnabled = false;
      store.save();
      store.emit();
      store.showToast(
        pickLang(
          pickLang("เบราว์เซอร์บล็อกการแจ้งเตือนไว้ — กรุณาอนุญาตในการตั้งค่าไซต์", "Notifications are blocked — please allow them in site settings"),
          "Notifications are blocked in browser site settings",
        ),
      );
      return;
    }
    const nextEnabled = !data.user.notificationsEnabled;
    data.user.notificationsEnabled = nextEnabled;
    store.save();
    store.emit();

    if (nextEnabled) {
      if (store.state.api.mode === "live") {
        const pushRes = await enableWebPush({
          fetchPushConfig: () => apiClient.getPushConfig(),
          registerDevice: (payload) => apiClient.registerWebPushDevice(payload),
        });
        if (!pushRes.ok) {
          data.user.notificationsEnabled = false;
          store.save();
          store.emit();
          store.showToast(pushRes.message || pickLang("ไม่สามารถเปิด Web Push ได้", "Unable to enable Web Push"));
          return;
        }
      }
      store.showToast(pickLang("เปิดการแจ้งเตือน Web Push แล้ว", "Web Push notifications enabled"));
    } else {
      if (store.state.api.mode === "live") {
        await disableWebPush({
          deactivateDevice: (p) => apiClient.deactivateWebPushDevice(p),
        });
      }
      store.showToast(pickLang("ปิดการแจ้งเตือนแล้ว", "Notifications turned off"));
    }
    return;
  }
  if (d.copyExtensionToken) {
    const token = (store.state.api.bearerToken || "").trim();
    if (!token) {
      store.showToast(pickLang("ยังไม่มี Live Access Token (โปรดเข้าสู่ระบบก่อน)", "No Live Access Token yet (please sign in first)"));
      return;
    }
    const copied = await copyText(token);
    store.showToast(
      copied
        ? pickLang("คัดลอก Extension Token แล้ว (เก็บเป็นความลับ ห้ามแชร์)", "Extension Token copied (keep it secret)")
        : pickLang("ไม่สามารถคัดลอกอัตโนมัติได้ กรุณาลองใหม่", "Unable to auto-copy. Please try again.")
    );
    return;
  }
  if (d.revokeMcpToken) {
    const res = await apiClient.revokeMcpToken(d.revokeMcpToken);
    store.showToast(res?.ok ? pickLang("เพิกถอน MCP Token แล้ว", "MCP Token revoked") : res?.error || pickLang("เพิกถอน Token ไม่สำเร็จ", "Failed to revoke token"));
    return;
  }
  if (d.setTextSize) {
    data.appearance.textSize = d.setTextSize;
    store.emit();
    return;
  }
  if (d.setTheme) {
    data.appearance.theme = d.setTheme;
    store.emit();
    return;
  }
  if (d.updateAccountEmail) {
    const input = document.getElementById("newEmailInput");
    const val = input?.value?.trim();
    if (!val) {
      store.showToast(pickLang("กรุณากรอกอีเมลใหม่", "Please enter a new email"));
      return;
    }
    const res = await apiClient.updateAccountEmail(val);
    store.showToast(res.ok ? pickLang("อัปเดตอีเมลบัญชีเรียบร้อย", "Account email updated") : `${res.error}`);
    return;
  }
  if (d.sendPasswordReset) {
    const res = await apiClient.sendPasswordReset(data.user.email);
    store.showToast(
      res.ok ? pickLang(`ส่งลิงก์ตั้งรหัสผ่านไปที่ ${data.user.email} แล้ว`, `Password reset link sent to ${data.user.email}`) : `${res.error}`
    );
    return;
  }
  if (d.submitSupport) {
    const topic = document.getElementById("supportTopicInput")?.value?.trim() || pickLang("รายงานปัญหาการใช้งาน", "Issue report");
    const detail = document.getElementById("supportDetailInput")?.value?.trim() || pickLang("รายงานจากผู้ใช้", "User report");
    const res = await apiClient.submitSupportReport({ topic, detail });
    if (!res?.ok && store.state.api.mode === "live") {
      store.showToast(res?.error || pickLang("ส่งรายงานปัญหาไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to submit report. Please try again."));
      return;
    }
    store.showToast(pickLang("ส่งรายงานปัญหาเรียบร้อย ขอบคุณครับ", "Report submitted. Thank you!"));
    store.navigate("profile", { viewportMode: ui.viewportMode === "web" ? "web" : "mobile" });
    return;
  }
  if (d.openExportCsv) {
    store.openSheet({ type: "exportCsv" });
    return;
  }
  if (d.downloadCsv) {
    const headers = ["title", "url", "platform", "folder", "status", "favorite", "tags", "note", "reminder", "ai_summary"];
    const folderFilter = ui.csvExportFolderId && ui.csvExportFolderId !== "all" ? ui.csvExportFolderId : null;
    const filteredLinks = data.links.filter((item) => {
      if (folderFilter && item.folderId !== folderFilter) return false;
      if (ui.csvExportUnreadOnly && item.status !== "unread") return false;
      return true;
    });
    const rows = filteredLinks.map((item) => {
      const f = getFolderById(item.folderId)?.name || "";
      return [
        item.title,
        item.url,
        item.platform,
        f,
        item.status,
        item.favorite ? "yes" : "no",
        (item.tags || []).join(" "),
        item.note || "",
        item.reminder || "",
        item.aiSummary || "",
      ]
        .map((v) => {
          const s = String(v ?? "");
          const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
          return `"${safe.replaceAll('"', '""')}"`;
        })
        .join(",");
    });
    const csv = "\uFEFF" + [headers.join(","), ...rows].join("\n");
    downloadFile("sharely-links-export.csv", csv, "text/csv;charset=utf-8");
    store.closeSheet();
    store.showToast(pickLang(`ส่งออกไฟล์ CSV เรียบร้อย (${filteredLinks.length} รายการ)`, `Exported CSV (${filteredLinks.length} items)`));
    return;
  }
  if (d.downloadJson) {
    const res = await apiClient.exportWorkspaceJson();
    if (!res?.ok || !res.data) {
      store.showToast(res?.error || pickLang("ส่งออกไฟล์ JSON ไม่สำเร็จ", "Failed to export JSON"));
      return;
    }
    const dateStamp = getBangkokTodayIso();
    downloadFile(
      `just-save-it-export-${dateStamp}.json`,
      JSON.stringify(res.data, null, 2),
      "application/json;charset=utf-8"
    );
    store.closeSheet();
    store.showToast(pickLang("ส่งออกไฟล์ JSON เรียบร้อยแล้ว", "Exported JSON"));
    return;
  }
  if (d.openLogoutDialog) {
    store.openSheet({ type: "logoutDialog" });
    return;
  }
  if (d.confirmLogout) {
    savePendingShareDraft(null);
    _pendingShareDraft = null;
    ui.pendingShareUrl = "";
    await apiClient.signOut();
    return;
  }

  // 11. W1 Web & E1 Extension
  if (d.webScope) {
    ui.webScope = d.webScope;
    ui.notificationScreenOpen = false;
    ui.showNotifications = false;
    store.emit();
    return;
  }
  if (d.webFolder) {
    ui.webScope = "folder";
    ui.activeFolderId = d.webFolder;
    ui.notificationScreenOpen = false;
    ui.showNotifications = false;
    store.emit();
    return;
  }
  if (d.selectWebLink) {
    const { detailNavIds, detailContextLabel } = buildDetailNavContext(d.selectWebLink);
    navigateToLinkDetail(d.selectWebLink, {
      detailNavIds,
      detailContextLabel,
      descExpanded: false,
      prevPcSection: ui.pcSection && ui.pcSection !== "linkDetail" ? ui.pcSection : ui.prevPcSection || "home",
      carouselIndex: 0,
      videoPlaying: false,
      noteEditing: false,
      tagPopoverOpen: false,
    });
    maybeAutoEnrichItem(d.selectWebLink);
    return;
  }
  if (d.extUnfurl) {
    ui.extensionDraft = ui.extensionDraft || { url: "https://www.tiktok.com/@minimal.ari/video/74009911", folderId: data.folders[0]?.id, tags: ["#คาเฟ่"], note: "" };
    const reqSeq = ++_extPreviewReqSeq;
    const reqUrl = String(ui.extensionDraft.url || "").trim();
    const res = await apiClient.previewUrl(reqUrl);
    if (
      reqSeq !== _extPreviewReqSeq ||
      !ui.extensionDraft ||
      String(ui.extensionDraft.url || "").trim() !== reqUrl
    ) {
      return;
    }
    if (res.ok && res.data) {
      ui.extensionDraft.title = res.data.title || ui.extensionDraft.title;
      ui.extensionDraft.description = res.data.description || "";
      ui.extensionDraft.platform = res.data.platform || ui.extensionDraft.platform;
      ui.extensionDraft.domain = res.data.domain || ui.extensionDraft.domain;
      ui.extensionDraft.media_items = Array.isArray(res.data.media_items) ? res.data.media_items : [];
      ui.extensionDraft.coverUrl = res.data.image_url || res.data.media_items?.[0] || null;
      ui.extensionDraft.embed_url = res.data.embed_url || null;
      ui.extensionDraft.embed_type = res.data.embed_type || "none";
    }
    store.emit();
    return;
  }
  if (d.extFolder) {
    ui.extensionDraft = ui.extensionDraft || { tags: ["#คาเฟ่"], note: "", url: "https://www.tiktok.com/@minimal.ari/video/74009911", title: "คาเฟ่สายมินิมอลอารีย์", domain: "tiktok.com" };
    ui.extensionDraft.folderId = d.extFolder;
    store.emit();
    return;
  }
  if (d.extTag) {
    ui.extensionDraft = ui.extensionDraft || { tags: ["#คาเฟ่"], note: "", folderId: data.folders[0]?.id, url: "https://www.tiktok.com/@minimal.ari/video/74009911", title: "คาเฟ่สายมินิมอลอารีย์", domain: "tiktok.com" };
    const i = ui.extensionDraft.tags.indexOf(d.extTag);
    if (i >= 0) ui.extensionDraft.tags.splice(i, 1);
    else ui.extensionDraft.tags.push(d.extTag);
    store.emit();
    return;
  }
  if (d.extToggleReminder) {
    ui.extensionDraft = ui.extensionDraft || { tags: ["#คาเฟ่"], note: "", folderId: data.folders[0]?.id, url: "https://www.tiktok.com/@minimal.ari/video/74009911", title: "คาเฟ่สายมินิมอลอารีย์", domain: "tiktok.com" };
    const enabled = !ui.extensionDraft.reminder;
    const todayIso = getBangkokTodayIso();
    ui.extensionDraft.reminder = enabled ? `${todayIso} 18:00` : "";
    ui.extensionDraft.reminderDate = enabled ? todayIso : null;
    ui.extensionDraft.reminderTime = enabled ? "18:00" : null;
    store.emit();
    return;
  }
  if (d.extSubmit) {
    const ext = ui.extensionDraft || {
      url: "https://www.tiktok.com/@minimal.ari/video/74009911",
      title: "คาเฟ่สายมินิมอลอารีย์",
      folderId: data.folders[0]?.id,
      tags: ["#คาเฟ่"],
      note: "",
    };
    const created = await apiClient.createLink(ext);
    if (!created) return;
    ui.activeLinkId = created.id;
    ui.viewportMode = ui.qaViewportLocked ? ui.viewportMode : resolveDefaultViewportMode();
    store.navigate("home", { viewportMode: ui.viewportMode });
    const totalCopies = Number(created.total_copies || (Number(created.duplicate_count || 1) + 1));
    store.showToast(
      created.is_duplicate || created.deduplicated
        ? pickLang(`บันทึกจาก Extension เป็นรายการใหม่แล้ว (รวม ${totalCopies} รายการ)`, `Saved a separate copy from Extension (${totalCopies} total)`)
        : pickLang("บันทึกจาก Extension เรียบร้อย", "Saved from Extension")
    );
    return;
  }

  // 12. Testbed Controls & MCP (Strictly quarantined to ?qa=1 / #qa)
  if (!isQaModeEnabled()) return;
  if (d.setApiMode) {
    api.mode = d.setApiMode;
    if (d.setApiMode === "live" && api.authProvider === "mock") {
      api.authProvider = "backend";
    } else if (d.setApiMode === "mock" && api.authProvider === "backend") {
      api.authProvider = "mock";
    }
    if (
      ui.authGuardEnabled !== false &&
      !hasValidSession(store.state) &&
      (isProtectedScreen(ui.screen) || isProtectedViewport(ui.viewportMode))
    ) {
      store.navigate(ui.screen, { viewportMode: ui.viewportMode });
    } else {
      store.emit();
    }
    return;
  }
  if (d.setAuthProvider) {
    api.authProvider = d.setAuthProvider;
    if (d.setAuthProvider === "backend") {
      api.mode = "live";
    } else if (d.setAuthProvider === "mock") {
      api.mode = "mock";
    }
    if (
      ui.authGuardEnabled !== false &&
      !hasValidSession(store.state) &&
      (isProtectedScreen(ui.screen) || isProtectedViewport(ui.viewportMode))
    ) {
      store.navigate(ui.screen, { viewportMode: ui.viewportMode });
    } else {
      store.emit();
    }
    return;
  }
  if (d.pingHealth) {
    await apiClient.checkHealth();
    return;
  }
  if (d.tbTestAuth) {
    const act = d.tbTestAuth;
    if (act === "loginPassword") {
      const email = ui.authEmail || (api.useDevBypass ? data.user.email || "may@example.com" : "");
      const password = ui.authPassword || (api.useDevBypass ? "password123" : "");
      if (!email || !password) {
        store.showToast("กรุณากรอกอีเมลและรหัสผ่านจริงในหน้า Cloud");
        return;
      }
      const res = await apiClient.signInPassword(email, password);
      if (res?.stale) return;
      if (res.ok && hasValidSession(store.state)) {
        completePostAuthNavigation("home");
      }
      store.showToast(res.ok ? "Login รหัสผ่านสำเร็จ" : `${res.error}`);
    } else if (act === "magicLink") {
      const email = ui.authEmail || (api.useDevBypass ? data.user.email || "may@example.com" : "");
      if (!email) {
        store.showToast("กรุณากรอกอีเมลจริงในหน้า Cloud");
        return;
      }
      const res = await apiClient.signInEmail(email);
      if (res.ok && hasValidSession(store.state)) {
        completePostAuthNavigation("home");
      }
      store.showToast(res.ok ? "ส่ง Magic Link สำเร็จ" : `${res.error}`);
    } else if (act === "getMe") {
      const res = await apiClient.getMe();
      store.showToast(res.ok ? `${res.data.display_name || res.data.email} (${res.data.email})` : `${res.error}`);
    } else if (act === "testProtectedRoute") {
      const guardBlocked = !store.navigate("folders", { viewportMode: "mobile" });
      const res = await apiClient.probeProtectedRoute();
      if (guardBlocked || res.status === 401) {
        store.showToast(`Protected Route ป้องกันสำเร็จ (HTTP ${res.status} / Guard Redirect)`);
      } else {
        store.showToast(`Protected Route อนุญาต (HTTP ${res.status})`);
      }
    } else if (act === "refreshToken") {
      const res = await apiClient.refreshSession();
      store.showToast(res.ok ? "Refresh Session JWT สำเร็จ" : `${res.error}`);
    } else if (act === "googleOauth") {
      const res = await apiClient.signInGoogle();
      store.showToast(res.ok ? "ขอ Google OAuth URL สำเร็จ" : `${res.error}`);
    } else if (act === "createToken") {
      const res = await apiClient.createMcpToken("Claude Desktop Test");
      store.showToast(res.ok ? `MCP Token: ${res.data.token_prefix}` : `${res.error}`);
    } else if (act === "logout") {
      savePendingShareDraft(null);
      _pendingShareDraft = null;
      ui.pendingShareUrl = "";
      await apiClient.signOut();
      store.showToast("ออกจากระบบและล็อก Protected Routes แล้ว");
    }
    return;
  }
  if (d.toggleHostBackdrop) {
    const isChecked = target.checked;
    if (isChecked) {
      ui.simulatedSourceApp = "tiktok";
    } else {
      ui.simulatedSourceApp = null;
    }
    store.emit();
    return;
  }
  if (d.simSharePreset) {
    const withBackdrop = document.getElementById("tbToggleHostBackdrop")?.checked ?? true;
    const folderId = data.folders[0]?.id; // 'ยังไม่จัดหมวด'

    if (d.simSharePreset === "tiktok") {
      openSaveSheet({
        url: "https://vt.tiktok.com/ZSjXample/",
        title: "TikTok - Make Your Day",
        domain: "vt.tiktok.com",
        platform: "TikTok",
        folderId,
        pinned: false,
        simulatedSourceApp: withBackdrop ? "tiktok" : null,
      });
    } else if (d.simSharePreset === "instagram") {
      openSaveSheet({
        url: "https://www.instagram.com/reel/C8cafeAri99",
        title: "คาเฟ่น่านั่งย่านอารีย์ 2026",
        domain: "instagram.com",
        platform: "Instagram",
        folderId: data.folders[1]?.id || folderId,
        pinned: true,
        simulatedSourceApp: withBackdrop ? "instagram" : null,
      });
    } else if (d.simSharePreset === "youtube") {
      openSaveSheet({
        url: "https://www.youtube.com/watch?v=japanGuide2026",
        title: "เที่ยวญี่ปุ่น 7 วัน โตเกียว-เกียวโต",
        domain: "youtube.com",
        platform: "YouTube",
        folderId: data.folders[2]?.id || folderId,
        pinned: false,
        simulatedSourceApp: withBackdrop ? "youtube" : null,
      });
    } else if (d.simSharePreset === "twitter") {
      openSaveSheet({
        url: "https://x.com/tech_trends/status/178000",
        title: "สรุปข่าวเทคโนโลยี & Generative AI",
        domain: "x.com",
        platform: "X",
        folderId,
        pinned: false,
        simulatedSourceApp: withBackdrop ? "twitter" : null,
      });
    }
    return;
  }
  if (d.simCustomShare) {
    const titleVal = document.getElementById("customShareTitle")?.value?.trim() || pickLang("โพสต์ที่แชร์เข้ามา", "Shared post");
    const urlVal = document.getElementById("customShareUrl")?.value?.trim() || "https://vt.tiktok.com/ZSjXample/";
    const withBackdrop = document.getElementById("tbToggleHostBackdrop")?.checked ?? false;
    const { platform, domain } = inferPlatform(urlVal);

    openSaveSheet({
      url: urlVal,
      title: titleVal,
      domain,
      platform,
      folderId: data.folders[0]?.id,
      pinned: false,
      simulatedSourceApp: withBackdrop ? (platform.toLowerCase() === "tiktok" ? "tiktok" : "instagram") : null,
    });
    return;
  }
  if (d.simShareIntent) {
    if (d.simShareIntent === "youtube") {
      openSaveSheet({
        url: "https://www.youtube.com/watch?v=japanGuide2026",
        title: "เที่ยวญี่ปุ่น 7 วัน โตเกียว-เกียวโต",
        tags: ["#ญี่ปุ่น", "#แพลนเที่ยว"],
      });
    } else {
      openSaveSheet({
        url: "https://vt.tiktok.com/ZSjXample/",
        title: "TikTok - Make Your Day",
        domain: "vt.tiktok.com",
        tags: ["#วิดีโอสั้น"],
      });
    }
    return;
  }
  if (d.simOpenInvite) {
    ui.viewportMode = "mobile";
    store.navigate("inviteLanding", { inviteFolderId: data.folders[0]?.id });
    return;
  }
  if (d.exportJsonState) {
    downloadFile("sharely-testbed-state.json", JSON.stringify(data, null, 2), "application/json");
    return;
  }
  if (d.resetSeed) {
    store.resetSeed();
    return;
  }
  if (d.clearLogs) {
    api.logs = [];
    store.emit();
    return;
  }
  if (d.runMcpTool) {
    await apiClient.testMcpTool(d.runMcpTool);
    return;
  }
});

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  let _touchStartX = null;
  let _touchStartY = null;
  appEl?.addEventListener(
    "touchstart",
    (e) => {
      const swipeHost = e.target?.closest?.("[data-detail-swipe-host]");
      if (!swipeHost || !e.touches?.[0]) {
        _touchStartX = null;
        _touchStartY = null;
        return;
      }
      _touchStartX = e.touches[0].clientX;
      _touchStartY = e.touches[0].clientY;
    },
    { passive: true }
  );
  appEl?.addEventListener(
    "touchend",
    (e) => {
      if (_touchStartX === null || _touchStartY === null || !e.changedTouches?.[0]) return;
      const dx = e.changedTouches[0].clientX - _touchStartX;
      const dy = e.changedTouches[0].clientY - _touchStartY;
      _touchStartX = null;
      _touchStartY = null;
      if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const navIds = resolveDetailNavIds(store.state);
        if (navIds.length > 1) {
          const curIdx = Math.max(0, navIds.indexOf(store.state.ui.activeLinkId));
          const delta = dx < 0 ? 1 : -1;
          const nextId = navIds[(curIdx + delta + navIds.length) % navIds.length];
          navigateToLinkDetail(nextId, { descExpanded: false });
          maybeAutoEnrichItem(nextId);
        }
      }
    },
    { passive: true }
  );

  document.addEventListener("keydown", (e) => {
    const ui = store.state.ui;
    const tag = String(e.target?.tagName || "").toUpperCase();
    const isEditable = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable;
    if (ui.imageLightboxOpen && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const item = getLinkById(ui.activeLinkId);
      const list = Array.isArray(item?.mediaItems) && item.mediaItems.length
        ? item.mediaItems
        : Array.isArray(item?.media_items)
          ? item.media_items
          : [];
      const total = Math.max(1, list.length);
      if (total >= 2) {
        ui.carouselIndex = e.key === "ArrowLeft"
          ? ((Number(ui.carouselIndex || 0) - 1) % total + total) % total
          : (Number(ui.carouselIndex || 0) + 1) % total;
        store.emit();
      }
      return;
    }
    if (!isEditable && !ui.activeSheet && !ui.activeDialog && (ui.screen === "linkDetail" || ui.pcSection === "linkDetail") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const navIds = resolveDetailNavIds(store.state);
      if (navIds.length > 1) {
        const curIdx = Math.max(0, navIds.indexOf(ui.activeLinkId));
        const delta = e.key === "ArrowRight" ? 1 : -1;
        const nextId = navIds[(curIdx + delta + navIds.length) % navIds.length];
        navigateToLinkDetail(nextId, { descExpanded: false });
        maybeAutoEnrichItem(nextId);
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && e.target?.dataset?.commentInput) {
      e.preventDefault();
      const targetId = e.target.dataset.commentInput;
      const draft = e.target.value || "";
      void submitCommentGuarded(targetId, draft);
      return;
    }
    if (e.key === "Enter" && e.target?.dataset?.customEmojiInput) {
      e.preventDefault();
      const targetId = e.target.dataset.customEmojiInput;
      const emoji = extractFirstStandardEmoji(e.target.value || "");
      if (emoji) {
        void toggleReactionGuarded(targetId, emoji);
      } else {
        store.showToast(pickLang("กรุณาเลือกหรือพิมพ์อิโมจิมาตรฐาน 1 ตัว", "Please select or enter 1 standard emoji"));
      }
      return;
    }
    if (e.key !== "Escape") return;
    if (ui.imageLightboxOpen) {
      ui.imageLightboxOpen = false;
      store.emit();
      return;
    }
    if (ui.aiConfirmModalOpen || (ui.aiSummaryStatus && ui.aiSummaryStatus !== "idle")) {
      store.dismissAiSummaryModal();
      return;
    }
    if (ui.emojiPickerOpenForItemId || ui.editingCommentId) {
      ui.emojiPickerOpenForItemId = null;
      ui.editingCommentId = null;
      ui.editingCommentDraft = "";
      store.emit();
      return;
    }
    if (ui.folderPickerSheetOpen) {
      ui.folderPickerSheetOpen = false;
      store.emit();
      return;
    }
    if (ui.createFolderSheetOpen) {
      ui.createFolderSheetOpen = false;
      store.emit();
      return;
    }
    if (ui.titleEditing) {
      ui.titleEditing = false;
      store.emit();
      return;
    }
    if (ui.noteEditing) {
      ui.noteEditing = false;
      store.emit();
      return;
    }
    if (ui.tagPopoverOpen) {
      ui.tagPopoverOpen = false;
      store.emit();
      return;
    }
    if (ui.activeDialog) {
      store.closeDialog();
      return;
    }
    if (ui.activeSheet) {
      ui.simulatedSourceApp = null;
      store.closeSheet();
    }
  });
}

// Initialize URL invite token, share target, cold-start ?item=, OAuth callback & responsive viewport
// Apple Shortcuts (URL Encode + URL action) may double-encode params, e.g.
// `url=https%253A%252F%252F...` -> after one decode `https%3A%2F%2F...`. Decode up to 3 times.
function decodeSharedParam(rawValue = "") {
  let val = String(rawValue || "").trim();
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(val); i++) {
    try {
      const next = decodeURIComponent(val.replace(/\+/g, "%20"));
      if (next === val) break;
      val = next.trim();
    } catch {
      break;
    }
  }
  return val;
}

function extractFirstHttpUrl(rawText = "") {
  const text = decodeSharedParam(rawText);
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (match) return match[0];
  // Scheme-less share (e.g. "www.instagram.com/p/xxx")
  const bare = text.match(/(?:^|\s)((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s<>"']*)/i);
  return bare ? `https://${bare[1]}` : "";
}

function parseInitialRouteParams() {
  if (typeof window === "undefined") {
    return { inviteToken: null, role: "viewer", oauthCode: null, hasOAuthHash: false, mcpOAuthId: null, openSection: null, itemId: null, shareTarget: false, sharedUrl: "", sharedTitle: "" };
  }
  const url = new URL(window.location.href);
  const pathMatch = url.pathname.match(/^\/invite\/([^/?#]+)/i);
  let inviteToken = pathMatch ? decodeURIComponent(pathMatch[1]) : url.searchParams.get("invite");
  let role = url.searchParams.get("role") || "";
  const oauthCode = url.searchParams.get("code");
  let mcpOAuthId = url.searchParams.get("mcp_oauth");
  const openSection = url.searchParams.get("section");
  const itemId = url.searchParams.get("item");
  const shareTarget = url.searchParams.get("share_target") === "1";
  const rawSharedUrlParam = decodeSharedParam(url.searchParams.get("url") || "");
  const rawSharedText = decodeSharedParam(url.searchParams.get("text") || "") || rawSharedUrlParam;
  const sharedUrl =
    extractFirstHttpUrl(url.searchParams.get("url") || "") ||
    extractFirstHttpUrl(rawSharedText);
  const sharedTitle = String(url.searchParams.get("title") || "").trim();
  const hasOAuthHash = /(?:access_token|refresh_token|error)=/i.test(url.hash || "");
  if (!inviteToken && (oauthCode || hasOAuthHash)) {
    const saved = loadPendingInvite();
    if (saved?.token) {
      inviteToken = saved.token;
      if (!role && saved?.role) role = saved.role;
    }
  } else if (!inviteToken) {
    savePendingInvite(null);
  }
  if (mcpOAuthId) {
    savePendingMcpOAuthId(mcpOAuthId);
  } else if (oauthCode || hasOAuthHash) {
    mcpOAuthId = loadPendingMcpOAuthId() || null;
  } else {
    savePendingMcpOAuthId(null);
  }
  return {
    inviteToken: inviteToken ? String(inviteToken).trim() : null,
    role: role || "viewer",
    oauthCode,
    hasOAuthHash: Boolean(hasOAuthHash),
    mcpOAuthId: mcpOAuthId ? String(mcpOAuthId).trim() : null,
    openSection: openSection ? String(openSection).trim() : null,
    itemId: itemId ? String(itemId).trim() : null,
    shareTarget,
    sharedUrl,
    sharedTitle,
    rawSharedText,
  };
}

const bootParams = parseInitialRouteParams();
let _pendingOpenItemId = bootParams.itemId || null;
let _pendingOpenSection = bootParams.openSection || null;
let _pendingShareDraft = null;
if (bootParams.shareTarget) {
  _pendingShareDraft = {
    url: bootParams.sharedUrl || "",
    title: bootParams.sharedTitle || "",
    note: !bootParams.sharedUrl && bootParams.rawSharedText ? bootParams.rawSharedText : "",
    emptyShareHint: !bootParams.sharedUrl && !bootParams.sharedTitle && !bootParams.rawSharedText,
  };
  if (_pendingShareDraft.url || _pendingShareDraft.title || _pendingShareDraft.note) {
    savePendingShareDraft(_pendingShareDraft);
  }
  cleanHandledQueryParams(["share_target", "url", "text", "title"]);
} else if (bootParams.oauthCode || bootParams.hasOAuthHash) {
  _pendingShareDraft = loadPendingShareDraft();
}
store.state.ui.pendingShareUrl = _pendingShareDraft ? (_pendingShareDraft.url || _pendingShareDraft.title || "") : "";

function cleanHandledQueryParams(keys = []) {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  try {
    const cleanUrl = new URL(window.location.href);
    for (const k of keys) cleanUrl.searchParams.delete(k);
    window.history.replaceState({}, "", cleanUrl.toString());
  } catch {}
}

function applyPendingDeepLinks() {
  if (!store.state.data.user?.isAuthenticated) return;
  if (store.state.ui.authGuardEnabled !== false && !hasRefreshableSession(store.state)) return;
  if (_pendingOpenSection === "mcp") {
    _pendingOpenSection = null;
    cleanHandledQueryParams(["section"]);
    const vp = store.state.ui.viewportMode === "web" ? "web" : "mobile";
    store.navigate("mcp", { viewportMode: vp, pcSection: "mcp" });
    loadMcpPageData();
  }
  if (_pendingOpenItemId) {
    const targetItem = getLinkById(_pendingOpenItemId);
    if (targetItem) {
      const targetId = _pendingOpenItemId;
      _pendingOpenItemId = null;
      cleanHandledQueryParams(["item"]);
      navigateToLinkDetail(targetId);
    }
  }
  if (!_pendingShareDraft) {
    const restored = loadPendingShareDraft();
    if (restored) _pendingShareDraft = restored;
  }
  if (_pendingShareDraft) {
    const draft = _pendingShareDraft;
    const opened = openSaveSheet({ ...draft, previewLoading: Boolean(draft.url) });
    if (!opened && store.state.ui.activeSheet?.type !== "saveLink") {
      return;
    }
    _pendingShareDraft = null;
    savePendingShareDraft(null);
    store.state.ui.pendingShareUrl = "";
    cleanHandledQueryParams(["share_target", "url", "text", "title"]);
    if (draft.emptyShareHint) {
      store.showToast(pickLang("ไม่พบลิงก์ที่แชร์มา กรุณาวางลิงก์ที่ต้องการบันทึก", "No link found in shared item. Please paste your link below."));
    }
    if (draft.url) {
      const reqSeq = ++_savePreviewReqSeq;
      const reqUrl = String(draft.url || "").trim();
      apiClient.previewUrl(draft.url).then((pv) => {
        if (
          reqSeq === _savePreviewReqSeq &&
          pv?.ok &&
          pv.data &&
          store.state.ui.activeSheet?.type === "saveLink" &&
          String(store.state.ui.activeSheet.draft.url || "").trim() === reqUrl
        ) {
          store.state.ui.activeSheet.draft.title = pv.data.title || store.state.ui.activeSheet.draft.title;
          store.state.ui.activeSheet.draft.description = pv.data.description || store.state.ui.activeSheet.draft.description || "";
          store.state.ui.activeSheet.draft.platform = pv.data.platform || store.state.ui.activeSheet.draft.platform;
          store.state.ui.activeSheet.draft.domain = pv.data.domain || store.state.ui.activeSheet.draft.domain;
          store.state.ui.activeSheet.draft.coverUrl = pv.data.image_url || pv.data.media_items?.[0] || store.state.ui.activeSheet.draft.coverUrl;
          store.state.ui.activeSheet.draft.media_items = pv.data.media_items || [];
          store.state.ui.activeSheet.draft.embed_url = pv.data.embed_url || store.state.ui.activeSheet.draft.embed_url || null;
          store.state.ui.activeSheet.draft.embed_type = pv.data.embed_type || store.state.ui.activeSheet.draft.embed_type || "none";
          store.state.ui.activeSheet.draft.preview_status = pv.data.preview_status || "ok";
          store.state.ui.activeSheet.draft.existingCount = Number(pv.data.existing_count || 0);
          store.state.ui.activeSheet.draft.existingItems = Array.isArray(pv.data.existing_items) ? pv.data.existing_items : [];
          store.state.ui.activeSheet.draft.previewLoading = false;
          store.emit();
        }
      }).catch(() => {}).finally(() => {
        if (
          reqSeq === _savePreviewReqSeq &&
          store.state.ui.activeSheet?.type === "saveLink" &&
          String(store.state.ui.activeSheet.draft.url || "").trim() === reqUrl &&
          store.state.ui.activeSheet.draft.previewLoading
        ) {
          store.state.ui.activeSheet.draft.previewLoading = false;
          store.emit();
        }
      });
    }
  }
}
if (bootParams.inviteToken) {
  store.state.ui.pendingInviteToken = bootParams.inviteToken;
  store.state.ui.pendingInviteRole = bootParams.role;
  store.state.ui.authContext = "invite";
  savePendingInvite(bootParams.inviteToken, bootParams.role);
}
if (bootParams.mcpOAuthId) {
  store.state.ui.mcpOAuthPendingId = bootParams.mcpOAuthId;
}

store.applyAppearanceToDom();
if (!isQaModeEnabled()) {
  store.initResponsiveViewport();
}
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSchemeChange = () => store.applyAppearanceToDom();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onSchemeChange);
    } else if (typeof mq.addListener === "function") {
      mq.addListener(onSchemeChange);
    }
  } catch {}
}
if (bootParams.inviteToken) {
  store.state.ui.screen = "inviteLanding";
} else if (bootParams.mcpOAuthId) {
  if (store.state.ui.authGuardEnabled === false || hasRefreshableSession(store.state)) {
    store.state.ui.screen = "mcpConsent";
  } else {
    store.state.ui.viewportMode = resolveDefaultViewportMode();
    store.state.ui.screen = "login";
    store.state.ui.postAuthRedirect = {
      screen: "mcpConsent",
      viewportMode: resolveDefaultViewportMode(),
    };
  }
  apiClient.fetchMcpOAuthRequest(bootParams.mcpOAuthId).catch(() => {});
} else if (
  store.state.ui.authGuardEnabled !== false &&
  !hasRefreshableSession(store.state) &&
  (isProtectedScreen(store.state.ui.screen) || isProtectedViewport(store.state.ui.viewportMode))
) {
  store.state.ui.viewportMode = resolveDefaultViewportMode();
  store.state.ui.screen = "login";
  if (_pendingOpenSection === "mcp") {
    store.state.ui.postAuthRedirect = {
      screen: "mcp",
      pcSection: "mcp",
      viewportMode: resolveDefaultViewportMode(),
    };
  }
} else if (_pendingOpenSection === "mcp" && store.state.data.user?.isAuthenticated) {
  _pendingOpenSection = null;
  cleanHandledQueryParams(["section"]);
  store.state.ui.screen = "mcp";
  store.state.ui.pcSection = "mcp";
  loadMcpPageData();
}
const scheduleRenderApp = createFrameCoalescer(renderApp);
store.subscribe(scheduleRenderApp);
renderApp();
if (store.state.data.user?.isAuthenticated && _pendingShareDraft) {
  applyPendingDeepLinks();
}

let _lastHydratedUserId = "";
let _jwtRefreshTimer = null;
let _jwtVisibilityBound = false;

async function refreshJwtIfNeeded() {
  const apiState = store.state.api;
  if (apiState.mode !== "live" || !store.state.data.user?.isAuthenticated || !apiState.refreshToken) return;
  const exp = Number(apiState.jwtClaims?.exp || 0);
  const secondsLeft = exp ? exp - Math.floor(Date.now() / 1000) : 0;
  if (exp && secondsLeft > 180) return;
  const res = await apiClient.refreshSession().catch(() => null);
  if (res?.ok && store.state.api.bearerToken) {
    refreshRealtimeAccessToken(store.state.api.bearerToken);
  }
}

function ensureJwtAutoRefresh() {
  if (!_jwtVisibilityBound && typeof document !== "undefined" && typeof window !== "undefined") {
    _jwtVisibilityBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        void refreshJwtIfNeeded();
      }
    });
    window.addEventListener("focus", () => {
      void refreshJwtIfNeeded();
    });
  }
  if (_jwtRefreshTimer || typeof setInterval === "undefined") return;
  _jwtRefreshTimer = setInterval(() => {
    void refreshJwtIfNeeded();
  }, 60000);
}

function hydrateOnceIfNeeded() {
  const token = store.state.api.bearerToken || "";
  const userId = store.state.data.user?.id || "";
  if (store.state.api.mode !== "live" || !store.state.data.user?.isAuthenticated || !token) {
    _lastHydratedUserId = "";
    return;
  }
  const identityKey = userId || token;
  if (_lastHydratedUserId === identityKey) {
    refreshRealtimeAccessToken(token);
    return;
  }
  _lastHydratedUserId = identityKey;
  apiClient
    .hydrateWorkspace()
    .catch(() => {})
    .finally(() => applyPendingDeepLinks());
  startRealtimeSync({
    getSupabaseConfig: () => ({
      url: store.state.api.supabaseUrl,
      anonKey: store.state.api.supabaseAnonKey,
    }),
    getAccessToken: () => store.state.api.bearerToken,
    isAuthenticated: () =>
      store.state.api.mode === "live" &&
      Boolean(store.state.data.user?.isAuthenticated && store.state.api.bearerToken),
    onSync: async (_reason, syncMeta) => {
      await apiClient.applyRealtimeDelta(syncMeta).catch(() => {});
      applyPendingDeepLinks();
    },
  });
  ensureJwtAutoRefresh();
}

if (
  typeof navigator !== "undefined" &&
  navigator.serviceWorker?.register &&
  typeof window !== "undefined" &&
  /^https?:$/i.test(window.location?.protocol || "")
) {
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

if (typeof navigator !== "undefined" && navigator.serviceWorker?.addEventListener) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event?.data?.type === "OPEN_ITEM" && event.data?.itemId) {
      const targetId = String(event.data.itemId);
      const found = getLinkById(targetId);
      if (found && store.state.data.user?.isAuthenticated) {
        navigateToLinkDetail(targetId);
      } else {
        _pendingOpenItemId = targetId;
        if (store.state.data.user?.isAuthenticated) {
          apiClient.hydrateWorkspace().then(() => applyPendingDeepLinks()).catch(() => {});
        }
      }
    }
  });
}

if (bootParams.inviteToken) {
  void loadInvitePreviewForToken(bootParams.inviteToken);
  if (typeof window !== "undefined" && !bootParams.oauthCode) {
    try {
      const curUrl = new URL(window.location.href);
      const isWebFallback = curUrl.searchParams.get("web") === "1";
      const hasOAuthHash = /(?:access_token|refresh_token|error)=/i.test(curUrl.hash || "");
      const handoffKey = `sherlink_app_handoff_v1:${bootParams.inviteToken}`;
      const alreadyAttempted = typeof sessionStorage !== "undefined" && sessionStorage.getItem(handoffKey) === "1";
      if (!isWebFallback && !hasOAuthHash && !alreadyAttempted && !isQaModeEnabled()) {
        const ua = String(navigator?.userAgent || "");
        if (/\bAndroid\b/i.test(ua)) {
          if (typeof sessionStorage !== "undefined") sessionStorage.setItem(handoffKey, "1");
          openInviteInNativeApp(bootParams.inviteToken, { autoAttempt: true });
        }
      }
    } catch {}
  }
}

// Hydrate health and live backend workspace cleanly in background
apiClient
  .checkHealth()
  .then((res) => {
    if (res?.ok && store.state.data.user?.isAuthenticated) {
      hydrateOnceIfNeeded();
    }
    return null;
  })
  .catch(() => {});

const _supabaseAuthDeps = {
  getState: () => store.state,
  resetHydratedUser: () => {
    _lastHydratedUserId = "";
  },
  stopRealtimeSync,
  clearSession: (opts) => store.clearSession(opts),
  applyAuthenticatedSession: (payload) => store.applyAuthenticatedSession(payload),
  hydrateOnceIfNeeded,
  completePostAuthNavigation,
  syncSdkSession: (tokens) =>
    supabaseAuth
      .syncSessionToSdk(
        {
          supabaseUrl: store.state.api.supabaseUrl,
          supabaseAnonKey: store.state.api.supabaseAnonKey,
        },
        tokens
      )
      .catch(() => {}),
};

// Hydrate & listen for live Supabase Auth session / OAuth / Magic-Link callbacks
const _bootSupabaseAuthGen = store.state.api?.authGeneration || 0;
supabaseAuth
  .init(
    {
      supabaseUrl: store.state.api.supabaseUrl,
      supabaseAnonKey: store.state.api.supabaseAnonKey,
    },
    (changePayload) => handleSupabaseAuthChange(changePayload, _supabaseAuthDeps)
  )
  .then(async ({ session, claims, user }) => {
    if (session?.access_token && (store.state.api?.authGeneration || 0) === _bootSupabaseAuthGen) {
      handleSupabaseAuthChange({ event: "INITIAL_SESSION", session, claims, user }, _supabaseAuthDeps);
    } else if (!session?.access_token && bootParams.oauthCode && (store.state.api?.authGeneration || 0) === _bootSupabaseAuthGen) {
      const cbRes = await apiClient.exchangeOAuthCode(bootParams.oauthCode);
      if ((store.state.api?.authGeneration || 0) === _bootSupabaseAuthGen && cbRes?.ok && hasValidSession(store.state)) {
        hydrateOnceIfNeeded();
        completePostAuthNavigation(bootParams.inviteToken ? "inviteLanding" : "home");
      }
    } else if (
      (store.state.api?.authGeneration || 0) === _bootSupabaseAuthGen &&
      !hasValidSession(store.state) &&
      hasRefreshableSession(store.state)
    ) {
      const refRes = await apiClient.refreshSession().catch(() => null);
      if ((store.state.api?.authGeneration || 0) === _bootSupabaseAuthGen) {
        if (refRes?.ok && hasValidSession(store.state)) {
          hydrateOnceIfNeeded();
          if (store.state.ui.screen === "login") {
            completePostAuthNavigation(bootParams.inviteToken ? "inviteLanding" : "home");
          }
        } else if (refRes && !refRes.ok && !refRes.stale && (refRes.status === 400 || refRes.status === 401 || refRes.status === 403)) {
          store.clearSession({
            redirectToLogin: store.state.ui.authGuardEnabled !== false,
            authError: refRes.error || pickLang("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่", "Session expired. Please sign in again."),
          });
        }
      }
    }
    if (bootParams.oauthCode && typeof window !== "undefined" && window.history?.replaceState) {
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("code");
        cleanUrl.searchParams.delete("state");
        window.history.replaceState({}, "", cleanUrl.toString());
      } catch {}
    }
  })
  .catch(() => {});
