/**
 * Pure-TS bilingual dictionary and Thai-safe avatar initial helper for Sherlink Mobile.
 * Zero `react-native` top-level imports so Node `--test` can import this module directly.
 */
import { getCachedLanguage, loadLanguage, saveLanguage, subscribeLanguage, type AppLanguage } from "./storage";

export { getCachedLanguage, loadLanguage, saveLanguage, subscribeLanguage, type AppLanguage };

/**
 * Thai-safe avatar initial: skips leading Thai preposed vowels (`เ แ โ ใ ไ`)
 * and combining marks (`\u0E31`, `\u0E34-\u0E3A`, `\u0E47-\u0E4E`) so names like
 * "เก้า" -> "ก" and "แอม" -> "อ".
 */
export function getAvatarInitial(name?: string | null, email?: string | null): string {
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

export function pickMobileLang(lang: AppLanguage, th: string, en: string): string {
  return lang === "en" ? en : th;
}

export const MOBILE_STRINGS: Record<AppLanguage, Record<string, string>> = {
  th: {
    brandSlogan: "เซฟลิงก์ที่ชอบ กลับมาดูได้ทุกเมื่อ",
    navHome: "หน้าหลัก",
    navFolders: "โฟลเดอร์",
    navAi: "AI",
    navProfile: "โปรไฟล์",
    signIn: "เข้าสู่ระบบ",
    signInSub: "เปิดคลังลิงก์ โฟลเดอร์ และรายการชื่นชอบของคุณ",
    signInWithEmail: "เข้าสู่ระบบด้วยอีเมล",
    continueWithGoogle: "ดำเนินการต่อด้วย Google",
    noAccountYet: "ยังไม่มีบัญชีใช่ไหม?",
    signUp: "สมัครใช้งาน",
    back: "กลับ",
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
    newFolderPlus: "+ โฟลเดอร์ใหม่",
    searchFoldersPlaceholder: "ค้นหาโฟลเดอร์",
    allFolders: "โฟลเดอร์ทั้งหมด",
    privateLabel: "ส่วนตัว",
    sharedWithN: "แชร์ {n} คน",
    details: "รายละเอียด",
    openOriginalLink: "เปิดลิงก์ต้นฉบับ",
    pinned: "ปักหมุด",
    pin: "ปักหมุด",
    unpin: "ถอนหมุด",
    connectAi: "เชื่อมต่อ AI",
    settings: "การตั้งค่า",
    notifications: "การแจ้งเตือน",
    aiConnection: "การเชื่อมต่อ AI",
    appearance: "รูปแบบการแสดงผล",
    language: "ภาษา",
    languageSub: "เลือกภาษาที่แสดงผล (ไทย / English)",
    accountSecurity: "บัญชีและความปลอดภัย",
    infoHelp: "ข้อมูลและความช่วยเหลือ",
    helpFeedback: "ศูนย์ช่วยเหลือและแจ้งปัญหา",
    exportData: "ส่งออกข้อมูลที่บันทึกไว้",
    exportCsv: "ส่งออก CSV",
    exportJson: "ส่งออก JSON",
    signOut: "ออกจากระบบ",
    done: "เสร็จสิ้น",
    cancel: "ยกเลิก",
    retry: "ลองใหม่",
    prevPost: "โพสต์ก่อนหน้า",
    nextPost: "โพสต์ถัดไป",
    releaseForPrev: "ปล่อยเพื่อดูโพสต์ก่อนหน้า",
    releaseForNext: "ปล่อยเพื่อดูโพสต์ถัดไป",
    pullMorePrev: "ดึงลงอีกนิดเพื่อดูโพสต์ก่อนหน้า",
    pullMoreNext: "ดึงขึ้นอีกนิดเพื่อดูโพสต์ถัดไป",
    atFirstPost: "อยู่โพสต์แรกแล้ว",
    atLatestPost: "อยู่โพสต์ล่าสุดแล้ว",
    viewOnly: "ดูอย่างเดียว",
    filters: "ตัวกรอง",
    allPlatforms: "ทุกแพลตฟอร์ม",
    allTypes: "ทุกประเภท",
    resetFilters: "ล้างตัวกรอง",
    typeVideo: "วิดีโอ",
    typeImage: "รูปภาพ",
    typeSocial: "โซเชียล",
    typeArticle: "บทความ",
    website: "เว็บไซต์",
    uncategorized: "ยังไม่จัดหมวด",
    watchLater: "รวมไว้ดูทีหลัง",
    noMatchingLinks: "ยังไม่มีลิงก์ที่ตรงกับตัวกรอง",
    noMatchingFolders: "ไม่พบโฟลเดอร์ที่ตรงกับคำค้นหา",
    noMatchingFolderLinks: "ยังไม่มีลิงก์ที่ตรงกับตัวกรองในโฟลเดอร์นี้",
    itemsCount: "{n} รายการ",
    linksCount: "{n} ลิงก์",
    sharedFolderLabel: "โฟลเดอร์ที่แชร์",
    createFirstFolder: "สร้างโฟลเดอร์แรกของคุณ",
    mcpTitle: "เชื่อมต่อ AI ภายนอก (MCP)",
    mcpMenuSub: "OAuth 1 คลิก แอปที่เชื่อมต่อ และ Personal Access Tokens",
    mcpOneClickTitle: "เชื่อมต่ออัตโนมัติ (OAuth 2.1 — แนะนำ)",
    mcpConnectedAppsTitle: "แอป AI ที่เชื่อมต่ออยู่",
    mcpConnectedEmpty: "ยังไม่มีแอป AI ที่เชื่อมต่อผ่าน OAuth 2.1",
    mcpDisconnect: "ยกเลิกการเชื่อมต่อ",
    mcpPatTitle: "Personal Access Tokens (jsi_live_...)",
    mcpManualTitle: "ขั้นสูง: สร้าง OAuth Client ID & Secret แบบกรอกเอง",
  },
  en: {
    brandSlogan: "Save what you love. Come back to it anytime.",
    navHome: "Home",
    navFolders: "Folders",
    navAi: "AI",
    navProfile: "Profile",
    signIn: "Sign in",
    signInSub: "Open your library of saved links, folders, and favorites.",
    signInWithEmail: "Sign in with email",
    continueWithGoogle: "Continue with Google",
    noAccountYet: "New to Sherlink?",
    signUp: "Sign up",
    back: "Back",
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
    newFolderPlus: "+ New folder",
    searchFoldersPlaceholder: "Search folders",
    allFolders: "All folders",
    privateLabel: "Private",
    sharedWithN: "Shared with {n} people",
    details: "Details",
    openOriginalLink: "Open original link",
    pinned: "Pinned",
    pin: "Pin",
    unpin: "Unpin",
    connectAi: "Connect AI",
    settings: "Settings",
    notifications: "Notifications",
    aiConnection: "AI connection",
    appearance: "Appearance",
    language: "Language",
    languageSub: "Choose display language (ไทย / English)",
    accountSecurity: "Account and security",
    infoHelp: "Information and help",
    helpFeedback: "Help and feedback",
    exportData: "Export saved data",
    exportCsv: "Export CSV",
    exportJson: "Export JSON",
    signOut: "Sign out",
    done: "Done",
    cancel: "Cancel",
    retry: "Retry",
    prevPost: "Previous post",
    nextPost: "Next post",
    releaseForPrev: "Release to view previous post",
    releaseForNext: "Release to view next post",
    pullMorePrev: "Pull down further for previous post",
    pullMoreNext: "Pull up further for next post",
    atFirstPost: "Already at first post",
    atLatestPost: "Already at latest post",
    viewOnly: "View only",
    filters: "Filters",
    allPlatforms: "All platforms",
    allTypes: "All types",
    resetFilters: "Reset filters",
    typeVideo: "Video",
    typeImage: "Image",
    typeSocial: "Social",
    typeArticle: "Article",
    website: "Website",
    uncategorized: "Uncategorized",
    watchLater: "Watch Later",
    noMatchingLinks: "No matching links",
    noMatchingFolders: "No matching folders found",
    noMatchingFolderLinks: "No matching links in this folder",
    itemsCount: "{n} items",
    linksCount: "{n} links",
    sharedFolderLabel: "Shared folder",
    createFirstFolder: "Create your first folder",
    mcpTitle: "External AI (MCP)",
    mcpMenuSub: "1-Click OAuth, connected AI apps, and Personal Access Tokens",
    mcpOneClickTitle: "1-Click AI Connection (OAuth 2.1 — Recommended)",
    mcpConnectedAppsTitle: "Connected AI Apps",
    mcpConnectedEmpty: "No AI apps connected via OAuth 2.1 yet",
    mcpDisconnect: "Disconnect",
    mcpPatTitle: "Personal Access Tokens (jsi_live_...)",
    mcpManualTitle: "Advanced: Manual OAuth Client ID & Secret",
  },
};

export function translate(
  lang: AppLanguage,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const dict = MOBILE_STRINGS[lang] || MOBILE_STRINGS.th;
  let out = dict[key] ?? MOBILE_STRINGS.th[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.split(`{${k}}`).join(String(v ?? ""));
    }
  }
  return out;
}
