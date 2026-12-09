/**
 * Shared UI primitives: Bottom Nav · Rounded, Filter Chips, Link Card, and Post Action Dialogs.
 */
import { icons, escHtml, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { getFolderById, formatPlatformDisplayName } from "../state/store.js";
import { formatCardDisplayTitle, isFolderSharedFlag } from "./links.js";

export function renderBottomNav(activeTab) {
  const tabs = [
    { id: "home", label: "หน้าหลัก", icon: icons.home(22) },
    { id: "folders", label: "โฟลเดอร์", icon: icons.folder(22) },
    { id: "ai", label: "AI", icon: icons.bot(22) },
    { id: "profile", label: "โปรไฟล์", icon: icons.profile(22) },
  ];

  return `
    <div class="bottom-nav-wrap">
      <nav class="bottom-nav" aria-label="Primary navigation">
        ${tabs
          .map(
            (t) => `
          <button class="nav-item ${activeTab === t.id ? "active" : ""}" data-nav="${t.id}">
            ${t.icon}
            <span>${t.label}</span>
          </button>`
          )
          .join("")}
      </nav>
    </div>
  `;
}

const PLATFORM_FILTER_CHIPS = [
  { id: "all", label: "ทุกแพลตฟอร์ม" },
  { id: "youtube", label: "YouTube" },
  { id: "tiktok", label: "TikTok" },
  { id: "instagram", label: "IG" },
  { id: "facebook", label: "Facebook" },
  { id: "x", label: "X" },
  { id: "website", label: "เว็บไซต์" },
];

const CONTENT_TYPE_FILTER_CHIPS = [
  { id: "all", label: "ทุกประเภท" },
  { id: "video", label: "วิดีโอ" },
  { id: "image", label: "รูปภาพ" },
  { id: "social", label: "โซเชียล" },
  { id: "article", label: "บทความ" },
];

export function renderAdvancedFilterToggle() {
  return "";
}

export function renderAdvancedFilterDrawer() {
  return "";
}

export function renderFilterChips(activeFilter, styleVariant = "home", state = null) {
  const chips = [
    { id: "all", label: "ทั้งหมด" },
    { id: "unread", label: "ยังไม่ได้ดู" },
    { id: "read", label: "ดูแล้ว" },
    { id: "favorite", label: "ชื่นชอบ", hasCherry: true },
  ];

  return `
    <div class="chip-row">
      ${chips
        .map((c) => {
          let cls = "filter-chip";
          if (activeFilter === c.id) {
            if (c.id === "favorite") cls += " active-fav";
            else cls += styleVariant === "dark" ? " active-dark" : " active-home";
          }
          const cherryHtml = c.hasCherry
            ? `<span style="color: var(--theme-swatch); display:inline-flex;">${icons.cherry(15)}</span>`
            : "";
          return `
            <button class="${cls}" data-filter-chip="${c.id}" data-filter-scope="${styleVariant}">
              ${cherryHtml}
              <span>${c.label}</span>
            </button>`;
        })
        .join("")}
    </div>
  `;
}

export function resolveItemThumbnail(item) {
  return resolveMediaThumbUrl(item);
}

function renderCardEngagementRow(item, folderContextId, folder) {
  if (!folderContextId || !isFolderSharedFlag(folder)) return "";
  const commentCount = Number(item?.commentCount ?? item?.comment_count ?? 0);
  const reactions = Array.isArray(item?.reactionSummary)
    ? item.reactionSummary
    : Array.isArray(item?.reaction_summary)
      ? item.reaction_summary
      : [];
  const topReactions = reactions.filter((r) => r && r.emoji && Number(r.count || 0) > 0).slice(0, 2);
  if (commentCount <= 0 && topReactions.length === 0) return "";
  return `
    <div class="card-engagement-row">
      ${
        commentCount > 0
          ? `<span class="card-engagement-pill">${icons.chat(11)}<span>${commentCount}</span></span>`
          : ""
      }
      ${topReactions
        .map(
          (r) =>
            `<span class="card-engagement-pill">${escHtml(r.emoji)}<span>${Number(r.count)}</span></span>`
        )
        .join("")}
    </div>`;
}

function renderCardActions({
  safeId,
  favorite,
  isPinned = false,
  showPin = false,
  actionsClass,
  favClass,
  kebabClass,
  kebabStyle = "",
  kebabSize = 16,
  menuFolderAttr = "",
  kebabTitle = "ตัวเลือกเพิ่มเติม",
}) {
  return `
    <div class="${actionsClass}">
      ${
        showPin
          ? `<button type="button" class="pin-btn ${isPinned ? "active" : ""}" data-toggle-pin="${safeId}" title="${isPinned ? "ถอนหมุด" : "ปักหมุด"}">
               ${icons.pin(15)}
             </button>`
          : ""
      }
      <button type="button" class="${favClass} ${favorite ? "active" : ""}" data-toggle-fav="${safeId}" title="ชื่นชอบ">
        ${icons.cherry(18)}
      </button>
      <button type="button" class="${kebabClass}"${kebabStyle ? ` style="${kebabStyle}"` : ""} data-open-post-menu="${safeId}"${menuFolderAttr} title="${kebabTitle}">
        ${icons.kebab(kebabSize)}
      </button>
    </div>`;
}

export function renderLinkCard(item, { folderContextId = null, selected = false, variant = "folder" } = {}) {
  const folder = getFolderById(item.folderId);
  const isRead = item.status === "read";
  const statusLabel = isRead ? "ดูแล้ว" : "ยังไม่ได้ดู";
  const safeId = escHtml(item.id);
  const thumbImg = resolveItemThumbnail(item);
  const cardTitle = formatCardDisplayTitle(item);
  const showPin = Boolean(
    folderContextId &&
      item?.folderId &&
      String(folder?.role || "").trim().toLowerCase() !== "viewer"
  );
  const isPinned = Boolean(item.isPinned ?? item.is_pinned);
  const showPinnedBadge = Boolean(folderContextId && item?.folderId && isPinned);
  const pinnedBadgeHtml = showPinnedBadge
    ? `<span class="pinned-badge">${icons.pin(11)}<span>ปักหมุด</span></span>`
    : "";
  const engagementRowHtml = renderCardEngagementRow(item, folderContextId, folder);

  if (variant === "figma-home") {
    return `
      <div class="figma-link-card" data-link-card="${safeId}">
        <div class="figma-link-thumb" data-open-link="${safeId}">
          ${thumbImg ? `<img src="${escHtml(thumbImg)}" alt="" />` : ""}
        </div>
        <div class="figma-link-main" data-open-link="${safeId}">
          <div class="figma-link-platform">${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")}</div>
          <div class="figma-link-title">${escHtml(cardTitle)}</div>
          <div class="figma-link-meta">${escHtml(folder?.name || "ยังไม่จัดหมวด")} · ${statusLabel}</div>
        </div>
        ${renderCardActions({
          safeId,
          favorite: item.favorite,
          actionsClass: "figma-link-actions",
          favClass: "cherry-btn",
          kebabClass: "icon-btn",
          kebabStyle: "width:30px;height:30px;color:var(--ink-secondary);",
          kebabSize: 16,
        })}
      </div>
    `;
  }

  if (variant === "pc-row") {
    const code = (item?.platform || "WEB").slice(0, 3).toUpperCase();
    const pcRowCls = [
      "pc-link-row",
      isRead ? "is-read" : "",
      selected ? "selected" : "",
      showPinnedBadge ? "is-pinned" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `
      <div
        class="${pcRowCls}"
        data-select-web-link="${safeId}"
      >
        <div class="pc-link-thumb">${thumbImg ? `<img src="${escHtml(thumbImg)}" alt="" />` : `<span>${escHtml(code)}</span>`}</div>
        <div class="pc-link-info">
          <span class="pc-link-platform">${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")}${pinnedBadgeHtml}</span>
          <strong class="pc-link-title">${escHtml(cardTitle)}</strong>
          <span class="pc-link-meta">${escHtml(folder?.name || "ทั่วไป")} · ${statusLabel}</span>
          ${engagementRowHtml}
        </div>
        ${renderCardActions({
          safeId,
          favorite: item.favorite,
          isPinned,
          showPin,
          actionsClass: "pc-link-row-actions",
          favClass: "figma-fav-icon",
          kebabClass: "link-more-btn",
          kebabSize: 17,
          menuFolderAttr: folderContextId ? ` data-menu-folder="${escHtml(folderContextId)}"` : "",
        })}
      </div>`;
  }

  const folderLabel = folder ? folder.name : "ทั่วไป";
  const thumbCode = (item.platform || "WEB").slice(0, 3).toUpperCase();

  return `
    <div class="link-card${selected ? " selected" : ""}${showPinnedBadge ? " is-pinned" : ""}" data-link-card="${safeId}">
      <div class="link-thumb" data-open-link="${safeId}">
        ${
          thumbImg
            ? `<img src="${escHtml(thumbImg)}" alt="" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover;" />`
            : folder?.cover
            ? `<img src="${escHtml(safeImgUrl(folder.cover))}" alt="" style="opacity:0.38; position:absolute; inset:0; width:100%; height:100%; object-fit:cover;" />`
            : `<span style="font-size:11px; font-weight:700; color:var(--ink-secondary);">${escHtml(thumbCode)}</span>`
        }
      </div>
      <div class="link-body" data-open-link="${safeId}">
        <p class="link-platform" style="margin:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><span>${escHtml(formatPlatformDisplayName(item.platform, item.url))}</span>${pinnedBadgeHtml}</p>
        <p class="link-title">${escHtml(cardTitle)}</p>
        <p class="link-sub">
          <span>${escHtml(folderLabel)} · ${statusLabel}</span>
        </p>
        ${engagementRowHtml}
      </div>
      ${renderCardActions({
        safeId,
        favorite: item.favorite,
        isPinned,
        showPin,
        actionsClass: "link-actions",
        favClass: "cherry-btn",
        kebabClass: "icon-btn",
        kebabStyle: "width:30px;height:30px;color:var(--ink-secondary);",
        kebabSize: 16,
        menuFolderAttr: ` data-menu-folder="${escHtml(folderContextId || "")}"`,
        kebabTitle: "เมนูโพสต์",
      })}
    </div>
  `;
}

export function renderPostMenuAndDialog(ui, links, folders = []) {
  const sheet = ui.activeSheet;
  if (!sheet) return "";

  if (sheet.type === "postMenu") {
    const item = links.find((l) => l.id === sheet.linkId);
    if (!item) return "";
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:17px;">เมนูโพสต์</strong>
            <button class="icon-btn" data-close-sheet="1">${icons.close(17)}</button>
          </div>
          <p class="tiny-hint" style="margin:0;">${escHtml(item.title)}</p>
          <div class="settings-card">
            <button class="settings-row" data-open-move-folder="${escHtml(item.id)}">
              <span>ย้ายไปโฟลเดอร์อื่น</span>
              ${icons.chevronRight(16)}
            </button>
            <button class="settings-row" style="color:var(--theme-accent-text);font-weight:700;" data-confirm-delete-post="${escHtml(item.id)}" data-delete-mode="delete" data-folder-id="${escHtml(sheet.folderContextId || "")}">
              <span>ลบโพสต์</span>
              ${icons.close(16)}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  if (sheet.type === "movePostFolder") {
    const item = links.find((l) => l.id === sheet.linkId);
    if (!item) return "";
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-white-sheet">
          <div class="figma-sheet-handle" data-close-sheet="1"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
            <h3 class="figma-picker-title" style="margin:0;">ย้ายไปโฟลเดอร์อื่น</h3>
            <button class="icon-btn" data-close-sheet="1">${icons.close(17)}</button>
          </div>
          <p class="tiny-hint" style="margin:0 0 12px 0;">${escHtml(item.title)}</p>
          <div class="figma-picker-list">
            <button
              type="button"
              class="figma-picker-option ${!item.folderId ? "selected" : ""}"
              data-move-post-folder="__none__"
            >ไม่ใส่โฟลเดอร์ (รวมไว้ดูทีหลัง)</button>
            ${(folders || [])
              .map((f) => {
                const active = item.folderId === f.id;
                const label = f.name === "ยังไม่จัดหมวด" ? "รวมไว้ดูทีหลัง" : f.name;
                return `
                  <button
                    type="button"
                    class="figma-picker-option ${active ? "selected" : ""}"
                    data-move-post-folder="${escHtml(f.id)}"
                  >${escHtml(label)}</button>`;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  if (sheet.type === "deletePostDialog") {
    const item = links.find((l) => l.id === sheet.linkId);
    if (!item) return "";
    const isRemove = sheet.mode === "removeFromFolder";
    return `
      <div class="modal-backdrop center" data-close-sheet="1">
        <div class="center-dialog">
          <h3 style="margin:0;font-size:19px;color:var(--ink-primary);">
            ${isRemove ? "นำออกจากโฟลเดอร์?" : "ลบโพสต์นี้ไหม?"}
          </h3>
          <p style="margin:0;font-size:14px;font-weight:600;color:var(--ink-primary);">${escHtml(item.title)}</p>
          <p style="margin:0;font-size:13px;color:var(--ink-secondary);">
            ${
              isRemove
                ? "โพสต์นี้จะถูกนำออกจากโฟลเดอร์ปัจจุบัน"
                : "โพสต์นี้จะถูกลบออกจากรายการที่บันทึกไว้อย่างถาวร"
            }
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <button class="btn-outline-pill" data-close-sheet="1">ยกเลิก</button>
            <button class="btn-accent-pill lg" data-execute-delete-post="${escHtml(item.id)}" data-delete-mode="${escHtml(sheet.mode)}">
              ${isRemove ? "นำออก" : "ลบโพสต์"}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}
