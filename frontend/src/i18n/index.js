/**
 * Bilingual i18n utility for Sherlink Web/PWA (`"th"` default | `"en"`).
 * Matches official Figma EN reference strings (`1091:1078` PC EN, `1081:13003` Mobile EN).
 */

export const LANG_STORAGE_KEY = "sherlink_ui_lang";

let _currentLang = "th";
const listeners = new Set();

function normalizeLang(raw) {
  return String(raw || "").trim().toLowerCase() === "en" ? "en" : "th";
}

export function getLang() {
  try {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem(LANG_STORAGE_KEY);
      if (stored) {
        _currentLang = normalizeLang(stored);
      }
    }
  } catch {
    // ignore storage access errors
  }
  return _currentLang;
}

export function setLang(next) {
  const normalized = normalizeLang(next);
  _currentLang = normalized;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LANG_STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage access errors
  }
  try {
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.lang = normalized;
    }
  } catch {
    // ignore DOM errors
  }
  for (const fn of listeners) {
    try {
      fn(normalized);
    } catch {
      // ignore listener errors
    }
  }
  return normalized;
}

export function subscribeLang(fn) {
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Picks bilingual copy dynamically using the active UI language (`"th"` default).
 */
export function pickLang(th, en, langOverride = null) {
  const lang = langOverride ? normalizeLang(langOverride) : getLang();
  return lang === "en" ? en : th;
}

/**
 * Thai-safe avatar initial: skips leading Thai preposed vowels (`เ แ โ ใ ไ`)
 * and combining marks (`\u0E31`, `\u0E34-\u0E3A`, `\u0E47-\u0E4E`) so names like
 * "เก้า" -> "ก" and "แอม" -> "อ".
 */
export function getAvatarInitial(name, email = "") {
  const candidates = [String(name || "").trim(), String(email || "").trim()];
  for (const raw of candidates) {
    if (!raw) continue;
    const chars = Array.from(raw);
    for (const ch of chars) {
      if (/^[\u0E40-\u0E44\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\s._\-@]$/.test(ch)) {
        continue;
      }
      if (/^[\u0E01-\u0E2E]$/.test(ch)) {
        return ch;
      }
      if (/^[A-Za-z0-9]$/.test(ch)) {
        return ch.toUpperCase();
      }
    }
    const firstNonSpace = chars.find((ch) => !/^\s$/.test(ch));
    if (firstNonSpace) return firstNonSpace.toUpperCase();
  }
  return "U";
}

export const STRINGS = {
  th: {
    brandSlogan: "เซฟลิงก์ที่ชอบ กลับมาดูได้ทุกเมื่อ",
    navHome: "หน้าหลัก",
    navFolders: "โฟลเดอร์",
    navFavorites: "ชื่นชอบ",
    navAi: "AI",
    navProfile: "โปรไฟล์",
    navAddLink: "เพิ่มลิงก์",
    signIn: "เข้าสู่ระบบ",
    signInSub: "เปิดคลังลิงก์ โฟลเดอร์ และรายการชื่นชอบของคุณ",
    signInWithEmail: "เข้าสู่ระบบด้วยอีเมล",
    continueWithGoogle: "ดำเนินการต่อด้วย Google",
    noAccountYet: "ยังไม่มีบัญชีใช่ไหม?",
    signUp: "สมัครใช้งาน",
    back: "กลับ",
    backToSignIn: "กลับเข้าสู่ระบบ",
    forgotPasswordQ: "ลืมรหัสผ่าน?",
    forgotPasswordSub: "กรอกอีเมลที่ใช้สมัคร เราจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่",
    sendResetLink: "ส่งลิงก์ตั้งรหัสผ่าน",
    signupSub: "สร้างบัญชีเพื่อเก็บและแชร์ลิงก์ของคุณ",
    displayName: "ชื่อเล่น",
    displayNamePlaceholder: "ชื่อที่ต้องการแสดง",
    email: "อีเมล",
    password: "รหัสผ่าน",
    passwordSetPlaceholder: "ตั้งรหัสผ่าน",
    passwordEnterPlaceholder: "กรอกรหัสผ่าน",
    confirmPassword: "ยืนยันรหัสผ่าน",
    confirmPasswordPlaceholder: "กรอกรหัสผ่านอีกครั้ง",
    createAccount: "สร้างบัญชี",
    alreadyHaveAccount: "มีบัญชีอยู่แล้ว?",
    emailLoginSub: "กรอกข้อมูลบัญชี Sherlink ของคุณ",
    showPassword: "แสดงรหัสผ่าน",
    hidePassword: "ซ่อนรหัสผ่าน",
    checkEmailTitle: "ตรวจสอบอีเมลของคุณ",
    verifyFailedTitle: "ยืนยันอีเมลไม่สำเร็จ",
    savedLinks: "ลิงก์ที่บันทึกไว้",
    searchLinksPlaceholder: "ค้นหาลิงก์ โน้ต หรือแท็ก",
    filterAll: "ทั้งหมด",
    filterUnviewed: "ยังไม่ได้ดู",
    filterViewed: "ดูแล้ว",
    revisitTitle: "กลับมาดูสิ่งที่บันทึกไว้กันเถอะ",
    seeUnviewedLinks: "ดูลิงก์ที่ยังไม่ได้เปิด",
    myFolders: "โฟลเดอร์ของฉัน",
    viewAll: "ดูทั้งหมด",
    recentlySaved: "บันทึกล่าสุด",
    filters: "ตัวกรอง",
    newFolderPlus: "+ โฟลเดอร์ใหม่",
    searchFoldersPlaceholder: "ค้นหาโฟลเดอร์",
    allFolders: "โฟลเดอร์ทั้งหมด",
    privateLabel: "ส่วนตัว",
    sharedWithN: "แชร์ {n} คน",
    joinFolder: "เข้าร่วมโฟลเดอร์",
    details: "รายละเอียด",
    openOriginalLink: "เปิดลิงก์ต้นฉบับ",
    noPreviewTitle: "ไม่มีพรีวิวให้แสดง",
    noPreviewSub: "เปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา",
    originalDescription: "คำอธิบายโพสต์ต้นฉบับ",
    readMore: "อ่านเพิ่มเติม",
    showLess: "ย่อลง",
    noReminderSet: "ยังไม่ตั้งเตือน",
    viewStatus: "สถานะการดู",
    addTagPlus: "+ เพิ่มแท็ก",
    myNote: "โน้ตของฉัน",
    edit: "แก้ไข",
    addNotePlaceholder: "เพิ่มโน้ต...",
    aiSourceSummary: "สรุปจากต้นฉบับ",
    pinned: "ปักหมุด",
    pin: "ปักหมุด",
    unpin: "ถอนหมุด",
    prevPost: "โพสต์ก่อนหน้า",
    nextPost: "โพสต์ถัดไป",
    comments: "ความคิดเห็น",
    addCommentPlaceholder: "เพิ่มความคิดเห็น...",
    connectAi: "เชื่อมต่อ AI",
    useFreeAiSub: "ใช้บริการ AI ฟรีของ Sherlink",
    builtInFreeTier: "Built-in Free Tier",
    usesLeft: "เหลือ {rem} จาก {total} ครั้ง",
    connectAndTest: "เชื่อมต่อและทดสอบ",
    connected: "เชื่อมต่อแล้ว",
    settings: "การตั้งค่า",
    notifications: "การแจ้งเตือน",
    notificationsSub: "รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้",
    aiConnection: "การเชื่อมต่อ AI",
    aiConnectionSub: "จัดการผู้ให้บริการ โมเดล และ API Key",
    appearance: "รูปแบบการแสดงผล",
    appearanceSub: "เลือกธีมสีที่ชอบ",
    language: "ภาษา",
    languageSub: "เลือกภาษาที่แสดงผล (ไทย / English)",
    accountSecurity: "บัญชีและความปลอดภัย",
    accountSecuritySub: "จัดการบัญชี อีเมล รหัสผ่าน และ Extension",
    mcpTitle: "เชื่อมต่อ AI ภายนอก (MCP)",
    mcpSubtitle: "เชื่อม Gemini, Claude, ChatGPT หรือ Cursor เข้ากับคลัง Sherlink",
    mcpMenuSub: "OAuth 1 คลิก แอปที่เชื่อมต่อ และ Personal Access Tokens",
    mcpOneClickTitle: "เชื่อมต่ออัตโนมัติ (OAuth 2.1 — แนะนำ)",
    mcpOneClickSub: "คัดลอก URL นี้ไปวางใน Gemini Web, Claude Web หรือ ChatGPT เพื่อเชื่อมต่อผ่านหน้าอนุญาตสิทธิ์ของ Sherlink โดยไม่ต้องสร้าง Token เอง",
    mcpCopyUrl: "คัดลอก URL",
    mcpConnectedAppsTitle: "แอป AI ที่เชื่อมต่ออยู่",
    mcpConnectedEmpty: "ยังไม่มีแอป AI ที่เชื่อมต่อผ่าน OAuth 2.1",
    mcpDisconnect: "ยกเลิกการเชื่อมต่อ",
    mcpPatTitle: "Personal Access Tokens (jsi_live_...)",
    mcpPatSub: "ใช้สำหรับ Cursor, Antigravity, VS Code หรือ AI Client ที่รองรับ Bearer Header โดยตรง",
    mcpManualTitle: "ขั้นสูง: สร้าง OAuth Client ID & Secret แบบกรอกเอง",
    mcpManualSub: "ใช้เมื่อ AI Client (เช่น Gemini Web โหมดกรอกเอง) ขอ Client ID, Client Secret และให้คัดลอก URL การเปลี่ยนเส้นทาง",
    mcpConsentTitle: "อนุญาตให้แอป AI เข้าถึง Sherlink?",
    mcpConsentAllow: "อนุญาตการเชื่อมต่อ",
    mcpConsentDeny: "ปฏิเสธ",
    infoHelp: "ข้อมูลและความช่วยเหลือ",
    helpFeedback: "ศูนย์ช่วยเหลือและแจ้งปัญหา",
    exportData: "ส่งออกข้อมูลที่บันทึกไว้",
    exportDataSub: "ดาวน์โหลดลิงก์ของคุณเป็นไฟล์ CSV หรือ JSON",
    exportCsv: "ส่งออก CSV",
    exportJson: "ส่งออก JSON",
    signOut: "ออกจากระบบ",
    colorTheme: "ธีมสี",
    done: "เสร็จสิ้น",
    cancel: "ยกเลิก",
    saveLink: "บันทึกลิงก์",
    linkToSave: "ลิงก์ที่จะบันทึก",
    pasteLink: "วางลิงก์",
    saveToFolder: "บันทึกลงโฟลเดอร์",
    noFolderSelected: "ยังไม่เลือกโฟลเดอร์",
    tagsOptional: "แท็ก (ไม่บังคับ)",
    noteOptional: "โน้ต (ไม่บังคับ)",
    createFolder: "สร้างโฟลเดอร์",
    folderName: "ชื่อโฟลเดอร์",
    chooseCover: "เลือกภาพปก",
    save: "บันทึก",
    close: "ปิด",
    confirm: "ยืนยัน",
    favorites: "ชื่นชอบ",
    viewOnly: "ดูอย่างเดียว",
    uncategorized: "ยังไม่จัดหมวด",
  },
  en: {
    brandSlogan: "Save what you love. Come back to it anytime.",
    navHome: "Home",
    navFolders: "Folders",
    navFavorites: "Favorites",
    navAi: "AI",
    navProfile: "Profile",
    navAddLink: "Add link",
    signIn: "Sign in",
    signInSub: "Open your library of saved links, folders, and favorites.",
    signInWithEmail: "Sign in with email",
    continueWithGoogle: "Continue with Google",
    noAccountYet: "New to Sherlink?",
    signUp: "Sign up",
    back: "Back",
    backToSignIn: "Back to sign in",
    forgotPasswordQ: "Forgot password?",
    forgotPasswordSub: "Enter your account email and we will send a password reset link.",
    sendResetLink: "Send reset link",
    signupSub: "Create an account to save and organize your links.",
    displayName: "Display name",
    displayNamePlaceholder: "Your display name",
    email: "Email",
    password: "Password",
    passwordSetPlaceholder: "Create a password",
    passwordEnterPlaceholder: "Enter password",
    confirmPassword: "Confirm password",
    confirmPasswordPlaceholder: "Re-enter password",
    createAccount: "Create account",
    alreadyHaveAccount: "Already have an account?",
    emailLoginSub: "Enter your Sherlink account credentials.",
    showPassword: "Show password",
    hidePassword: "Hide password",
    checkEmailTitle: "Check your email",
    verifyFailedTitle: "Email verification failed",
    savedLinks: "Saved links",
    searchLinksPlaceholder: "Search links, notes, or tags",
    filterAll: "All",
    filterUnviewed: "Unviewed",
    filterViewed: "Viewed",
    revisitTitle: "Revisit your saved links",
    seeUnviewedLinks: "See unviewed links",
    myFolders: "My folders",
    viewAll: "View all",
    recentlySaved: "Recently saved",
    filters: "Filters",
    newFolderPlus: "+ New folder",
    searchFoldersPlaceholder: "Search folders",
    allFolders: "All folders",
    privateLabel: "Private",
    sharedWithN: "Shared with {n} people",
    joinFolder: "Join folder",
    details: "Details",
    openOriginalLink: "Open original link",
    noPreviewTitle: "No preview available",
    noPreviewSub: "Open the original link to view the content.",
    originalDescription: "Original post description",
    readMore: "Read more",
    showLess: "Show less",
    noReminderSet: "No reminder set",
    viewStatus: "View status",
    addTagPlus: "+ Add tag",
    myNote: "My note",
    edit: "Edit",
    addNotePlaceholder: "Add a note…",
    aiSourceSummary: "Summary from the source",
    pinned: "Pinned",
    pin: "Pin",
    unpin: "Unpin",
    prevPost: "Previous post",
    nextPost: "Next post",
    comments: "Comments",
    addCommentPlaceholder: "Add a comment…",
    connectAi: "Connect AI",
    useFreeAiSub: "Use Sherlink’s free AI service.",
    builtInFreeTier: "Built-in Free Tier",
    usesLeft: "{rem} of {total} uses left",
    connectAndTest: "Connect and test",
    connected: "Connected",
    settings: "Settings",
    notifications: "Notifications",
    notificationsSub: "Get notified at the time you set.",
    aiConnection: "AI connection",
    aiConnectionSub: "Manage providers, models, and API keys.",
    appearance: "Appearance",
    appearanceSub: "Choose a color theme.",
    language: "Language",
    languageSub: "Choose display language (ไทย / English)",
    accountSecurity: "Account and security",
    accountSecuritySub: "Manage your account, email, password, and Extension.",
    mcpTitle: "External AI (MCP)",
    mcpSubtitle: "Connect Gemini, Claude, ChatGPT, or Cursor to your Sherlink library",
    mcpMenuSub: "1-Click OAuth, connected AI apps, and Personal Access Tokens",
    mcpOneClickTitle: "1-Click AI Connection (OAuth 2.1 — Recommended)",
    mcpOneClickSub: "Paste this URL into Gemini Web, Claude Web, or ChatGPT to sign in via Sherlink OAuth without managing tokens.",
    mcpCopyUrl: "Copy URL",
    mcpConnectedAppsTitle: "Connected AI Apps",
    mcpConnectedEmpty: "No AI apps connected via OAuth 2.1 yet",
    mcpDisconnect: "Disconnect",
    mcpPatTitle: "Personal Access Tokens (jsi_live_...)",
    mcpPatSub: "For Cursor, Antigravity, VS Code, or clients using static Bearer headers.",
    mcpManualTitle: "Advanced: Manual OAuth Client ID & Secret",
    mcpManualSub: "Use when an AI client (e.g., Gemini Web manual mode) asks for Client ID, Client Secret, and a Redirect URL.",
    mcpConsentTitle: "Authorize AI app to access Sherlink?",
    mcpConsentAllow: "Allow Access",
    mcpConsentDeny: "Deny",
    infoHelp: "Information and help",
    helpFeedback: "Help and feedback",
    exportData: "Export saved data",
    exportDataSub: "Download your links as a CSV or JSON file.",
    exportCsv: "Export CSV",
    exportJson: "Export JSON",
    signOut: "Sign out",
    colorTheme: "Color theme",
    done: "Done",
    cancel: "Cancel",
    saveLink: "Save link",
    linkToSave: "Link to save",
    pasteLink: "Paste link",
    saveToFolder: "Save to folder",
    noFolderSelected: "No folder selected",
    tagsOptional: "Tags (optional)",
    noteOptional: "Note (optional)",
    createFolder: "Create folder",
    folderName: "Folder name",
    chooseCover: "Choose cover",
    save: "Save",
    close: "Close",
    confirm: "Confirm",
    favorites: "Favorites",
    viewOnly: "View only",
    uncategorized: "Uncategorized",
  },
};

export function localizeSystemFolderName(name, { asWatchLater = false } = {}) {
  const clean = String(name || "").trim();
  if (clean === "ยังไม่จัดหมวด") {
    return asWatchLater ? pickLang("รวมไว้ดูทีหลัง", "Watch Later") : t("uncategorized");
  }
  if (clean === "รวมไว้ดูทีหลัง") {
    return pickLang("รวมไว้ดูทีหลัง", "Watch Later");
  }
  return String(name || "");
}

export function t(key, vars = undefined, langOverride = null) {
  const lang = langOverride ? normalizeLang(langOverride) : getLang();
  const dict = STRINGS[lang] || STRINGS.th;
  let template = dict[key] ?? STRINGS.th[key] ?? key;
  if (vars && typeof vars === "object") {
    for (const [k, v] of Object.entries(vars)) {
      template = template.replaceAll(`{${k}}`, String(v ?? ""));
    }
  }
  return template;
}
