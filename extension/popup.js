(function () {
  "use strict";

  const api = window.JustSaveItApi;
  const CLOUD_WEB_URL = "https://just-save-it-web.onrender.com";

  function getExtI18n() {
    return typeof globalThis !== "undefined" ? globalThis.SherlinkExtI18n || null : null;
  }

  function getUiLang() {
    const mod = getExtI18n();
    return mod && typeof mod.getLang === "function" ? mod.getLang() : "th";
  }

  function pickExtLang(th, en) {
    return getUiLang() === "en" ? en : th;
  }

  function getStatusLabel(statusKey) {
    const map = {
      inbox: pickExtLang("กล่องเข้า", "Inbox"),
      todo: pickExtLang("ต้องอ่าน", "To-do"),
      done: pickExtLang("อ่านแล้ว", "Done"),
      archived: pickExtLang("เก็บถาวร", "Archived"),
    };
    return map[statusKey] || statusKey;
  }

  function syncLanguageSwitcherButtons() {
    const isEn = getUiLang() === "en";
    if (els.langThBtn) els.langThBtn.classList.toggle("btn-chip-dark", !isEn);
    if (els.langEnBtn) els.langEnBtn.classList.toggle("btn-chip-dark", isEn);
  }

  function applyExtensionLanguageUi() {
    const mod = getExtI18n();
    if (mod && typeof mod.applyDomTranslations === "function") {
      mod.applyDomTranslations(document);
    }
    syncLanguageSwitcherButtons();
    if (els.authSubmitBtn) {
      els.authSubmitBtn.textContent =
        state.authMode === "register"
          ? pickExtLang("สร้างบัญชีและเข้าสู่ระบบ", "Create account & sign in")
          : pickExtLang("เข้าสู่ระบบ", "Sign in");
    }
    if (els.aiSummarizeLabel) {
      els.aiSummarizeLabel.textContent = pickExtLang("สรุปด้วย AI", "Summarize with AI");
    }
    if (els.saveItemBtn) {
      const blockedBySocialFeed =
        els.socialFeedWarningCard && !els.socialFeedWarningCard.classList.contains("hidden");
      if (blockedBySocialFeed) {
        els.saveItemBtn.textContent = pickExtLang("กรุณาวางลิงก์แชร์ของโพสต์ก่อนบันทึก", "Paste post share link before saving");
      } else if (!els.saveItemBtn.disabled) {
        els.saveItemBtn.textContent = pickExtLang("บันทึก", "Save");
      }
    }
    renderFoldersDropdown(state.cachedFolders || []);
    renderRecentItems(state.allRecentItems || [], { updateDupIndex: false });
    renderReminderPicker();
    if (els.urlInput) {
      refreshDuplicateWarningUi(els.urlInput.value);
    }
  }

  function getSessionGen() {
    return typeof api.getSessionGeneration === "function" ? api.getSessionGeneration() : 0;
  }

  function isSessionStale(startGen, err = null) {
    return Boolean((err && err.aborted) || getSessionGen() !== startGen);
  }

  async function handleExpiredSessionAfter401(startAccessToken) {
    const latestSess = await api.getSessionState();
    if (latestSess.accessToken && latestSess.accessToken !== startAccessToken) {
      return false;
    }
    if (latestSess.accessToken) {
      await api.clearAuthSession();
    }
    const postClear = await api.getSessionState();
    if (postClear.accessToken) {
      return false;
    }
    renderOfflineQueueCount([]);
    enterAuthView();
    showBanner(pickExtLang("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง", "Session expired. Please sign in again."), "error");
    return true;
  }

  async function shouldIgnoreErrorAfterExpiryCheck(err, startGen, startAccessToken) {
    if (err && err.aborted) {
      return true;
    }
    if (err && (err.transient === true || err.status === 503 || err.status === 0)) {
      return isSessionStale(startGen, err);
    }
    if (err && err.status === 401) {
      await handleExpiredSessionAfter401(startAccessToken);
      return true;
    }
    return isSessionStale(startGen, err);
  }

  const DEFAULT_USER_TIMEZONE = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Bangkok";
    } catch (_err) {
      return "Asia/Bangkok";
    }
  })();

  function resolveValidTimezone(candidate, fallback = DEFAULT_USER_TIMEZONE) {
    const clean = String(candidate || "").trim();
    if (!clean) return fallback;
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: clean });
      return clean;
    } catch (_err) {
      return fallback;
    }
  }

  function extractProfileTimezone(userLike, cacheUserLike = null) {
    return (
      (userLike && (userLike.default_timezone || userLike.profile?.default_timezone || userLike.timezone)) ||
      (cacheUserLike &&
        (cacheUserLike.default_timezone || cacheUserLike.profile?.default_timezone || cacheUserLike.timezone)) ||
      ""
    );
  }

  function getTodayIsoForTimezone(timeZone = state.userTimezone, now = new Date()) {
    const cleanTz = resolveValidTimezone(timeZone, "Asia/Bangkok");
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: cleanTz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(now);
      const y = parts.find((p) => p.type === "year")?.value;
      const m = parts.find((p) => p.type === "month")?.value;
      const d = parts.find((p) => p.type === "day")?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch (_err) {
      // Fallback below
    }
    return now.toISOString().slice(0, 10);
  }

  function addDaysToIso(baseIso, deltaDays) {
    const [y, m, d] = baseIso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
  }

  function stepYearMonth(ym, deltaMonths) {
    const [yStr, mStr] = String(ym || getTodayIsoForTimezone().slice(0, 7)).split("-");
    const y = Number(yStr) || new Date().getFullYear();
    const m = (Number(mStr) || 1) - 1;
    const total = y * 12 + m + Number(deltaMonths || 0);
    const nextY = Math.floor(total / 12);
    const nextM = ((total % 12) + 12) % 12;
    return `${nextY}-${String(nextM + 1).padStart(2, "0")}`;
  }

  function formatThaiMonthYear(ym) {
    const [yStr, mStr] = String(ym || getTodayIsoForTimezone().slice(0, 7)).split("-");
    const y = Number(yStr) || new Date().getFullYear();
    const m = Math.max(1, Math.min(12, Number(mStr) || 1));
    const mod = getExtI18n();
    const monthName =
      mod && typeof mod.formatMonthName === "function"
        ? mod.formatMonthName(m - 1)
        : new Intl.DateTimeFormat(getUiLang() === "en" ? "en-US" : "th-TH", { month: "long" }).format(
            new Date(Date.UTC(2026, m - 1, 1)),
          );
    const displayYear = getUiLang() === "en" ? y : y + 543;
    return `${monthName} ${displayYear}`;
  }

  function formatThaiDateShort(isoDate) {
    const parts = String(isoDate || "").split("-").map(Number);
    if (parts.length !== 3 || !parts[1] || !parts[2]) return isoDate;
    const mod = getExtI18n();
    const shortName =
      mod && typeof mod.formatShortMonth === "function"
        ? mod.formatShortMonth(parts[1] - 1)
        : new Intl.DateTimeFormat(getUiLang() === "en" ? "en-US" : "th-TH", { month: "short" }).format(
            new Date(Date.UTC(2026, parts[1] - 1, 1)),
          );
    return getUiLang() === "en" ? `${shortName} ${parts[2]}`.trim() : `${parts[2]} ${shortName}`.trim();
  }

  function formatDomainDisplay(rawUrl, siteName = "") {
    if (siteName && !/^https?:\/\//i.test(siteName)) {
      return siteName;
    }
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.replace(/^www\./, "");
      const path = parsed.pathname && parsed.pathname !== "/" ? "/..." : "";
      return `${host}${path}`;
    } catch (_err) {
      return rawUrl || pickExtLang("ลิงก์เว็บ", "Web link");
    }
  }

  function normalizeMediaUrlList(rawList, fallbackImageUrl = "") {
    const urls = [];
    const candidates = Array.isArray(rawList) ? rawList : [];
    for (const entry of candidates) {
      let u = "";
      if (typeof entry === "string") {
        u = entry.trim();
      } else if (entry && typeof entry === "object") {
        u = String(entry.media_url || entry.url || entry.thumbnail_url || "").trim();
      }
      if (u && api.isSaveableHttpUrl(u) && !urls.includes(u)) {
        urls.push(u);
      }
      if (urls.length >= 5) break;
    }
    if (!urls.length && fallbackImageUrl && api.isSaveableHttpUrl(fallbackImageUrl)) {
      urls.push(fallbackImageUrl.trim());
    }
    return urls;
  }

  const state = {
    authMode: "login",
    activeViewMode: "save",
    tabDefaultTitle: "",
    autoFilledTitle: "",
    domMeta: null,
    domMetaUrl: "",
    previewMeta: null,
    previewUrl: "",
    lastSavedItemId: null,
    activeTabId: null,
    selectedFolderId: "",
    selectedTags: [],
    allRecentItems: [],
    duplicateCheckItems: [],
    cachedFolders: [],
    cachedTags: [],
    cachedUser: null,
    userTimezone: DEFAULT_USER_TIMEZONE,
    reminder: {
      pickerOpen: false,
      enabled: false,
      presetKey: "none",
      selectedDate: "",
      time: "18:00",
      scheduleType: "once",
      repeatEveryDays: 3,
      viewYearMonth: getTodayIsoForTimezone(DEFAULT_USER_TIMEZONE).slice(0, 7),
    },
  };

  const els = {
    healthBadge: document.getElementById("healthBadge"),
    openWebBtn: document.getElementById("openWebBtn"),
    openMcpBtn: document.getElementById("openMcpBtn"),
    toggleSettingsBtn: document.getElementById("toggleSettingsBtn"),
    settingsPanel: document.getElementById("settingsPanel"),
    submenuAccountRow: document.getElementById("submenuAccountRow"),
    langThBtn: document.getElementById("langThBtn"),
    langEnBtn: document.getElementById("langEnBtn"),
    presetCloudBtn: document.getElementById("presetCloudBtn"),
    presetLocalBtn: document.getElementById("presetLocalBtn"),
    backendUrlInput: document.getElementById("backendUrlInput"),
    saveSettingsBtn: document.getElementById("saveSettingsBtn"),
    feedbackBanner: document.getElementById("feedbackBanner"),

    authView: document.getElementById("authView"),
    webConnectBtn: document.getElementById("webConnectBtn"),
    tabLoginBtn: document.getElementById("tabLoginBtn"),
    tabRegisterBtn: document.getElementById("tabRegisterBtn"),
    authForm: document.getElementById("authForm"),
    displayNameGroup: document.getElementById("displayNameGroup"),
    displayNameInput: document.getElementById("displayNameInput"),
    emailInput: document.getElementById("emailInput"),
    passwordInput: document.getElementById("passwordInput"),
    authSubmitBtn: document.getElementById("authSubmitBtn"),
    tokenLoginInput: document.getElementById("tokenLoginInput"),
    tokenLoginBtn: document.getElementById("tokenLoginBtn"),
    localDemoSection: document.getElementById("localDemoSection"),
    demoLoginBtn: document.getElementById("demoLoginBtn"),

    saverView: document.getElementById("saverView"),
    userLabel: document.getElementById("userLabel"),
    logoutBtn: document.getElementById("logoutBtn"),
    tabSaveBtn: document.getElementById("tabSaveBtn"),
    tabRecentBtn: document.getElementById("tabRecentBtn"),
    recentCount: document.getElementById("recentCount"),
    offlineQueueBar: document.getElementById("offlineQueueBar"),
    offlineQueueCount: document.getElementById("offlineQueueCount"),
    flushQueueBtn: document.getElementById("flushQueueBtn"),

    savePane: document.getElementById("savePane"),
    blockedTabCard: document.getElementById("blockedTabCard"),
    openWebBlockedBtn: document.getElementById("openWebBlockedBtn"),
    toggleUrlEditBtn: document.getElementById("toggleUrlEditBtn"),
    socialFeedWarningCard: document.getElementById("socialFeedWarningCard"),
    socialFeedWarningTitle: document.getElementById("socialFeedWarningTitle"),
    socialFeedWarningText: document.getElementById("socialFeedWarningText"),
    dupLinkWarningCard: document.getElementById("dupLinkWarningCard"),
    dupLinkWarningText: document.getElementById("dupLinkWarningText"),
    urlEditRow: document.getElementById("urlEditRow"),
    previewImage: document.getElementById("previewImage"),
    previewPlaceholder: document.getElementById("previewPlaceholder"),
    previewSourceBadge: document.getElementById("previewSourceBadge"),
    siteNameLabel: document.getElementById("siteNameLabel"),
    urlInput: document.getElementById("urlInput"),
    refreshPreviewBtn: document.getElementById("refreshPreviewBtn"),
    titleInput: document.getElementById("titleInput"),

    saveForm: document.getElementById("saveForm"),
    folderChipWrap: document.getElementById("folderChipWrap"),
    folderSelect: document.getElementById("folderSelect"),
    toggleNewFolderBtn: document.getElementById("toggleNewFolderBtn"),
    newFolderBox: document.getElementById("newFolderBox"),
    newFolderName: document.getElementById("newFolderName"),
    createFolderBtn: document.getElementById("createFolderBtn"),

    toggleTagInputBtn: document.getElementById("toggleTagInputBtn"),
    quickTagRow: document.getElementById("quickTagRow"),
    quickTagInput: document.getElementById("quickTagInput"),
    addQuickTagBtn: document.getElementById("addQuickTagBtn"),
    tagsInput: document.getElementById("tagsInput"),
    tagSuggestions: document.getElementById("tagSuggestions"),
    noteInput: document.getElementById("noteInput"),
    statusSelect: document.getElementById("statusSelect"),

    reminderTriggerBtn: document.getElementById("reminderTriggerBtn"),
    reminderSummaryChip: document.getElementById("reminderSummaryChip"),
    reminderSummaryLabel: document.getElementById("reminderSummaryLabel"),
    clearReminderInlineBtn: document.getElementById("clearReminderInlineBtn"),
    reminderPickerCard: document.getElementById("reminderPickerCard"),
    recurOnceBtn: document.getElementById("recurOnceBtn"),
    recurRepeatBtn: document.getElementById("recurRepeatBtn"),
    repeatStepperGroup: document.getElementById("repeatStepperGroup"),
    repeatDaysMinus: document.getElementById("repeatDaysMinus"),
    repeatDaysValue: document.getElementById("repeatDaysValue"),
    repeatDaysPlus: document.getElementById("repeatDaysPlus"),
    calPrevBtn: document.getElementById("calPrevBtn"),
    calMonthLabel: document.getElementById("calMonthLabel"),
    calNextBtn: document.getElementById("calNextBtn"),
    calDaysGrid: document.getElementById("calDaysGrid"),
    reminderTimeInput: document.getElementById("reminderTimeInput"),

    saveItemBtn: document.getElementById("saveItemBtn"),

    savedResultCard: document.getElementById("savedResultCard"),
    savedTitleLabel: document.getElementById("savedTitleLabel"),
    savedMetaText: document.getElementById("savedMetaText"),
    aiSummarizeBtn: document.getElementById("aiSummarizeBtn"),
    aiSummarizeLabel: document.getElementById("aiSummarizeLabel"),
    aiResultBox: document.getElementById("aiResultBox"),

    recentPane: document.getElementById("recentPane"),
    recentSearchInput: document.getElementById("recentSearchInput"),
    refreshRecentBtn: document.getElementById("refreshRecentBtn"),
    recentList: document.getElementById("recentList"),
  };

  function showBanner(message, type = "info") {
    const tone = type === "error" ? "error" : type === "success" ? "success" : "info";
    els.feedbackBanner.textContent = message;
    els.feedbackBanner.className = `banner ${tone}`;
    els.feedbackBanner.classList.remove("hidden");
  }

  function clearBanner() {
    els.feedbackBanner.classList.add("hidden");
    els.feedbackBanner.textContent = "";
  }

  function getWebAppOrigin() {
    return api.isLocalBackendUrl(els.backendUrlInput.value) ? "http://127.0.0.1:4173" : CLOUD_WEB_URL;
  }

  function openSharelyWeb() {
    chrome.tabs.create({ url: getWebAppOrigin() });
  }

  function openSharelyMcp() {
    chrome.tabs.create({ url: `${getWebAppOrigin()}/?section=mcp` });
  }

  function renderOfflineQueueCount(queue) {
    if (!els.offlineQueueBar) return;
    const len = Array.isArray(queue) ? queue.length : 0;
    if (len > 0) {
      els.offlineQueueCount.textContent = String(len);
      els.offlineQueueBar.classList.remove("hidden");
    } else {
      els.offlineQueueCount.textContent = "0";
      els.offlineQueueBar.classList.add("hidden");
    }
  }

  async function refreshOfflineQueueBanner() {
    const startGen = getSessionGen();
    const queue = await api.getOfflineQueue();
    if (isSessionStale(startGen)) return;
    renderOfflineQueueCount(queue);
  }

  async function updateHealthStatus(overrideUrl) {
    els.healthBadge.textContent = "Sync";
    els.healthBadge.className = "status-pill status-checking";
    try {
      const health = await api.checkHealth(overrideUrl);
      els.healthBadge.textContent = health.storage_mode === "supabase" ? "Online" : "Local";
      els.healthBadge.className = "status-pill status-online";
      return true;
    } catch (_err) {
      els.healthBadge.textContent = "Offline";
      els.healthBadge.className = "status-pill status-offline";
      return false;
    }
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const isRegister = mode === "register";
    els.tabLoginBtn.classList.toggle("active", !isRegister);
    els.tabRegisterBtn.classList.toggle("active", isRegister);
    els.displayNameGroup.classList.toggle("hidden", !isRegister);
    els.authSubmitBtn.textContent = isRegister
      ? pickExtLang("สร้างบัญชีและเข้าสู่ระบบ", "Create account & sign in")
      : pickExtLang("เข้าสู่ระบบ", "Sign in");
    clearBanner();
  }

  function setSaverPaneMode(mode) {
    state.activeViewMode = mode === "recent" ? "recent" : "save";
    const showRecent = state.activeViewMode === "recent";
    els.tabSaveBtn.classList.toggle("active", !showRecent);
    els.tabRecentBtn.classList.toggle("active", showRecent);
    els.savePane.classList.toggle("hidden", showRecent);
    els.recentPane.classList.toggle("hidden", !showRecent);
  }

  function renderPreviewThumbnail(imageUrl, fallbackLetter = "") {
    if (imageUrl && api.isSaveableHttpUrl(imageUrl)) {
      els.previewImage.src = imageUrl;
      els.previewImage.classList.remove("hidden");
      els.previewPlaceholder.classList.add("hidden");
      return;
    }
    els.previewImage.classList.add("hidden");
    els.previewImage.removeAttribute("src");
    els.previewPlaceholder.textContent = (fallbackLetter || "L").charAt(0).toUpperCase();
    els.previewPlaceholder.classList.remove("hidden");
  }

  function syncTagsHiddenInput() {
    if (els.tagsInput) {
      els.tagsInput.value = state.selectedTags.join(", ");
    }
  }

  function parseTagList() {
    return state.selectedTags.slice();
  }

  function syncTagChipSelection() {
    const active = new Set(state.selectedTags.map((t) => t.toLowerCase()));
    for (const chip of els.tagSuggestions.querySelectorAll("[data-tag-name]")) {
      const name = String(chip.dataset.tagName || "").toLowerCase();
      chip.classList.toggle("selected", active.has(name));
    }
    syncTagsHiddenInput();
  }

  function toggleTagChip(tagName) {
    const clean = String(tagName || "").replace(/^#+/, "").trim();
    if (!clean) return;
    const idx = state.selectedTags.findIndex((t) => t.toLowerCase() === clean.toLowerCase());
    if (idx >= 0) {
      state.selectedTags.splice(idx, 1);
    } else {
      state.selectedTags.push(clean);
    }
    syncTagChipSelection();
  }

  function addQuickTagsFromInput() {
    const raw = els.quickTagInput ? els.quickTagInput.value : "";
    const parts = raw
      .split(",")
      .map((t) => t.replace(/^#+/, "").trim())
      .filter(Boolean);
    if (!parts.length) return;

    for (const name of parts) {
      if (!state.selectedTags.some((t) => t.toLowerCase() === name.toLowerCase())) {
        state.selectedTags.push(name);
      }
      if (!state.cachedTags.some((t) => String(t.name || "").toLowerCase() === name.toLowerCase())) {
        state.cachedTags.unshift({ name });
      }
    }
    els.quickTagInput.value = "";
    renderTagChips(state.cachedTags);
  }

  function selectFolder(folderId) {
    state.selectedFolderId = folderId || "";
    if (els.folderSelect) {
      els.folderSelect.value = state.selectedFolderId;
    }
    if (els.folderChipWrap) {
      for (const btn of els.folderChipWrap.querySelectorAll("[data-folder-choice]")) {
        const fid = btn.getAttribute("data-folder-choice") || "";
        btn.classList.toggle("selected", fid === state.selectedFolderId);
      }
    }
  }

  function createFolderSvgIcon() {
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("class", "ext-ico");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svgNs, "path");
    path.setAttribute("d", "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z");
    svg.appendChild(path);
    return svg;
  }

  function localizeExtFolderName(name) {
    const fName = String(name || "");
    if (fName === "ยังไม่จัดหมวด") return pickExtLang("ยังไม่จัดหมวด", "Uncategorized");
    if (fName === "รวมไว้ดูทีหลัง") return pickExtLang("รวมไว้ดูทีหลัง", "Watch Later");
    return fName;
  }

  function renderFoldersDropdown(folders) {
    state.cachedFolders = Array.isArray(folders) ? folders : [];
    const currentId = state.selectedFolderId;
    const validCurrent = currentId && state.cachedFolders.some((f) => f.id === currentId) ? currentId : "";
    state.selectedFolderId = validCurrent;

    if (els.folderSelect) {
      els.folderSelect.innerHTML = `<option value="">${pickExtLang("-- ยังไม่เลือกโฟลเดอร์ --", "-- No folder selected --")}</option>`;
      for (const folder of state.cachedFolders) {
        const opt = document.createElement("option");
        opt.value = folder.id;
        opt.textContent = localizeExtFolderName(folder.name);
        els.folderSelect.appendChild(opt);
      }
      els.folderSelect.value = validCurrent;
    }

    if (!els.folderChipWrap) return;
    for (const oldChip of els.folderChipWrap.querySelectorAll("[data-folder-choice]")) {
      oldChip.remove();
    }

    const createBtn = (label, fid, withFolderIcon = false) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `figma-pill-choice${fid === validCurrent ? " selected" : ""}`;
      btn.setAttribute("data-folder-choice", fid);
      if (withFolderIcon) {
        btn.appendChild(createFolderSvgIcon());
      }
      const span = document.createElement("span");
      span.textContent = label;
      btn.appendChild(span);
      btn.addEventListener("click", () => selectFolder(fid));
      return btn;
    };

    const anchor =
      els.toggleNewFolderBtn && els.toggleNewFolderBtn.parentNode === els.folderChipWrap
        ? els.toggleNewFolderBtn
        : null;
    const insertFolderChip = (btn) => {
      if (anchor) {
        els.folderChipWrap.insertBefore(btn, anchor);
      } else {
        els.folderChipWrap.appendChild(btn);
      }
    };

    insertFolderChip(createBtn(pickExtLang("ไม่ใส่โฟลเดอร์", "No folder"), "", false));
    for (const folder of state.cachedFolders) {
      insertFolderChip(createBtn(localizeExtFolderName(folder.name), folder.id, true));
    }
  }

  function renderTagChips(tags) {
    state.cachedTags = Array.isArray(tags) ? tags : [];
    const mergedNames = [];
    const seen = new Set();
    for (const tag of state.cachedTags) {
      const name = String(tag && tag.name ? tag.name : tag || "").replace(/^#+/, "").trim();
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        mergedNames.push(name);
      }
    }
    for (const sel of state.selectedTags) {
      const clean = String(sel || "").replace(/^#+/, "").trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        mergedNames.push(clean);
      }
    }

    els.tagSuggestions.innerHTML = "";
    if (!mergedNames.length) {
      const hintChip = document.createElement("button");
      hintChip.type = "button";
      hintChip.className = "figma-pill-choice";
      hintChip.textContent = pickExtLang("+ สร้างแท็กแรกของคุณ", "+ Create your first tag");
      hintChip.addEventListener("click", () => {
        if (els.quickTagRow) {
          els.quickTagRow.classList.remove("hidden");
          els.quickTagInput?.focus();
        }
      });
      els.tagSuggestions.appendChild(hintChip);
      syncTagsHiddenInput();
      return;
    }

    for (const name of mergedNames.slice(0, 14)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "figma-pill-choice";
      btn.dataset.tagName = name;
      btn.textContent = `#${name}`;
      btn.addEventListener("click", () => toggleTagChip(name));
      els.tagSuggestions.appendChild(btn);
    }
    syncTagChipSelection();
  }

  function nextWorkflowStatus(current) {
    const order = ["inbox", "todo", "done"];
    const idx = order.indexOf(current);
    return order[(idx + 1) % order.length];
  }

  const DUP_TRACKING_QUERY_PARAMS = new Set([
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "igshid",
    "igsh",
    "si",
    "ref",
    "ref_src",
    "ref_url",
    "yclid",
    "_ga",
    "_gl",
    "spm",
    "is_from_webapp",
    "sender_device",
  ]);

  function normalizeUrlForDuplicateCheck(rawUrl) {
    const cleaned = String(rawUrl || "").trim().split("#")[0];
    if (!cleaned) return "";
    const match = cleaned.match(/^(https?):\/\/([^/?]+)(\/[^?]*)?(?:\?(.*))?$/i);
    if (!match) return cleaned.toLowerCase();
    const scheme = match[1].toLowerCase();
    let authority = match[2].toLowerCase();
    if (scheme === "http" && authority.endsWith(":80")) authority = authority.slice(0, -3);
    else if (scheme === "https" && authority.endsWith(":443")) authority = authority.slice(0, -4);
    const path = (match[3] || "").replace(/\/+$/, "");
    const query = match[4] || "";
    if (!query) return `${scheme}://${authority}${path}`;
    const kept = [];
    for (const kv of query.split("&")) {
      if (!kv) continue;
      const rawKey = kv.split("=", 1)[0];
      let keyLower = rawKey;
      try {
        keyLower = decodeURIComponent(rawKey).trim().toLowerCase();
      } catch (_err) {
        keyLower = rawKey.trim().toLowerCase();
      }
      if (!keyLower || keyLower.startsWith("utm_") || DUP_TRACKING_QUERY_PARAMS.has(keyLower)) continue;
      kept.push(kv);
    }
    if (!kept.length) return `${scheme}://${authority}${path}`;
    kept.sort((a, b) => {
      const ka = a.split("=", 1)[0].toLowerCase();
      const kb = b.split("=", 1)[0].toLowerCase();
      return ka < kb ? -1 : ka > kb ? 1 : a < b ? -1 : a > b ? 1 : 0;
    });
    return `${scheme}://${authority}${path}?${kept.join("&")}`;
  }

  function findDuplicateRecentItems(rawUrl, recentItems = state.duplicateCheckItems) {
    const target = normalizeUrlForDuplicateCheck(rawUrl);
    if (!target || !/^https?:\/\//i.test(target)) return [];
    const matches = [];
    for (const item of recentItems || []) {
      if (!item) continue;
      const itemNorm = normalizeUrlForDuplicateCheck(item.url || "");
      const canonNorm = item.canonical_url ? normalizeUrlForDuplicateCheck(item.canonical_url) : "";
      if (itemNorm === target || (canonNorm && canonNorm === target)) {
        matches.push(item);
      }
    }
    return matches;
  }

  function findDuplicateRecentItem(rawUrl, recentItems = state.duplicateCheckItems) {
    return findDuplicateRecentItems(rawUrl, recentItems)[0] || null;
  }

  function refreshDuplicateWarningUi(rawUrl) {
    if (!els.dupLinkWarningCard || !els.dupLinkWarningText) return;
    const cleanUrl = String(rawUrl || "").trim();
    const localMatches = findDuplicateRecentItems(cleanUrl, state.duplicateCheckItems);
    const previewMatchesPreview = Boolean(state.previewMeta && state.previewUrl === cleanUrl);
    const previewItems = previewMatchesPreview && Array.isArray(state.previewMeta?.existing_items)
      ? state.previewMeta.existing_items
      : [];
    const previewCount = previewMatchesPreview ? Number(state.previewMeta?.existing_count || previewItems.length || 0) : 0;
    const seen = new Map();
    for (const item of [...localMatches, ...previewItems]) {
      if (item && item.id && !seen.has(item.id)) seen.set(item.id, item);
    }
    const totalCount = Math.max(seen.size, localMatches.length, previewCount);
    if (totalCount <= 0) {
      els.dupLinkWarningCard.classList.add("hidden");
      els.dupLinkWarningText.textContent = "";
      return;
    }
    const primary = [...seen.values()][0] || localMatches[0] || previewItems[0] || null;
    const matchedFolder = (state.cachedFolders || []).find((f) => f && f.id === primary?.folder_id);
    const rawFolderName = primary?.folder_name || matchedFolder?.name || "";
    const defaultWatchLater = pickExtLang("รวมไว้ดูทีหลัง", "Watch Later");
    const folderLabel =
      rawFolderName === "ยังไม่จัดหมวด" || rawFolderName === "รวมไว้ดูทีหลัง"
        ? defaultWatchLater
        : rawFolderName || defaultWatchLater;
    const titleLabel = String(primary?.title || primary?.url || cleanUrl || "").trim();
    els.dupLinkWarningText.textContent = titleLabel
      ? pickExtLang(
          `พบในคลังแล้ว ${totalCount} รายการ (${titleLabel} · ${folderLabel}) — หากบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน`,
          `Already saved ${totalCount} time(s) (${titleLabel} · ${folderLabel}) — saving again will create a separate item`
        )
      : pickExtLang(
          `พบในคลังแล้ว ${totalCount} รายการ — หากบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน`,
          `Already saved ${totalCount} time(s) — saving again will create a separate item`
        );
    els.dupLinkWarningCard.classList.remove("hidden");
  }

  function renderRecentItems(items, { updateDupIndex = true } = {}) {
    state.allRecentItems = Array.isArray(items) ? items : [];
    if (updateDupIndex) {
      state.duplicateCheckItems = state.allRecentItems;
    }
    els.recentCount.textContent = String(state.allRecentItems.length);
    if (els.urlInput && (!els.savedResultCard || els.savedResultCard.classList.contains("hidden"))) {
      refreshDuplicateWarningUi(els.urlInput.value);
    }
    els.recentList.innerHTML = "";
    if (!state.allRecentItems.length) {
      const empty = document.createElement("p");
      empty.className = "hint";
      empty.textContent = pickExtLang(
        "ยังไม่มีลิงก์ที่บันทึกไว้ — ลองกดบันทึกลิงก์แรกด้านบนได้เลย",
        "No saved links yet — save your first link above"
      );
      els.recentList.appendChild(empty);
      return;
    }

    for (const item of state.allRecentItems) {
      const card = document.createElement("div");
      card.className = "recent-item";

      const titleLink = document.createElement("a");
      titleLink.className = "recent-title";
      titleLink.textContent = item.title || item.url;
      titleLink.href = api.isSaveableHttpUrl(item.url) ? item.url : "#";
      titleLink.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (api.isSaveableHttpUrl(item.url)) {
          chrome.tabs.create({ url: item.url });
        }
      });

      const metaRow = document.createElement("div");
      metaRow.className = "recent-meta-row";

      const sub = document.createElement("span");
      sub.textContent = `${item.platform || "web"} · ${formatDomainDisplay(item.url, item.site_name || "")}`;

      const statusBtn = document.createElement("button");
      statusBtn.type = "button";
      statusBtn.className = "recent-status-btn";
      const curStatus = item.status || "inbox";
      statusBtn.textContent = getStatusLabel(curStatus);
      statusBtn.addEventListener("click", async () => {
        const startGen = getSessionGen();
        const startSess = await api.getSessionState();
        if (isSessionStale(startGen) || !startSess.accessToken) return;
        const next = nextWorkflowStatus(item.status || "inbox");
        statusBtn.disabled = true;
        try {
          await api.updateItemStatus(item.id, next);
          if (isSessionStale(startGen)) return;
          item.status = next;
          statusBtn.textContent = getStatusLabel(next);
        } catch (err) {
          if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) return;
          showBanner(pickExtLang(`เปลี่ยนสถานะไม่สำเร็จ: ${err.message}`, `Failed to update status: ${err.message}`), "error");
        } finally {
          statusBtn.disabled = false;
        }
      });

      metaRow.appendChild(sub);
      metaRow.appendChild(statusBtn);

      const actions = document.createElement("div");
      actions.className = "recent-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn-chip";
      copyBtn.textContent = pickExtLang("คัดลอกลิงก์", "Copy URL");
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(item.url || "");
          copyBtn.textContent = pickExtLang("คัดลอกแล้ว", "Copied");
          setTimeout(() => {
            copyBtn.textContent = pickExtLang("คัดลอกลิงก์", "Copy URL");
          }, 1500);
        } catch (_err) {
          showBanner(pickExtLang("ไม่สามารถคัดลอก URL ได้", "Could not copy URL"), "error");
        }
      });

      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn-chip";
      openBtn.textContent = pickExtLang("เปิดดู ↗", "Open ↗");
      openBtn.addEventListener("click", () => {
        chrome.tabs.create({ url: `${getWebAppOrigin()}/?item=${encodeURIComponent(item.id)}` });
      });

      actions.appendChild(copyBtn);
      actions.appendChild(openBtn);
      card.appendChild(titleLink);
      card.appendChild(metaRow);
      card.appendChild(actions);
      els.recentList.appendChild(card);
    }
  }

  function renderReminderPicker() {
    const r = state.reminder;
    const hasActive = Boolean(r.enabled && r.selectedDate);
    if (els.reminderPickerCard) {
      els.reminderPickerCard.classList.toggle("hidden", !r.pickerOpen);
    }
    if (els.reminderTriggerBtn) {
      els.reminderTriggerBtn.classList.toggle("active", hasActive || r.pickerOpen);
    }
    if (els.reminderSummaryChip) {
      els.reminderSummaryChip.classList.toggle("hidden", !hasActive);
    }
    if (els.reminderSummaryLabel) {
      if (!hasActive) {
        els.reminderSummaryLabel.textContent = pickExtLang("ไม่ตั้งเตือน", "No reminder");
      } else if (r.scheduleType === "every_n_days") {
        els.reminderSummaryLabel.textContent = pickExtLang(
          `ซ้ำทุก ${r.repeatEveryDays} วัน · ${r.time}`,
          `Every ${r.repeatEveryDays} days · ${r.time}`
        );
      } else {
        els.reminderSummaryLabel.textContent = `${formatThaiDateShort(r.selectedDate)} · ${r.time}`;
      }
    }

    for (const chip of document.querySelectorAll("[data-rem-preset]")) {
      const key = chip.getAttribute("data-rem-preset");
      const active = r.enabled ? r.presetKey === key : key === "none";
      chip.classList.toggle("active", active);
    }

    if (els.recurOnceBtn && els.recurRepeatBtn && els.repeatStepperGroup) {
      const isRepeat = r.scheduleType === "every_n_days";
      els.recurOnceBtn.classList.toggle("active", !isRepeat);
      els.recurRepeatBtn.classList.toggle("active", isRepeat);
      els.repeatStepperGroup.classList.toggle("hidden", !isRepeat);
      if (els.repeatDaysValue) {
        els.repeatDaysValue.textContent = pickExtLang(`${r.repeatEveryDays} วัน`, `${r.repeatEveryDays}d`);
      }
    }

    if (els.reminderTimeInput && els.reminderTimeInput.value !== r.time) {
      els.reminderTimeInput.value = r.time;
    }

    if (els.calMonthLabel) {
      els.calMonthLabel.textContent = formatThaiMonthYear(r.viewYearMonth);
    }
    if (!els.calDaysGrid) return;

    const todayIso = getTodayIsoForTimezone();
    const [yStr, mStr] = r.viewYearMonth.split("-");
    const year = Number(yStr) || new Date().getFullYear();
    const month = Math.max(1, Math.min(12, Number(mStr) || 1));
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const leadingEmpty = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();

    els.calDaysGrid.innerHTML = "";
    for (let i = 0; i < leadingEmpty; i += 1) {
      const emptyEl = document.createElement("span");
      emptyEl.className = "cal-day empty";
      els.calDaysGrid.appendChild(emptyEl);
    }
    for (let day = 1; day <= daysInMonth; day += 1) {
      const isoDate = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const isPast = isoDate < todayIso;
      const isToday = isoDate === todayIso;
      const isSelected = r.enabled && r.selectedDate === isoDate;

      const dayBtn = document.createElement("button");
      dayBtn.type = "button";
      dayBtn.className = "cal-day";
      if (isToday) dayBtn.classList.add("is-today");
      if (isSelected) dayBtn.classList.add("selected");
      dayBtn.textContent = String(day);
      dayBtn.disabled = isPast;
      dayBtn.dataset.calDate = isoDate;
      dayBtn.addEventListener("click", () => {
        r.enabled = true;
        r.presetKey = "custom";
        r.selectedDate = isoDate;
        renderReminderPicker();
      });
      els.calDaysGrid.appendChild(dayBtn);
    }
  }

  function applyReminderPreset(presetKey) {
    const r = state.reminder;
    const todayIso = getTodayIsoForTimezone();
    if (presetKey === "none") {
      r.enabled = false;
      r.presetKey = "none";
      r.selectedDate = "";
    } else if (presetKey === "today_18") {
      r.enabled = true;
      r.presetKey = "today_18";
      r.selectedDate = todayIso;
      r.time = "18:00";
      r.viewYearMonth = todayIso.slice(0, 7);
    } else if (presetKey === "tomorrow_9") {
      const tmIso = addDaysToIso(todayIso, 1);
      r.enabled = true;
      r.presetKey = "tomorrow_9";
      r.selectedDate = tmIso;
      r.time = "09:00";
      r.viewYearMonth = tmIso.slice(0, 7);
    } else if (presetKey === "in_3_days") {
      const d3Iso = addDaysToIso(todayIso, 3);
      r.enabled = true;
      r.presetKey = "in_3_days";
      r.selectedDate = d3Iso;
      r.time = "20:00";
      r.viewYearMonth = d3Iso.slice(0, 7);
    }
    renderReminderPicker();
  }

  function getTimezoneOffsetIso(timeZone, refDate = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone || "Asia/Bangkok",
        timeZoneName: "shortOffset",
      }).formatToParts(refDate);
      const tzToken = parts.find((p) => p.type === "timeZoneName")?.value || "";
      if (tzToken === "GMT" || tzToken === "UTC") return "+00:00";
      const match = /^GMT([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(tzToken);
      if (match) {
        return `${match[1]}${match[2].padStart(2, "0")}:${(match[3] || "00").padStart(2, "0")}`;
      }
    } catch (_err) {
      // Fall back to +07:00
    }
    return "+07:00";
  }

  function buildReminderPayload() {
    const r = state.reminder;
    if (!r.enabled || !r.selectedDate) return undefined;

    const [hhRaw, mmRaw] = String(r.time || "18:00").split(":");
    const parsedHh = Number.parseInt(hhRaw, 10);
    const parsedMm = Number.parseInt(mmRaw, 10);
    const hh = String(Math.max(0, Math.min(23, Number.isFinite(parsedHh) ? parsedHh : 18))).padStart(2, "0");
    const mm = String(Math.max(0, Math.min(59, Number.isFinite(parsedMm) ? parsedMm : 0))).padStart(2, "0");
    const probeUtc = new Date(`${r.selectedDate}T${hh}:${mm}:00Z`);
    const safeProbe = Number.isNaN(probeUtc.getTime()) ? new Date() : probeUtc;
    const initialOffset = getTimezoneOffsetIso(state.userTimezone, safeProbe);
    const initialInstant = new Date(`${r.selectedDate}T${hh}:${mm}:00${initialOffset}`);
    const offsetIso = getTimezoneOffsetIso(
      state.userTimezone,
      Number.isNaN(initialInstant.getTime()) ? safeProbe : initialInstant,
    );
    const isoWithOffset = `${r.selectedDate}T${hh}:${mm}:00${offsetIso}`;
    const remindAtDate = new Date(isoWithOffset);
    if (Number.isNaN(remindAtDate.getTime())) {
      throw new Error(pickExtLang("รูปแบบวันเวลาที่ต้องการแจ้งเตือนไม่ถูกต้อง", "Invalid reminder date/time format"));
    }

    if (r.scheduleType === "every_n_days") {
      return {
        schedule_type: "every_n_days",
        repeat_every_days: Math.max(1, Math.min(365, Number(r.repeatEveryDays) || 3)),
        remind_time: `${hh}:${mm}:00`,
        remind_at: remindAtDate.toISOString(),
        timezone: state.userTimezone,
        title_snapshot: els.titleInput.value.trim() || undefined,
      };
    }

    return {
      schedule_type: "once",
      remind_at: remindAtDate.toISOString(),
      timezone: state.userTimezone,
      title_snapshot: els.titleInput.value.trim() || undefined,
    };
  }

  async function refreshRecentList(search = "") {
    const startGen = getSessionGen();
    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) {
      return;
    }
    try {
      const itemsRes = await api.fetchRecentItems({ search, limit: 100 });
      if (isSessionStale(startGen)) {
        return;
      }
      const items = itemsRes.items || [];
      renderRecentItems(items, { updateDupIndex: !search });
      if (!search) {
        api.setWorkspaceCache({
          folders: state.cachedFolders,
          tags: state.cachedTags,
          recentItems: items,
          user: state.cachedUser,
        }).catch(() => {});
      }
    } catch (err) {
      if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) {
        return;
      }
      showBanner(pickExtLang(`โหลดรายการล่าสุดไม่สำเร็จ: ${err.message}`, `Failed to load recent items: ${err.message}`), "error");
    }
  }

  function applyWorkspaceSnapshot(ws, fallbackDisplay = pickExtLang("บัญชี Sherlink", "Sherlink Account")) {
    const folders = Array.isArray(ws && ws.folders) ? ws.folders : [];
    const tags = Array.isArray(ws && ws.tags) ? ws.tags : [];
    const items = Array.isArray(ws && ws.items) ? ws.items : [];
    const profile = (ws && (ws.user || ws.profile)) || ws || {};
    state.cachedUser = profile;
    state.userTimezone = resolveValidTimezone(
      extractProfileTimezone(profile, ws && ws.profile),
      DEFAULT_USER_TIMEZONE,
    );
    if (!state.reminder.selectedDate) {
      state.reminder.viewYearMonth = getTodayIsoForTimezone().slice(0, 7);
    }
    renderReminderPicker();

    renderFoldersDropdown(folders);
    renderTagChips(tags);
    renderRecentItems(items);

    const name = profile.display_name || profile.email || fallbackDisplay;
    const quotaLeft =
      ws && ws.ai_quota && typeof ws.ai_quota.remaining === "number"
        ? pickExtLang(` · AI เหลือ ${ws.ai_quota.remaining}`, ` · ${ws.ai_quota.remaining} AI left`)
        : "";
    if (els.userLabel) {
      els.userLabel.textContent = `${name}${quotaLeft}`;
    }

    void api.setWorkspaceCache({
      folders,
      tags,
      recentItems: items,
      user: profile,
    });
  }

  function shouldOverwritePopupTitle(currentTitle, nextTitle, url, forceRefresh = false) {
    if (!nextTitle) return false;
    const isNextGeneric =
      typeof api.isGenericPlatformTitle === "function" && api.isGenericPlatformTitle(nextTitle, url);
    if (isNextGeneric) return false;
    if (forceRefresh || !currentTitle) return true;
    if (typeof api.isGenericPlatformTitle === "function" && api.isGenericPlatformTitle(currentTitle, url)) {
      return true;
    }
    return Boolean(
      (state.tabDefaultTitle && currentTitle === state.tabDefaultTitle) ||
        (state.autoFilledTitle && currentTitle === state.autoFilledTitle)
    );
  }

  function resetPreviewMetadata() {
    state.previewMeta = null;
    state.previewUrl = "";
    state.domMeta = null;
    state.domMetaUrl = "";
    if (els.previewSourceBadge) els.previewSourceBadge.textContent = "";
    renderPreviewThumbnail("", els.siteNameLabel ? els.siteNameLabel.textContent : "L");
  }

  async function fetchPreviewForUrl(targetUrl, forceRefresh = false) {
    if (!api.isSaveableHttpUrl(targetUrl)) return;
    const startGen = getSessionGen();
    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) return;
    if (els.previewSourceBadge) els.previewSourceBadge.textContent = pickExtLang("กำลังพรีวิว...", "Previewing...");
    try {
      const preview = await api.apiRequest("/api/preview", {
        method: "POST",
        body: { url: targetUrl, force_refresh: forceRefresh },
      });
      if (isSessionStale(startGen)) return;
      if (els.urlInput.value.trim() !== targetUrl) return;
      state.previewMeta = preview;
      state.previewUrl = targetUrl;
      refreshDuplicateWarningUi(targetUrl);
      if (els.previewSourceBadge) {
        els.previewSourceBadge.textContent = preview.cached
          ? pickExtLang("แคช", "Cached")
          : pickExtLang("พร้อม", "Ready");
      }

      if (shouldOverwritePopupTitle(els.titleInput.value.trim(), preview.title, targetUrl, forceRefresh)) {
        els.titleInput.value = preview.title;
        state.tabDefaultTitle = "";
        state.autoFilledTitle = preview.title;
      }
      els.siteNameLabel.textContent = formatDomainDisplay(targetUrl, preview.site_name || "");

      const mediaUrls = normalizeMediaUrlList(
        preview.media_items,
        preview.image_url || preview.thumbnail_url || ""
      );
      const thumb = preview.image_url || preview.thumbnail_url || mediaUrls[0] || "";
      if (thumb) {
        renderPreviewThumbnail(thumb, preview.site_name || targetUrl);
      }
    } catch (err) {
      if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) {
        return;
      }
      if (els.urlInput.value.trim() === targetUrl && els.previewSourceBadge) {
        els.previewSourceBadge.textContent = "";
      }
    }
  }

  async function checkDomAssistPermissionPassive(url) {
    if (typeof chrome === "undefined" || !chrome.scripting || typeof chrome.scripting.executeScript !== "function") {
      return false;
    }
    if (!chrome.permissions || typeof chrome.permissions.contains !== "function") return true;
    try {
      const originPattern = new URL(url).origin + "/*";
      const granted = await chrome.permissions.contains({ origins: [originPattern] });
      if (granted) return true;
    } catch (_err) {
      return false;
    }
    // MV3 activeTab grants temporary script access to the active tab while the popup is open.
    return api.isSaveableHttpUrl(url);
  }

  function applySocialLinkWarningUi(warn, { autoExpand = false, clearInput = false } = {}) {
    if (warn) {
      if (els.socialFeedWarningTitle) {
        els.socialFeedWarningTitle.textContent = pickExtLang(
          `กรุณาใส่ลิงก์แชร์ของโพสต์ (${warn.platform})`,
          `Please paste the post share link (${warn.platform})`
        );
      }
      if (els.socialFeedWarningText) {
        els.socialFeedWarningText.textContent = warn.message;
      }
      if (els.socialFeedWarningCard) {
        els.socialFeedWarningCard.classList.remove("hidden");
      }
      if (autoExpand && els.urlEditRow) {
        els.urlEditRow.classList.remove("hidden");
      }
      if (clearInput && els.urlInput) {
        els.urlInput.value = "";
      }
      if (els.urlInput) {
        els.urlInput.placeholder = pickExtLang(`วางลิงก์แชร์ของโพสต์ เช่น ${warn.example}`, `Paste share link e.g. ${warn.example}`);
      }
      if (els.saveItemBtn) {
        els.saveItemBtn.disabled = true;
        els.saveItemBtn.textContent = pickExtLang("กรุณาวางลิงก์แชร์ของโพสต์ก่อนบันทึก", "Paste post share link before saving");
      }
      return true;
    }

    if (els.socialFeedWarningCard) {
      els.socialFeedWarningCard.classList.add("hidden");
    }
    if (els.urlInput) {
      els.urlInput.placeholder = "https://...";
    }
    if (els.saveItemBtn) {
      els.saveItemBtn.disabled = false;
      els.saveItemBtn.textContent = pickExtLang("บันทึก", "Save");
    }
    return false;
  }

  function populateFromTabSync(tab) {
    if (!tab || !tab.url) return null;
    const rawUrl = tab.url.trim();
    const saveable = api.isSaveableHttpUrl(rawUrl);
    els.blockedTabCard.classList.toggle("hidden", saveable);
    if (!saveable) {
      applySocialLinkWarningUi(null);
      els.urlInput.value = "";
      els.titleInput.value = "";
      els.siteNameLabel.textContent = tab.title || pickExtLang("แท็บระบบเบราว์เซอร์", "Browser system tab");
      if (els.urlEditRow) els.urlEditRow.classList.remove("hidden");
      renderPreviewThumbnail("", "L");
      refreshDuplicateWarningUi("");
      return null;
    }

    const socialWarn =
      typeof api.getSocialPostLinkWarning === "function" ? api.getSocialPostLinkWarning(rawUrl) : null;
    if (socialWarn) {
      state.activeTabId = tab.id || null;
      applySocialLinkWarningUi(socialWarn, { autoExpand: true, clearInput: true });
      els.titleInput.value = "";
      els.siteNameLabel.textContent = pickExtLang(
        `${socialWarn.platform} · รอวางลิงก์แชร์ของโพสต์`,
        `${socialWarn.platform} · Waiting for post share link`
      );
      renderPreviewThumbnail(tab.favIconUrl || "", socialWarn.platform);
      refreshDuplicateWarningUi("");
      return null;
    }

    applySocialLinkWarningUi(null);
    state.activeTabId = tab.id || null;
    els.urlInput.value = rawUrl;
    refreshDuplicateWarningUi(rawUrl);
    const rawTabTitle = (tab.title || "").trim();
    const isTabGeneric =
      typeof api.isGenericPlatformTitle === "function" && api.isGenericPlatformTitle(rawTabTitle, rawUrl);
    state.tabDefaultTitle = isTabGeneric ? "" : rawTabTitle;
    state.autoFilledTitle = state.tabDefaultTitle;
    els.titleInput.value = isTabGeneric ? "" : rawTabTitle;
    const domain = formatDomainDisplay(rawUrl);
    els.siteNameLabel.textContent = domain;
    renderPreviewThumbnail(tab.favIconUrl || "", domain);
    return rawUrl;
  }

  async function enrichActiveTabAsync(tab, rawUrl) {
    if (!rawUrl) return;
    if (tab && tab.id && (await checkDomAssistPermissionPassive(rawUrl))) {
      try {
        const domMeta = await api.runDomAssist(tab.id);
        if (els.urlInput.value.trim() !== rawUrl) return;
        state.domMeta = domMeta;
        state.domMetaUrl = rawUrl;
        if (domMeta) {
          if (shouldOverwritePopupTitle(els.titleInput.value.trim(), domMeta.title, rawUrl, false)) {
            els.titleInput.value = domMeta.title;
            state.autoFilledTitle = domMeta.title;
          }
          if (domMeta.site_name) {
            els.siteNameLabel.textContent = formatDomainDisplay(rawUrl, domMeta.site_name);
          }
          if (domMeta.selected_text && !els.noteInput.value) {
            els.noteInput.value = domMeta.selected_text;
          }
          const domThumbs = normalizeMediaUrlList(domMeta.media_items);
          if (domThumbs[0]) {
            renderPreviewThumbnail(domThumbs[0], els.siteNameLabel.textContent);
          }
        }
      } catch (_err) {
        // Best effort only
      }
    }
    await fetchPreviewForUrl(rawUrl, false);
  }

  async function populateActiveTab() {
    if (!chrome.tabs || typeof chrome.tabs.query !== "function") return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const rawUrl = populateFromTabSync(tab);
    if (rawUrl) {
      void enrichActiveTabAsync(tab, rawUrl);
    }
  }

  async function syncWorkspaceBackground(fallbackDisplay) {
    const startGen = getSessionGen();
    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) {
      return;
    }
    try {
      const ws = await api.fetchWorkspace({ limit: 100 });
      if (isSessionStale(startGen)) {
        return;
      }
      applyWorkspaceSnapshot(ws, fallbackDisplay);
    } catch (err) {
      if (err && err.aborted) {
        return;
      }
      if (err && err.status === 401 && !err.transient) {
        await handleExpiredSessionAfter401(startSess.accessToken);
        return;
      }
      if (isSessionStale(startGen, err)) {
        return;
      }
      showBanner(
        pickExtLang(
          `ซิงก์ข้อมูลพื้นหลังไม่สำเร็จ (${err.message}) — บันทึกลิงก์ได้ทันทีหรือเข้าคิวออฟไลน์`,
          `Background sync failed (${err.message}) — you can still save immediately or queue offline`
        ),
        "error"
      );
    }
  }

  function enterSaverView(preloadedSession = null, preloadedCache = null, preloadedTab = null) {
    els.authView.classList.add("hidden");
    els.saverView.classList.remove("hidden");
    if (els.submenuAccountRow) els.submenuAccountRow.classList.remove("hidden");
    setSaverPaneMode("save");

    const session = preloadedSession || { user: null };
    const rawCache = preloadedCache || { folders: [], tags: [], recentItems: [], user: null };
    const sessionUid = String((session.user && session.user.id) || "").trim();
    const cacheUid = String((rawCache.user && rawCache.user.id) || "").trim();
    const cache =
      sessionUid && cacheUid && cacheUid !== sessionUid
        ? { folders: [], tags: [], recentItems: [], user: null }
        : rawCache;
    const cachedUser = session.user || cache.user;
    state.cachedUser = cachedUser;
    state.userTimezone = resolveValidTimezone(
      extractProfileTimezone(cachedUser, cache.user),
      DEFAULT_USER_TIMEZONE,
    );
    if (!state.reminder.selectedDate) {
      state.reminder.viewYearMonth = getTodayIsoForTimezone().slice(0, 7);
    }
    renderReminderPicker();
    const userDisplay = (cachedUser && (cachedUser.display_name || cachedUser.email)) || pickExtLang("บัญชี Sherlink", "Sherlink Account");
    if (els.userLabel) {
      els.userLabel.textContent = `${userDisplay}`;
    }

    renderFoldersDropdown(cache.folders || []);
    renderTagChips(cache.tags || []);
    renderRecentItems(cache.recentItems || []);

    if (preloadedTab && preloadedTab.url) {
      const rawUrl = populateFromTabSync(preloadedTab);
      if (rawUrl) {
        void enrichActiveTabAsync(preloadedTab, rawUrl);
      }
    } else {
      void populateActiveTab();
    }

    void refreshOfflineQueueBanner();
    void syncWorkspaceBackground(userDisplay);
  }

  function resetSaverMemoryAndInputs() {
    state.selectedFolderId = "";
    state.selectedTags = [];
    state.cachedFolders = [];
    state.cachedTags = [];
    state.allRecentItems = [];
    state.duplicateCheckItems = [];
    state.cachedUser = null;
    state.userTimezone = DEFAULT_USER_TIMEZONE;
    state.lastSavedItemId = null;
    state.previewMeta = null;
    state.previewUrl = "";
    state.domMeta = null;
    state.domMetaUrl = "";
    state.reminder = {
      pickerOpen: false,
      enabled: false,
      presetKey: "none",
      selectedDate: "",
      time: "18:00",
      scheduleType: "once",
      repeatEveryDays: 3,
      viewYearMonth: getTodayIsoForTimezone(DEFAULT_USER_TIMEZONE).slice(0, 7),
    };
    if (els.noteInput) els.noteInput.value = "";
    if (els.tagsInput) els.tagsInput.value = "";
    if (els.quickTagInput) els.quickTagInput.value = "";
    if (els.recentSearchInput) els.recentSearchInput.value = "";
    if (els.userLabel) els.userLabel.textContent = "";
    if (els.folderChipWrap) {
      for (const oldChip of els.folderChipWrap.querySelectorAll("[data-folder-choice]")) {
        oldChip.remove();
      }
    }
    if (els.tagSuggestions) els.tagSuggestions.innerHTML = "";
    if (els.recentList) els.recentList.innerHTML = "";
    if (els.recentCount) els.recentCount.textContent = "0";
    if (els.previewSourceBadge) els.previewSourceBadge.textContent = "";
    if (els.offlineQueueBar) els.offlineQueueBar.classList.add("hidden");
    if (els.reminderPickerCard) els.reminderPickerCard.classList.add("hidden");
    if (els.socialFeedWarningCard) els.socialFeedWarningCard.classList.add("hidden");
    if (els.dupLinkWarningCard) els.dupLinkWarningCard.classList.add("hidden");
    if (els.dupLinkWarningText) els.dupLinkWarningText.textContent = "";
    if (els.feedbackBanner) els.feedbackBanner.classList.add("hidden");
  }

  function enterAuthView() {
    resetSaverMemoryAndInputs();
    els.saverView.classList.add("hidden");
    els.authView.classList.remove("hidden");
    els.savedResultCard.classList.add("hidden");
    if (els.submenuAccountRow) els.submenuAccountRow.classList.add("hidden");
  }

  async function handleWebConnect() {
    clearBanner();
    els.webConnectBtn.disabled = true;
    try {
      const tabs = await chrome.tabs.query({
        url: [
          "https://just-save-it-web.onrender.com/*",
          "http://localhost:4173/*",
          "http://127.0.0.1:4173/*",
          "http://localhost:3000/*",
        ],
      });
      if (!tabs.length) {
        openSharelyWeb();
        showBanner(
          pickExtLang(
            "เปิดเว็บ Sherlink แล้ว — กรุณาล็อกอินในเว็บแล้วกด 'เชื่อมต่อจากหน้าเว็บ Sherlink' อีกครั้ง",
            "Opened Sherlink Web — sign in there and click 'Connect from Sherlink Web' again"
          ),
          "info"
        );
        return;
      }
      for (const tab of tabs) {
        try {
          const res = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: () => {
              const sessionRaw = localStorage.getItem("sharely_auth_session_v1");
              if (sessionRaw) {
                try {
                  const sessionParsed = JSON.parse(sessionRaw);
                  if (sessionParsed?.accessToken) {
                    return {
                      accessToken: sessionParsed.accessToken,
                      apiBaseUrl: sessionParsed.apiBaseUrl || "",
                    };
                  }
                } catch (_err) {
                  // Continue
                }
              }
              const legacyRaw =
                localStorage.getItem("sharely_testbed_state_v1") ||
                localStorage.getItem("sharely_test_state_v1");
              if (!legacyRaw) return null;
              const parsed = JSON.parse(legacyRaw);
              return {
                accessToken: parsed?.api?.bearerToken || "",
                apiBaseUrl: parsed?.api?.baseUrl || "",
              };
            },
          });
          const data = res && res[0] && res[0].result;
          if (data && data.accessToken) {
            let profile = null;
            try {
              profile = await api.mintExtensionSessionFromAccessToken(
                data.accessToken,
                data.apiBaseUrl || ""
              );
            } catch (mintErr) {
              if (mintErr && (mintErr.transient || mintErr.status === 503 || mintErr.status === 0)) {
                showBanner(
                  pickExtLang("เซิร์ฟเวอร์ Auth ไม่ตอบสนองชั่วคราว — กรุณาลองกดเชื่อมต่ออีกครั้ง", "Auth server temporarily unavailable — please try connecting again"),
                  "error"
                );
                return;
              }
              if (mintErr && (mintErr.status === 404 || mintErr.status === 405)) {
                profile = await api.loginWithAccessToken(data.accessToken, "", data.apiBaseUrl || "");
              } else {
                throw mintErr;
              }
            }
            const nextSession = await api.getSessionState();
            els.backendUrlInput.value = nextSession.backendUrl;
            enterSaverView({ user: profile }, await api.getWorkspaceCache(), null);
            showBanner(pickExtLang("เชื่อมต่อบัญชีจากหน้าเว็บ Sherlink สำเร็จแล้ว!", "Connected account from Sherlink Web!"), "success");
            return;
          }
        } catch (err) {
          if (err && err.aborted) {
            showBanner(err.message || pickExtLang("สลับบัญชีหรือออกจากระบบระหว่างเชื่อมต่อ", "Account switched or signed out during connection"), "error");
            return;
          }
          // Next tab
        }
      }
      showBanner(
        pickExtLang(
          "พบแท็บ Sherlink แต่ยังไม่ได้เข้าสู่ระบบ — กรุณาล็อกอินในหน้าเว็บก่อน แล้วลองอีกครั้ง",
          "Found a Sherlink tab, but you are not signed in — please sign in on the web first and retry"
        ),
        "error"
      );
    } finally {
      els.webConnectBtn.disabled = false;
    }
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    clearBanner();
    const email = els.emailInput.value.trim();
    const password = els.passwordInput.value;
    const isRegister = state.authMode === "register";

    els.authSubmitBtn.disabled = true;
    const authEpoch = typeof api.beginAuthLogin === "function" ? api.beginAuthLogin() : {};
    try {
      const path = isRegister ? "/api/auth/register" : "/api/auth/login";
      const body = isRegister
        ? {
            email,
            password,
            display_name: els.displayNameInput.value.trim() || undefined,
          }
        : { email, password };

      const authResp = await api.apiRequest(path, {
        method: "POST",
        auth: false,
        body,
      });
      const saved = await api.saveAuthSession(authResp, authEpoch);
      if (!saved) {
        showBanner(pickExtLang("สลับบัญชีหรือออกจากระบบระหว่างเข้าสู่ระบบ กรุณาลองอีกครั้ง", "Account switched or signed out during login. Please try again."), "error");
        return;
      }
      enterSaverView({ user: authResp.user }, await api.getWorkspaceCache(), null);
    } catch (err) {
      showBanner(err.message || pickExtLang("ไม่สามารถเข้าสู่ระบบได้", "Unable to sign in"), "error");
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  }

  function syncLocalDemoVisibility(backendUrl) {
    if (!els.localDemoSection) return;
    els.localDemoSection.classList.toggle("hidden", !api.isLocalBackendUrl(backendUrl));
  }

  async function handleDemoLogin() {
    clearBanner();
    if (!api.isLocalBackendUrl(els.backendUrlInput.value)) {
      showBanner(pickExtLang("บัญชีทดสอบใช้ได้เฉพาะโหมด Local Dev (localhost/127.0.0.1) เท่านั้น", "Demo account is only available in Local Dev mode (localhost/127.0.0.1)"), "error");
      return;
    }
    els.demoLoginBtn.disabled = true;
    const authEpoch = typeof api.beginAuthLogin === "function" ? api.beginAuthLogin() : {};
    try {
      const authResp = await api.apiRequest("/api/auth/login", {
        method: "POST",
        auth: false,
        body: { email: "may@example.com", password: "password123" },
      });
      const saved = await api.saveAuthSession(authResp, authEpoch);
      if (!saved) {
        showBanner(pickExtLang("สลับบัญชีหรือออกจากระบบระหว่างเข้าสู่ระบบ กรุณาลองอีกครั้ง", "Account switched or signed out during login. Please try again."), "error");
        return;
      }
      enterSaverView({ user: authResp.user }, await api.getWorkspaceCache(), null);
    } catch (err) {
      showBanner(
        pickExtLang(
          `เข้าสู่ระบบบัญชีทดสอบไม่สำเร็จ (${err.message}) — ตรวจสอบว่า Backend รันอยู่ที่ ${els.backendUrlInput.value}`,
          `Demo sign-in failed (${err.message}) — check that Backend is running at ${els.backendUrlInput.value}`
        ),
        "error"
      );
    } finally {
      els.demoLoginBtn.disabled = false;
    }
  }

  async function handleTokenLogin() {
    clearBanner();
    const rawToken = els.tokenLoginInput ? els.tokenLoginInput.value.trim() : "";
    if (!rawToken) {
      showBanner(pickExtLang("กรุณาวาง Web Access Token จากหน้าโปรไฟล์", "Please paste a Web Access Token from your Profile page"), "error");
      return;
    }
    els.tokenLoginBtn.disabled = true;
    try {
      let profile = null;
      let accessOnlyFallback = false;
      try {
        profile = await api.mintExtensionSessionFromAccessToken(rawToken);
      } catch (mintErr) {
        if (mintErr && (mintErr.status === 404 || mintErr.status === 405)) {
          profile = await api.loginWithAccessToken(rawToken, "");
          accessOnlyFallback = true;
        } else {
          throw mintErr;
        }
      }
      els.tokenLoginInput.value = "";
      enterSaverView({ user: profile }, await api.getWorkspaceCache(), null);
      if (accessOnlyFallback) {
        showBanner(
          pickExtLang("เชื่อมต่อด้วย Access Token แล้ว (เซิร์ฟเวอร์ยังไม่รองรับการต่ออายุอัตโนมัติ)", "Connected with Access Token (server does not yet support auto-renewal)"),
          "info"
        );
      }
    } catch (err) {
      showBanner(err.message || pickExtLang("Token ไม่ถูกต้อง", "Invalid token"), "error");
    } finally {
      els.tokenLoginBtn.disabled = false;
    }
  }

  async function handleCreateFolder() {
    const startGen = getSessionGen();
    const name = els.newFolderName.value.trim();
    if (!name) return;
    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) return;

    els.createFolderBtn.disabled = true;
    try {
      const folder = await api.apiRequest("/api/folders", {
        method: "POST",
        body: { name },
      });
      if (isSessionStale(startGen)) return;
      state.selectedFolderId = folder.id;
      state.cachedFolders = [...state.cachedFolders, folder];
      renderFoldersDropdown(state.cachedFolders);
      els.newFolderName.value = "";
      els.newFolderBox.classList.add("hidden");
      void api.setWorkspaceCache({
        folders: state.cachedFolders,
        tags: state.cachedTags,
        recentItems: state.allRecentItems,
        user: state.cachedUser,
      });
    } catch (err) {
      if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) return;
      showBanner(pickExtLang(`สร้างโฟลเดอร์ไม่สำเร็จ: ${err.message}`, `Failed to create folder: ${err.message}`), "error");
    } finally {
      els.createFolderBtn.disabled = false;
    }
  }

  async function handleSaveItem(event) {
    event.preventDefault();
    clearBanner();
    const startGen = getSessionGen();

    const url = els.urlInput.value.trim();
    if (!api.isSaveableHttpUrl(url)) {
      if (els.urlEditRow) els.urlEditRow.classList.remove("hidden");
      showBanner(pickExtLang("กรุณากรอกลิงก์ของโพสต์ที่ขึ้นต้นด้วย http:// หรือ https://", "Please enter a valid post URL starting with http:// or https://"), "error");
      return;
    }
    const socialWarn =
      typeof api.getSocialPostLinkWarning === "function" ? api.getSocialPostLinkWarning(url) : null;
    if (socialWarn) {
      applySocialLinkWarningUi(socialWarn, { autoExpand: true, clearInput: false });
      showBanner(socialWarn.message, "error");
      return;
    }

    let reminder;
    try {
      reminder = buildReminderPayload();
    } catch (err) {
      showBanner(err.message, "error");
      return;
    }

    const activePreviewMeta =
      state.previewMeta && String(state.previewUrl || "").trim() === String(url || "").trim()
        ? state.previewMeta
        : null;
    const activeDomMeta =
      state.domMeta && String(state.domMetaUrl || "").trim() === String(url || "").trim()
        ? state.domMeta
        : null;
    const previewImage =
      (activePreviewMeta && (activePreviewMeta.image_url || activePreviewMeta.thumbnail_url)) || "";
    const previewMedia = normalizeMediaUrlList(activePreviewMeta && activePreviewMeta.media_items, previewImage);
    const domMedia = normalizeMediaUrlList(activeDomMeta && activeDomMeta.media_items);
    const isMetaSoc = /instagram\.com|facebook\.com|fb\.watch/i.test(url);
    const isStructuredSocial = isMetaSoc || /youtube\.com|youtu\.be|tiktok\.com/i.test(url);
    const mergedMedia = [];
    const seenMerged = new Set();
    const primaryList = previewMedia.length
      ? previewMedia
      : domMedia;
    const secondaryList =
      previewMedia.length && !isStructuredSocial
        ? domMedia
        : previewMedia.length && isMetaSoc && domMedia.length > previewMedia.length
          ? domMedia.filter((u) => !/[?&]stp=c\d+\.\d+\.\d+\.\d+/i.test(u))
          : [];
    for (const u of [...primaryList, ...secondaryList]) {
      if (!u || seenMerged.has(u) || mergedMedia.length >= 5) continue;
      seenMerged.add(u);
      mergedMedia.push(u);
    }
    const coverImage = mergedMedia[0] || previewImage || undefined;
    const tags = parseTagList();
    const rawSubmittedTitle = els.titleInput.value.trim();
    const safeSubmittedTitle =
      rawSubmittedTitle &&
      (typeof api.isGenericPlatformTitle !== "function" || !api.isGenericPlatformTitle(rawSubmittedTitle, url))
        ? rawSubmittedTitle
        : undefined;

    const payload = {
      url,
      title: safeSubmittedTitle,
      description:
        (activePreviewMeta && activePreviewMeta.description) ||
        (activeDomMeta && activeDomMeta.description) ||
        undefined,
      note: els.noteInput.value.trim() || undefined,
      folder_id: state.selectedFolderId || els.folderSelect.value || undefined,
      tags: tags.length ? tags : undefined,
      status: (els.statusSelect && els.statusSelect.value) || "inbox",
      platform: (activePreviewMeta && activePreviewMeta.platform) || undefined,
      content_type: (activePreviewMeta && activePreviewMeta.content_type) || undefined,
      image_url: coverImage,
      embed_type: (activePreviewMeta && activePreviewMeta.embed_type) || undefined,
      embed_url: (activePreviewMeta && activePreviewMeta.embed_url) || undefined,
      media_items: mergedMedia.length ? mergedMedia : undefined,
      reminder,
    };

    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) return;

    els.saveItemBtn.disabled = true;
    els.saveItemBtn.textContent = pickExtLang("กำลังบันทึก...", "Saving...");
    try {
      const saved = await api.apiRequest("/api/items", {
        method: "POST",
        body: payload,
      });
      if (isSessionStale(startGen)) return;
      state.lastSavedItemId = saved.id;
      els.aiResultBox.classList.add("hidden");
      els.aiResultBox.textContent = "";
      const isDup = Boolean(saved.is_duplicate ?? saved.deduplicated);
      const totalCopies = Number(saved.total_copies || (Number(saved.duplicate_count || 1) + 1));
      els.savedTitleLabel.textContent = isDup
        ? pickExtLang(`บันทึกซ้ำเป็นรายการใหม่แล้ว (รวม ${totalCopies} รายการ)`, `Saved as a separate copy (${totalCopies} total)`)
        : pickExtLang("บันทึกลิงก์แล้ว", "Link saved!");
      els.savedMetaText.textContent = `${saved.platform || "web"} · ${formatDomainDisplay(saved.url || url)}`;
      els.savedResultCard.classList.remove("hidden");
      els.blockedTabCard.classList.add("hidden");
      if (els.dupLinkWarningCard) els.dupLinkWarningCard.classList.add("hidden");

      // Optimistically update in-memory & cached recent items without blocking on a repeat GET
      const baseDupItems = state.duplicateCheckItems.length ? state.duplicateCheckItems : state.allRecentItems;
      const mergedRecent = [saved, ...baseDupItems.filter((item) => item && item.id !== saved.id)].slice(0, 500);
      renderRecentItems(mergedRecent);
      if (tags.length) {
        for (const tagName of tags) {
          if (!state.cachedTags.some((t) => String(t.name || "").toLowerCase() === tagName.toLowerCase())) {
            state.cachedTags.unshift({ name: tagName });
          }
        }
        renderTagChips(state.cachedTags);
      }
      void api.setWorkspaceCache({
        folders: state.cachedFolders,
        tags: state.cachedTags,
        recentItems: mergedRecent,
        user: state.cachedUser,
      });
    } catch (err) {
      if (err && err.aborted) {
        return;
      }
      if (err && err.status === 401 && !err.transient) {
        await handleExpiredSessionAfter401(startSess.accessToken);
        return;
      }
      const latestBeforeQueue = await api.getSessionState();
      const startUid = String((startSess.user && startSess.user.id) || "").trim();
      const latestUid = String((latestBeforeQueue.user && latestBeforeQueue.user.id) || "").trim();
      if (
        isSessionStale(startGen, err) ||
        !latestBeforeQueue.accessToken ||
        (startUid && latestUid !== startUid)
      ) {
        return;
      }
      if (!err.status || err.status >= 500 || err.status === 429) {
        await api.enqueueOfflineSave(payload, err.message || "offline");
        if (isSessionStale(startGen)) return;
        await refreshOfflineQueueBanner();
        showBanner(pickExtLang("ออฟไลน์ชั่วคราว — เก็บลิงก์เข้าคิวซิงก์อัตโนมัติเรียบร้อย", "Temporarily offline — saved link to sync queue"), "info");
      } else {
        showBanner(pickExtLang(`บันทึกลิงก์ไม่สำเร็จ: ${err.message}`, `Failed to save link: ${err.message}`), "error");
      }
    } finally {
      els.saveItemBtn.disabled = false;
      els.saveItemBtn.textContent = pickExtLang("บันทึก", "Save");
    }
  }

  async function handleAiSummarize() {
    if (!state.lastSavedItemId) return;
    const startGen = getSessionGen();
    const startSess = await api.getSessionState();
    if (isSessionStale(startGen) || !startSess.accessToken) return;
    els.aiSummarizeBtn.disabled = true;
    if (els.aiSummarizeLabel) {
      els.aiSummarizeLabel.textContent = pickExtLang("กำลังสรุป...", "Summarizing...");
    } else {
      els.aiSummarizeBtn.textContent = pickExtLang("กำลังสรุป...", "Summarizing...");
    }
    try {
      const resp = await api.apiRequest("/api/ai/summarize", {
        method: "POST",
        body: {
          item_id: state.lastSavedItemId,
          summary_language: getUiLang() === "en" ? "en" : "th",
          save_to_note: false,
        },
      });
      if (isSessionStale(startGen)) return;
      const { summary, tags } = api.formatAiSummaryResponse(resp);
      const tagsText = tags.length
        ? pickExtLang(`\n\nแท็กแนะนำ: ${tags.join(", ")}`, `\n\nSuggested tags: ${tags.join(", ")}`)
        : "";
      els.aiResultBox.textContent = `${summary}${tagsText}`.trim();
      els.aiResultBox.classList.remove("hidden");
    } catch (err) {
      if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) return;
      els.aiResultBox.textContent = pickExtLang(`ไม่สามารถสรุป AI ได้ในตอนนี้: ${err.message}`, `Unable to generate AI summary right now: ${err.message}`);
      els.aiResultBox.classList.remove("hidden");
    } finally {
      els.aiSummarizeBtn.disabled = false;
      if (els.aiSummarizeLabel) {
        els.aiSummarizeLabel.textContent = pickExtLang("สรุปด้วย AI", "Summarize with AI");
      } else {
        els.aiSummarizeBtn.textContent = pickExtLang("สรุปด้วย AI", "Summarize with AI");
      }
    }
  }

  function bindEvents() {
    els.openWebBtn.addEventListener("click", openSharelyWeb);
    if (els.openMcpBtn) els.openMcpBtn.addEventListener("click", openSharelyMcp);
    els.openWebBlockedBtn.addEventListener("click", openSharelyWeb);

    els.toggleSettingsBtn.addEventListener("click", () => {
      const isHidden = els.settingsPanel.classList.toggle("hidden");
      els.toggleSettingsBtn.setAttribute("aria-expanded", String(!isHidden));
    });

    if (els.langThBtn) {
      els.langThBtn.addEventListener("click", () => {
        const mod = getExtI18n();
        if (mod && typeof mod.setLang === "function") mod.setLang("th");
        applyExtensionLanguageUi();
      });
    }
    if (els.langEnBtn) {
      els.langEnBtn.addEventListener("click", () => {
        const mod = getExtI18n();
        if (mod && typeof mod.setLang === "function") mod.setLang("en");
        applyExtensionLanguageUi();
      });
    }

    els.saveSettingsBtn.addEventListener("click", async () => {
      const savedUrl = await api.setBackendUrl(els.backendUrlInput.value);
      els.backendUrlInput.value = savedUrl;
      syncLocalDemoVisibility(savedUrl);
      void updateHealthStatus(savedUrl);
      showBanner(pickExtLang(`อัปเดต Backend URL เป็น ${savedUrl} แล้ว`, `Updated Backend URL to ${savedUrl}`), "info");
    });

    if (els.presetCloudBtn) {
      els.presetCloudBtn.addEventListener("click", async () => {
        const savedUrl = await api.setBackendUrl(api.BACKEND_PRESETS.cloud);
        els.backendUrlInput.value = savedUrl;
        syncLocalDemoVisibility(savedUrl);
        void updateHealthStatus(savedUrl);
        showBanner(pickExtLang("สลับไปยัง Render Production Cloud แล้ว", "Switched to Render Production Cloud"), "info");
      });
    }

    if (els.presetLocalBtn) {
      els.presetLocalBtn.addEventListener("click", async () => {
        const savedUrl = await api.setBackendUrl(api.BACKEND_PRESETS.local);
        els.backendUrlInput.value = savedUrl;
        syncLocalDemoVisibility(savedUrl);
        void updateHealthStatus(savedUrl);
        showBanner(pickExtLang("สลับไปยัง Local Dev (127.0.0.1:8000) แล้ว", "Switched to Local Dev (127.0.0.1:8000)"), "info");
      });
    }

    if (els.webConnectBtn) {
      els.webConnectBtn.addEventListener("click", handleWebConnect);
    }
    if (els.tokenLoginBtn) {
      els.tokenLoginBtn.addEventListener("click", handleTokenLogin);
    }

    els.tabLoginBtn.addEventListener("click", () => setAuthMode("login"));
    els.tabRegisterBtn.addEventListener("click", () => setAuthMode("register"));
    els.authForm.addEventListener("submit", handleAuthSubmit);
    els.demoLoginBtn.addEventListener("click", handleDemoLogin);

    els.tabSaveBtn.addEventListener("click", () => setSaverPaneMode("save"));
    els.tabRecentBtn.addEventListener("click", () => {
      setSaverPaneMode("recent");
      // Paint immediately from memory/cache, then refresh silently in background
      void refreshRecentList(els.recentSearchInput ? els.recentSearchInput.value : "");
    });

    els.flushQueueBtn.addEventListener("click", async () => {
      const startGen = getSessionGen();
      const startSess = await api.getSessionState();
      if (isSessionStale(startGen) || !startSess.accessToken) return;
      els.flushQueueBtn.disabled = true;
      try {
        const res = await api.flushOfflineQueue();
        if (res && res.aborted) return;
        if (res && res.unauthorized) {
          await handleExpiredSessionAfter401(startSess.accessToken);
          return;
        }
        if (isSessionStale(startGen)) return;
        await refreshOfflineQueueBanner();
        if (isSessionStale(startGen)) return;
        void refreshRecentList(els.recentSearchInput ? els.recentSearchInput.value : "");
        showBanner(
          pickExtLang(
            `ซิงก์คิวออฟไลน์สำเร็จ ${res.flushed} รายการ (คงเหลือ ${res.remaining})`,
            `Synced ${res.flushed} queued item(s) (${res.remaining} remaining)`
          ),
          "success"
        );
      } catch (err) {
        if (await shouldIgnoreErrorAfterExpiryCheck(err, startGen, startSess.accessToken)) return;
        showBanner(pickExtLang(`ซิงก์คิวไม่สำเร็จ: ${err.message}`, `Queue sync failed: ${err.message}`), "error");
      } finally {
        els.flushQueueBtn.disabled = false;
      }
    });

    let searchTimer = null;
    if (els.recentSearchInput) {
      els.recentSearchInput.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          void refreshRecentList(els.recentSearchInput.value);
        }, 280);
      });
    }
    if (els.refreshRecentBtn) {
      els.refreshRecentBtn.addEventListener("click", () => {
        void refreshRecentList(els.recentSearchInput ? els.recentSearchInput.value : "");
      });
    }

    els.logoutBtn.addEventListener("click", async () => {
      els.settingsPanel.classList.add("hidden");
      const startGen = getSessionGen();
      const startSess = await api.getSessionState();
      if (isSessionStale(startGen) || !startSess.accessToken) return;
      const startUid = String(
        (startSess.user && startSess.user.id) || api.parseJwtSub(startSess.accessToken) || "",
      ).trim();
      try {
        await api.apiRequest("/api/auth/logout", {
          method: "POST",
          skipRefresh: true,
          skipClearOn401: true,
        });
      } catch (_err) {
        // Always clear local session unless replaced mid-flight
      }
      if (isSessionStale(startGen)) return;
      const latestSess = await api.getSessionState();
      const latestUid = String(
        (latestSess.user && latestSess.user.id) || api.parseJwtSub(latestSess.accessToken) || "",
      ).trim();
      const switchedUser = Boolean(
        latestSess.accessToken &&
          (startUid
            ? latestUid !== startUid
            : Boolean(latestUid) || latestSess.accessToken !== startSess.accessToken),
      );
      if (switchedUser) return;
      await api.clearAuthSession();
      const postClearSess = await api.getSessionState();
      if (postClearSess.accessToken) return;
      enterAuthView();
    });

    if (els.toggleUrlEditBtn && els.urlEditRow) {
      els.toggleUrlEditBtn.addEventListener("click", () => {
        const isHidden = els.urlEditRow.classList.toggle("hidden");
        if (!isHidden) els.urlInput.focus();
      });
    }

    let urlPreviewTimer = null;
    els.urlInput.addEventListener("input", () => {
      clearTimeout(urlPreviewTimer);
      const nextUrl = els.urlInput.value.trim();
      refreshDuplicateWarningUi(nextUrl);
      if (els.savedResultCard) {
        els.savedResultCard.classList.add("hidden");
      }
      if (!nextUrl) {
        if (els.socialFeedWarningCard && !els.socialFeedWarningCard.classList.contains("hidden")) {
          if (els.saveItemBtn) {
            els.saveItemBtn.disabled = true;
            els.saveItemBtn.textContent = pickExtLang("กรุณาวางลิงก์แชร์ของโพสต์ก่อนบันทึก", "Paste post share link before saving");
          }
        }
        return;
      }
      const socialWarn =
        typeof api.getSocialPostLinkWarning === "function" ? api.getSocialPostLinkWarning(nextUrl) : null;
      if (socialWarn) {
        applySocialLinkWarningUi(socialWarn, { autoExpand: true, clearInput: false });
        return;
      }
      applySocialLinkWarningUi(null);
      if (api.isSaveableHttpUrl(nextUrl)) {
        els.blockedTabCard.classList.add("hidden");
        els.siteNameLabel.textContent = formatDomainDisplay(nextUrl);
        urlPreviewTimer = setTimeout(() => {
          void fetchPreviewForUrl(nextUrl, false);
        }, 350);
      }
      if ((state.previewUrl && state.previewUrl !== nextUrl) || (state.domMetaUrl && state.domMetaUrl !== nextUrl)) {
        resetPreviewMetadata();
      }
    });

    els.refreshPreviewBtn.addEventListener("click", () => {
      void fetchPreviewForUrl(els.urlInput.value.trim(), true);
    });

    if (els.titleInput) {
      els.titleInput.addEventListener("input", () => {
        if (els.titleInput.value.trim() !== state.autoFilledTitle) {
          state.autoFilledTitle = "";
          state.tabDefaultTitle = "";
        }
      });
    }

    els.toggleNewFolderBtn.addEventListener("click", () => {
      els.newFolderBox.classList.toggle("hidden");
      if (!els.newFolderBox.classList.contains("hidden")) {
        els.newFolderName.focus();
      }
    });

    els.createFolderBtn.addEventListener("click", handleCreateFolder);
    els.newFolderName.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void handleCreateFolder();
      }
    });

    if (els.toggleTagInputBtn && els.quickTagRow) {
      els.toggleTagInputBtn.addEventListener("click", () => {
        const isHidden = els.quickTagRow.classList.toggle("hidden");
        if (!isHidden && els.quickTagInput) {
          els.quickTagInput.focus();
        }
      });
    }
    if (els.addQuickTagBtn) {
      els.addQuickTagBtn.addEventListener("click", addQuickTagsFromInput);
    }
    if (els.quickTagInput) {
      els.quickTagInput.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          addQuickTagsFromInput();
        }
      });
    }

    if (els.reminderTriggerBtn) {
      els.reminderTriggerBtn.addEventListener("click", () => {
        state.reminder.pickerOpen = !state.reminder.pickerOpen;
        if (state.reminder.pickerOpen && !state.reminder.selectedDate) {
          state.reminder.viewYearMonth = getTodayIsoForTimezone().slice(0, 7);
        }
        renderReminderPicker();
      });
    }

    if (els.clearReminderInlineBtn) {
      els.clearReminderInlineBtn.addEventListener("click", () => {
        applyReminderPreset("none");
      });
    }

    for (const chip of document.querySelectorAll("[data-rem-preset]")) {
      chip.addEventListener("click", () => {
        applyReminderPreset(chip.getAttribute("data-rem-preset") || "none");
      });
    }

    if (els.recurOnceBtn && els.recurRepeatBtn) {
      els.recurOnceBtn.addEventListener("click", () => {
        state.reminder.scheduleType = "once";
        renderReminderPicker();
      });
      els.recurRepeatBtn.addEventListener("click", () => {
        state.reminder.scheduleType = "every_n_days";
        if (!state.reminder.selectedDate) {
          state.reminder.enabled = true;
          state.reminder.selectedDate = getTodayIsoForTimezone();
        }
        renderReminderPicker();
      });
    }

    if (els.repeatDaysMinus && els.repeatDaysPlus) {
      els.repeatDaysMinus.addEventListener("click", () => {
        state.reminder.repeatEveryDays = Math.max(1, Number(state.reminder.repeatEveryDays || 3) - 1);
        renderReminderPicker();
      });
      els.repeatDaysPlus.addEventListener("click", () => {
        state.reminder.repeatEveryDays = Math.min(365, Number(state.reminder.repeatEveryDays || 3) + 1);
        renderReminderPicker();
      });
    }

    if (els.calPrevBtn && els.calNextBtn) {
      els.calPrevBtn.addEventListener("click", () => {
        state.reminder.viewYearMonth = stepYearMonth(state.reminder.viewYearMonth, -1);
        renderReminderPicker();
      });
      els.calNextBtn.addEventListener("click", () => {
        state.reminder.viewYearMonth = stepYearMonth(state.reminder.viewYearMonth, 1);
        renderReminderPicker();
      });
    }

    if (els.reminderTimeInput) {
      els.reminderTimeInput.addEventListener("input", () => {
        state.reminder.time = els.reminderTimeInput.value || "18:00";
        if (state.reminder.enabled) {
          renderReminderPicker();
        }
      });
    }

    els.saveForm.addEventListener("submit", handleSaveItem);
    els.aiSummarizeBtn.addEventListener("click", handleAiSummarize);
  }

  async function init() {
    const i18nMod = getExtI18n();
    if (i18nMod && typeof i18nMod.loadLang === "function") {
      await i18nMod.loadLang();
    }
    bindEvents();
    applyExtensionLanguageUi();
    if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === "function") {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "local" && changes && changes.jsi_ui_lang) {
          const next = changes.jsi_ui_lang.newValue;
          if (i18nMod && typeof i18nMod.setLang === "function") {
            i18nMod.setLang(next, { persist: false });
          }
          applyExtensionLanguageUi();
        }
      });
    }
    const [session, cachedWorkspace, activeTabs] = await Promise.all([
      api.getSessionState(),
      api.getWorkspaceCache(),
      typeof chrome !== "undefined" && chrome.tabs && typeof chrome.tabs.query === "function"
        ? chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [])
        : Promise.resolve([]),
    ]);

    els.backendUrlInput.value = session.backendUrl;
    syncLocalDemoVisibility(session.backendUrl);
    void updateHealthStatus(session.backendUrl);

    if (session.accessToken) {
      const tab = Array.isArray(activeTabs) ? activeTabs[0] : null;
      enterSaverView(session, cachedWorkspace, tab);
    } else {
      enterAuthView();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
