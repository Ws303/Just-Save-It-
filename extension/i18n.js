(function () {
  "use strict";

  const LANG_STORAGE_KEY = "jsi_ui_lang";
  const listeners = new Set();

  const MONTH_NAMES = {
    th: [
      "มกราคม",
      "กุมภาพันธ์",
      "มีนาคม",
      "เมษายน",
      "พฤษภาคม",
      "มิถุนายน",
      "กรกฎาคม",
      "สิงหาคม",
      "กันยายน",
      "ตุลาคม",
      "พฤศจิกายน",
      "ธันวาคม",
    ],
    en: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
  };

  const MONTH_SHORT = {
    th: ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."],
    en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  };

  const WEEKDAYS = {
    th: ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"],
    en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
  };

  const DICT = {
    th: {
      pageTitle: "Sherlink — บันทึกลิงก์ด่วน",
      healthTitle: "สถานะการเชื่อมต่อ",
      openWeb: "เปิดเว็บ",
      openWebTitle: "เปิดเว็บคลัง Sherlink",
      openMcpBtn: "เชื่อมต่อ AI ภายนอก (MCP) ↗",
      settingsTitle: "บัญชีและตั้งค่า",
      settingsAria: "ตั้งค่าและบัญชี",
      loadingUser: "กำลังโหลดผู้ใช้...",
      logout: "ออกจากระบบ",
      languageLabel: "ภาษา / Language",
      saveBtn: "บันทึก",
      authTitle: "เข้าสู่ระบบ Sherlink",
      authSub: "บันทึกลิงก์จาก Chrome ลงคลังของคุณใน 1 คลิก",
      webConnectBtn: "เชื่อมต่อจากหน้าเว็บ Sherlink",
      tabLogin: "เข้าสู่ระบบ",
      tabRegister: "สมัครสมาชิก",
      displayNameLabel: "ชื่อที่แสดง",
      displayNamePlaceholder: "เช่น เมย์",
      emailLabel: "อีเมล",
      passwordLabel: "รหัสผ่าน",
      tokenLoginLabel: "หรือวาง Web Access Token (Google OAuth)",
      tokenLoginPlaceholder: "วาง Access Token จากหน้าโปรไฟล์เว็บ...",
      tokenLoginBtn: "ใช้ Token",
      demoLoginBtn: "ใช้บัญชีทดสอบ May (Local Dev)",
      tabSave: "บันทึกแท็บนี้",
      tabRecentLabel: "ล่าสุด & ค้นหา",
      offlineQueuePrefix: "คิวออฟไลน์รอส่ง",
      offlineQueueSuffix: "รายการ",
      flushQueueBtn: "ซิงก์ตอนนี้",
      blockedTitle: "บันทึกหน้านี้ไม่ได้",
      blockedSub: 'แท็บนี้ไม่ใช่หน้าเว็บ HTTP/HTTPS (เช่น chrome://) — กด "แก้ไข URL" ด้านล่างหรือเปิดคลัง Sherlink',
      openWebBlockedBtn: "เปิดคลัง Sherlink",
      saveLinkHeading: "บันทึกลิงก์",
      editUrlBtn: "แก้ไข URL",
      reminderTriggerTitle: "ตั้งเตือนดูทีหลัง",
      reminderSummaryNone: "ไม่ตั้งเตือน",
      clearReminderAria: "ล้างการตั้งเตือน",
      remPresetNone: "ไม่ตั้ง",
      remPresetToday18: "วันนี้ 18:00",
      remPresetTomorrow9: "พรุ่งนี้ 09:00",
      remPresetIn3Days: "อีก 3 วัน",
      recurOnce: "ครั้งเดียว",
      recurRepeat: "ซ้ำทุก N วัน",
      repeatDaysMinusAria: "ลดจำนวนวัน",
      repeatDaysPlusAria: "เพิ่มจำนวนวัน",
      calPrevAria: "เดือนก่อนหน้า",
      calNextAria: "เดือนถัดไป",
      reminderTimeLabel: "เวลาแจ้งเตือน",
      titlePlaceholder: "ชื่อโพสต์หรือหัวข้อหน้าเว็บ...",
      readingLink: "กำลังดึงลิงก์...",
      socialWarnTitle: "กรุณาใช้ลิงก์แชร์ของโพสต์",
      socialWarnText:
        "หน้านี้เป็นหน้าฟีดหลัก ไม่ใช่ลิงก์โพสต์โดยตรง — กรุณากดปุ่ม 'แชร์ (Share) > คัดลอกลิงก์' จากโพสต์หรือคลิปที่ต้องการ แล้วนำมาวางในช่อง URL ด้านล่าง",
      dupWarnTitle: "ลิงก์นี้เคยบันทึกไว้แล้ว",
      refreshPreviewTitle: "ดึงภาพปกและหัวข้อใหม่",
      statusLabel: "สถานะ",
      statusInboxOpt: "กล่องเข้า (Inbox)",
      statusTodoOpt: "ต้องอ่าน (To-do)",
      statusDoneOpt: "อ่านแล้ว (Done)",
      statusArchivedOpt: "เก็บถาวร (Archived)",
      folderLabel: "โฟลเดอร์",
      noFolder: "ไม่ใส่โฟลเดอร์",
      newFolderChip: "+ ใหม่",
      noFolderSelectedOpt: "-- ยังไม่เลือกโฟลเดอร์ --",
      newFolderPlaceholder: "ชื่อโฟลเดอร์ใหม่...",
      addBtn: "เพิ่ม",
      tagsLabel: "แท็ก",
      addTagBtn: "+ เพิ่มแท็ก",
      quickTagPlaceholder: "พิมพ์ชื่อแท็กแล้วกด Enter...",
      notePlaceholder: "เพิ่มโน้ต (ไม่บังคับ)",
      savedTitleDefault: "บันทึกลิงก์แล้ว",
      aiSummarizeLabel: "สรุปด้วย AI",
      recentSearchPlaceholder: "ค้นหาลิงก์ที่บันทึกไว้...",
      refreshRecentTitle: "รีเฟรชรายการ",
      contextSavePage: "บันทึกหน้านี้ลง Sherlink",
      contextSaveLink: "บันทึกลิงก์นี้ลง Sherlink",
      notifReminderTitle: "เตือนความจำจาก Sherlink",
      notifReminderFallbackBody: "ถึงเวลาดูลิงก์ที่บันทึกไว้แล้ว",
    },
    en: {
      pageTitle: "Sherlink — Quick Link Saver",
      healthTitle: "Connection status",
      openWeb: "Open Web",
      openWebTitle: "Open Sherlink web library",
      openMcpBtn: "External AI (MCP) ↗",
      settingsTitle: "Account & Settings",
      settingsAria: "Account and Settings",
      loadingUser: "Loading account...",
      logout: "Sign out",
      languageLabel: "Language / ภาษา",
      saveBtn: "Save",
      authTitle: "Sign in to Sherlink",
      authSub: "Save links from Chrome to your library in 1 click",
      webConnectBtn: "Connect from Sherlink Web",
      tabLogin: "Sign in",
      tabRegister: "Sign up",
      displayNameLabel: "Display name",
      displayNamePlaceholder: "e.g. Alex",
      emailLabel: "Email",
      passwordLabel: "Password",
      tokenLoginLabel: "Or paste Web Access Token (Google OAuth)",
      tokenLoginPlaceholder: "Paste Access Token from Web Profile...",
      tokenLoginBtn: "Use Token",
      demoLoginBtn: "Use Demo Account May (Local Dev)",
      tabSave: "Save this tab",
      tabRecentLabel: "Recent & Search",
      offlineQueuePrefix: "Offline queue:",
      offlineQueueSuffix: "pending",
      flushQueueBtn: "Sync now",
      blockedTitle: "Cannot save this page",
      blockedSub: 'This tab is not an HTTP/HTTPS page (e.g. chrome://) — click "Edit URL" below or open Sherlink web',
      openWebBlockedBtn: "Open Sherlink Library",
      saveLinkHeading: "Save link",
      editUrlBtn: "Edit URL",
      reminderTriggerTitle: "Remind me later",
      reminderSummaryNone: "No reminder",
      clearReminderAria: "Clear reminder",
      remPresetNone: "None",
      remPresetToday18: "Today 18:00",
      remPresetTomorrow9: "Tomorrow 09:00",
      remPresetIn3Days: "In 3 days",
      recurOnce: "Once",
      recurRepeat: "Every N days",
      repeatDaysMinusAria: "Decrease days",
      repeatDaysPlusAria: "Increase days",
      calPrevAria: "Previous month",
      calNextAria: "Next month",
      reminderTimeLabel: "Reminder time",
      titlePlaceholder: "Post or page title...",
      readingLink: "Reading link...",
      socialWarnTitle: "Please use the post share link",
      socialWarnText:
        "This is a main feed URL, not a direct post link — tap 'Share > Copy link' on the post/video you want and paste it below.",
      dupWarnTitle: "Link already saved",
      refreshPreviewTitle: "Refresh cover & title",
      statusLabel: "Status",
      statusInboxOpt: "Inbox",
      statusTodoOpt: "To-do",
      statusDoneOpt: "Done",
      statusArchivedOpt: "Archived",
      folderLabel: "Folder",
      noFolder: "No folder",
      newFolderChip: "+ New",
      noFolderSelectedOpt: "-- No folder selected --",
      newFolderPlaceholder: "New folder name...",
      addBtn: "Add",
      tagsLabel: "Tags",
      addTagBtn: "+ Add tag",
      quickTagPlaceholder: "Type tag name and press Enter...",
      notePlaceholder: "Add a note (optional)",
      savedTitleDefault: "Link saved!",
      aiSummarizeLabel: "Summarize with AI",
      recentSearchPlaceholder: "Search saved links...",
      refreshRecentTitle: "Refresh list",
      contextSavePage: "Save this page to Sherlink",
      contextSaveLink: "Save this link to Sherlink",
      notifReminderTitle: "Sherlink Reminder",
      notifReminderFallbackBody: "Time to revisit your saved link",
    },
  };

  function normalizeLang(raw) {
    return String(raw || "").trim().toLowerCase().startsWith("en") ? "en" : "th";
  }

  function detectDefaultLang() {
    try {
      if (typeof chrome !== "undefined" && chrome.i18n && typeof chrome.i18n.getUILanguage === "function") {
        const uiLang = chrome.i18n.getUILanguage();
        if (String(uiLang || "").toLowerCase().startsWith("en")) return "en";
        if (String(uiLang || "").toLowerCase().startsWith("th")) return "th";
      }
    } catch (_err) {
      // ignore
    }
    try {
      if (typeof navigator !== "undefined" && navigator.language) {
        if (String(navigator.language).toLowerCase().startsWith("en")) return "en";
      }
    } catch (_err) {
      // ignore
    }
    return "th";
  }

  let _currentLang = detectDefaultLang();

  function getLang() {
    return _currentLang;
  }

  function persistLangToStorage(lang) {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        return new Promise((resolve) => {
          chrome.storage.local.set({ [LANG_STORAGE_KEY]: lang }, () => resolve(lang));
        });
      }
    } catch (_err) {
      // ignore storage failures
    }
    return Promise.resolve(lang);
  }

  function setLang(rawLang, { persist = true } = {}) {
    const next = normalizeLang(rawLang);
    _currentLang = next;
    try {
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.lang = next;
      }
    } catch (_err) {
      // ignore
    }
    if (persist) {
      void persistLangToStorage(next);
    }
    for (const fn of listeners) {
      try {
        fn(next);
      } catch (_err) {
        // ignore
      }
    }
    return next;
  }

  function loadLang() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        return new Promise((resolve) => {
          chrome.storage.local.get([LANG_STORAGE_KEY], (res) => {
            if (res && res[LANG_STORAGE_KEY]) {
              _currentLang = normalizeLang(res[LANG_STORAGE_KEY]);
              try {
                if (typeof document !== "undefined" && document.documentElement) {
                  document.documentElement.lang = _currentLang;
                }
              } catch (_err) {
                // ignore
              }
            }
            resolve(_currentLang);
          });
        });
      }
    } catch (_err) {
      // ignore
    }
    return Promise.resolve(_currentLang);
  }

  function pickLang(th, en, override = null) {
    const lang = override ? normalizeLang(override) : _currentLang;
    return lang === "en" ? en : th;
  }

  function t(key, vars = null, override = null) {
    const lang = override ? normalizeLang(override) : _currentLang;
    const table = DICT[lang] || DICT.th;
    let template = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : DICT.th[key] || key;
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        template = template.replace(new RegExp(`\\{${k}\\}`, "g"), String(v ?? ""));
      }
    }
    return template;
  }

  function formatMonthName(idx, override = null) {
    const lang = override ? normalizeLang(override) : _currentLang;
    const arr = MONTH_NAMES[lang] || MONTH_NAMES.th;
    return arr[Math.max(0, Math.min(11, Number(idx) || 0))];
  }

  function formatShortMonth(idx, override = null) {
    const lang = override ? normalizeLang(override) : _currentLang;
    const arr = MONTH_SHORT[lang] || MONTH_SHORT.th;
    return arr[Math.max(0, Math.min(11, Number(idx) || 0))];
  }

  function getWeekdayNames(override = null) {
    const lang = override ? normalizeLang(override) : _currentLang;
    return (WEEKDAYS[lang] || WEEKDAYS.th).slice();
  }

  function applyDomTranslations(rootDoc = typeof document !== "undefined" ? document : null) {
    if (!rootDoc || typeof rootDoc.querySelectorAll !== "function") return;
    if (rootDoc.documentElement) {
      rootDoc.documentElement.lang = _currentLang;
    }
    if (typeof rootDoc.title === "string") {
      rootDoc.title = t("pageTitle");
    }
    for (const el of rootDoc.querySelectorAll("[data-i18n]")) {
      const key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    }
    for (const el of rootDoc.querySelectorAll("[data-i18n-placeholder]")) {
      const key = el.getAttribute("data-i18n-placeholder");
      if (key) el.setAttribute("placeholder", t(key));
    }
    for (const el of rootDoc.querySelectorAll("[data-i18n-title]")) {
      const key = el.getAttribute("data-i18n-title");
      if (key) el.setAttribute("title", t(key));
    }
    for (const el of rootDoc.querySelectorAll("[data-i18n-aria]")) {
      const key = el.getAttribute("data-i18n-aria");
      if (key) el.setAttribute("aria-label", t(key));
    }
    const weekdayRow = rootDoc.querySelector(".cal-weekdays");
    if (weekdayRow && weekdayRow.children && weekdayRow.children.length === 7) {
      const names = getWeekdayNames();
      for (let i = 0; i < 7; i += 1) {
        weekdayRow.children[i].textContent = names[i];
      }
    }
  }

  function onChange(fn) {
    if (typeof fn !== "function") return () => {};
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  globalThis.SherlinkExtI18n = {
    LANG_STORAGE_KEY,
    normalizeLang,
    getLang,
    setLang,
    loadLang,
    pickLang,
    t,
    formatMonthName,
    formatShortMonth,
    getWeekdayNames,
    applyDomTranslations,
    onChange,
  };
})();
