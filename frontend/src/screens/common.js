/**
 * Shared UI primitives: Bottom Nav · Rounded, Filter Chips, Link Card, and Post Action Dialogs.
 */
import { icons, escHtml, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { pickLang, t, localizeSystemFolderName } from "../i18n/index.js";
import {
  store,
  getFolderById,
  formatPlatformDisplayName,
  getItemFolderRole,
  canEditItemContent,
  canDeleteItem,
} from "../state/store.js";
import { formatCardDisplayTitle, isFolderSharedFlag } from "./links.js";

export { getItemFolderRole, canEditItemContent, canDeleteItem };

export function renderBottomNav(activeTab) {
  const tabs = [
    { id: "home", label: t("navHome"), icon: icons.home(22) },
    { id: "folders", label: t("navFolders"), icon: icons.folder(22) },
    { id: "ai", label: t("navAi"), icon: icons.bot(22) },
    { id: "profile", label: t("navProfile"), icon: icons.profile(22) },
  ];

  return `
    <div class="bottom-nav-wrap">
      <nav class="bottom-nav" aria-label="Primary navigation">
        ${tabs
          .map(
            (tab) => `
          <button class="nav-item ${activeTab === tab.id ? "active" : ""}" data-nav="${tab.id}">
            ${tab.icon}
            <span>${escHtml(tab.label)}</span>
          </button>`
          )
          .join("")}
      </nav>
    </div>
  `;
}

const PLATFORM_FILTER_CHIPS = [
  { id: "all", label: () => pickLang("ทุกแพลตฟอร์ม", "All platforms") },
  { id: "youtube", label: () => "YouTube" },
  { id: "tiktok", label: () => "TikTok" },
  { id: "instagram", label: () => "IG" },
  { id: "facebook", label: () => "Facebook" },
  { id: "x", label: () => "X" },
  { id: "website", label: () => pickLang("เว็บไซต์", "Website") },
];

const CONTENT_TYPE_FILTER_CHIPS = [
  { id: "all", label: () => pickLang("ทุกประเภท", "All types") },
  { id: "video", label: () => pickLang("วิดีโอ", "Video") },
  { id: "image", label: () => pickLang("รูปภาพ", "Image") },
  { id: "social", label: () => pickLang("โซเชียล", "Social") },
  { id: "article", label: () => pickLang("บทความ", "Article") },
];

export function renderAdvancedFilterToggle(scope = "home", state = null) {
  const ui = state?.ui || {};
  const isFolder = scope === "dark" || scope === "folder";
  const plat = isFolder ? ui.folderPlatformFilter || "all" : ui.homePlatformFilter || "all";
  const ctype = isFolder ? ui.folderContentTypeFilter || "all" : ui.homeContentTypeFilter || "all";
  const activeCount = (plat !== "all" ? 1 : 0) + (ctype !== "all" ? 1 : 0);
  const open = Boolean(ui.filterDrawerOpen);
  return `
    <button
      type="button"
      class="figma-filter-pill ${open || activeCount > 0 ? "active" : ""}"
      data-action="toggle-filter-drawer"
      data-filter-scope="${escHtml(scope)}"
      aria-expanded="${open ? "true" : "false"}"
    >
      ${icons.filter ? icons.filter(14) : ""}
      <span>${escHtml(t("filters"))}${activeCount > 0 ? ` (${activeCount})` : ""}</span>
    </button>
  `;
}

export function renderAdvancedFilterDrawer(scope = "home", state = null) {
  const ui = state?.ui || {};
  if (!ui.filterDrawerOpen) return "";
  const isFolder = scope === "dark" || scope === "folder";
  const activePlat = isFolder ? ui.folderPlatformFilter || "all" : ui.homePlatformFilter || "all";
  const activeType = isFolder ? ui.folderContentTypeFilter || "all" : ui.homeContentTypeFilter || "all";
  const scopeKey = isFolder ? "folder" : "home";
  return `
    <div class="advanced-filter-drawer" data-filter-drawer="${scopeKey}">
      <div class="advanced-filter-row">
        ${PLATFORM_FILTER_CHIPS.map(
          (p) => `
          <button
            type="button"
            class="figma-filter-pill ${activePlat === p.id ? "active" : ""}"
            data-set-platform-filter="${escHtml(p.id)}"
            data-filter-scope="${scopeKey}"
          >${escHtml(p.label())}</button>`
        ).join("")}
      </div>
      <div class="advanced-filter-row">
        ${CONTENT_TYPE_FILTER_CHIPS.map(
          (c) => `
          <button
            type="button"
            class="figma-filter-pill ${activeType === c.id ? "active" : ""}"
            data-set-content-type-filter="${escHtml(c.id)}"
            data-filter-scope="${scopeKey}"
          >${escHtml(c.label())}</button>`
        ).join("")}
      </div>
    </div>
  `;
}

export function renderFilterChips(activeFilter, styleVariant = "home", state = null) {
  const chips = [
    { id: "all", label: t("filterAll") },
    { id: "unread", label: t("filterUnviewed") },
    { id: "read", label: t("filterViewed") },
    { id: "favorite", label: t("navFavorites"), hasCherry: true },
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
      ${state ? renderAdvancedFilterToggle(styleVariant, state) : ""}
    </div>
    ${state ? renderAdvancedFilterDrawer(styleVariant, state) : ""}
  `;
}

export function resolveItemThumbnail(item) {
  return resolveMediaThumbUrl(item);
}

function renderCardEngagementRow(item, _folderContextId, _folder) {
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
  canEdit = true,
  actionsClass,
  favClass,
  kebabClass,
  kebabStyle = "",
  kebabSize = 16,
  menuFolderAttr = "",
  kebabTitle = pickLang("ตัวเลือกเพิ่มเติม", "More options"),
}) {
  return `
    <div class="${actionsClass}">
      ${
        showPin && canEdit
          ? `<button type="button" class="pin-btn ${isPinned ? "active" : ""}" data-toggle-pin="${safeId}" title="${escHtml(isPinned ? t("unpin") : t("pin"))}">
               ${icons.pin(15)}
             </button>`
          : ""
      }
      ${
        canEdit
          ? `<button type="button" class="${favClass} ${favorite ? "active" : ""}" data-toggle-fav="${safeId}" title="${escHtml(t("navFavorites"))}">
               ${icons.cherry(18)}
             </button>`
          : ""
      }
      <button type="button" class="${kebabClass}"${kebabStyle ? ` style="${kebabStyle}"` : ""} data-open-post-menu="${safeId}"${menuFolderAttr} title="${escHtml(kebabTitle)}">
        ${icons.kebab(kebabSize)}
      </button>
    </div>`;
}

export function renderLinkCard(item, { folderContextId = null, selected = false, variant = "folder" } = {}) {
  const folder = getFolderById(item.folderId);
  const folders = store.state?.data?.folders || [];
  const currentUserId = store.state?.data?.user?.id || null;
  const canEdit = canEditItemContent(item, folders, currentUserId);
  const isRead = item.status === "read";
  const statusLabel = isRead ? t("filterViewed") : t("filterUnviewed");
  const safeId = escHtml(item.id);
  const thumbImg = resolveItemThumbnail(item);
  const cardTitle = formatCardDisplayTitle(item);
  const showPin = Boolean(
    folderContextId &&
      item?.folderId &&
      canEdit
  );
  const isPinned = Boolean(item.isPinned ?? item.is_pinned);
  const showPinnedBadge = Boolean(folderContextId && item?.folderId && isPinned);
  const pinnedBadgeHtml = showPinnedBadge
    ? `<span class="pinned-badge">${icons.pin(11)}<span>${escHtml(t("pinned"))}</span></span>`
    : "";
  const engagementRowHtml = renderCardEngagementRow(item, folderContextId, folder);

  if (variant === "figma-home") {
    return `
      <div class="figma-link-card" data-link-card="${safeId}">
        <div class="figma-link-thumb" data-open-link="${safeId}">
          ${thumbImg ? `<img src="${escHtml(thumbImg)}" alt="" />` : `<div class="figma-link-thumb-fallback">${icons.link(18)}</div>`}
        </div>
        <div class="figma-link-main" data-open-link="${safeId}">
          <div class="figma-link-platform">${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")}</div>
          <div class="figma-link-title">${escHtml(cardTitle)}</div>
          <div class="figma-link-meta">${escHtml(folder?.name ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : pickLang("ยังไม่จัดหมวด", "Uncategorized"))} · ${escHtml(statusLabel)}</div>
          ${engagementRowHtml}
        </div>
        ${renderCardActions({
          safeId,
          favorite: item.favorite,
          canEdit,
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
    const pcRowCls = [
      "pc-link-row",
      isRead ? "is-read" : "",
      selected ? "selected" : "",
      showPinnedBadge ? "is-pinned" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const uncategorizedLabel = pickLang("ยังไม่จัดหมวด", "Uncategorized");
    return `
      <div
        class="${pcRowCls}"
        data-select-web-link="${safeId}"
      >
        <div class="pc-link-thumb">${thumbImg ? `<img src="${escHtml(thumbImg)}" alt="" />` : `<span class="link-thumb-fallback-icon" aria-hidden="true">${icons.link(20)}</span>`}</div>
        <div class="pc-link-info">
          <span class="pc-link-platform">${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")}${pinnedBadgeHtml}</span>
          <strong class="pc-link-title">${escHtml(cardTitle)}</strong>
          <span class="pc-link-meta">${escHtml(folder?.name ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : uncategorizedLabel)} · ${escHtml(statusLabel)}</span>
          ${engagementRowHtml}
        </div>
        ${renderCardActions({
          safeId,
          favorite: item.favorite,
          isPinned,
          showPin,
          canEdit,
          actionsClass: "pc-link-row-actions",
          favClass: "figma-fav-icon",
          kebabClass: "link-more-btn",
          kebabSize: 17,
          menuFolderAttr: folderContextId ? ` data-menu-folder="${escHtml(folderContextId)}"` : "",
        })}
      </div>`;
  }

  const folderLabel = folder ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : pickLang("ยังไม่จัดหมวด", "Uncategorized");

  return `
    <div class="link-card${selected ? " selected" : ""}${showPinnedBadge ? " is-pinned" : ""}" data-link-card="${safeId}">
      <div class="link-thumb" data-open-link="${safeId}">
        ${
          thumbImg
            ? `<img src="${escHtml(thumbImg)}" alt="" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover;" />`
            : folder?.cover
            ? `<img src="${escHtml(safeImgUrl(folder.cover))}" alt="" style="opacity:0.38; position:absolute; inset:0; width:100%; height:100%; object-fit:cover;" />`
            : `<span class="link-thumb-fallback-icon" aria-hidden="true">${icons.link(20)}</span>`
        }
      </div>
      <div class="link-body" data-open-link="${safeId}">
        <p class="link-platform" style="margin:0;display:flex;align-items:center;gap:6px;flex-wrap:wrap;"><span>${escHtml(formatPlatformDisplayName(item.platform, item.url))}</span>${pinnedBadgeHtml}</p>
        <p class="link-title">${escHtml(cardTitle)}</p>
        <p class="link-sub">
          <span>${escHtml(folderLabel)} · ${escHtml(statusLabel)}</span>
        </p>
        ${engagementRowHtml}
      </div>
      ${renderCardActions({
        safeId,
        favorite: item.favorite,
        isPinned,
        showPin,
        canEdit,
        actionsClass: "link-actions",
        favClass: "cherry-btn",
        kebabClass: "icon-btn",
        kebabStyle: "width:30px;height:30px;color:var(--ink-secondary);",
        kebabSize: 16,
        menuFolderAttr: ` data-menu-folder="${escHtml(folderContextId || "")}"`,
        kebabTitle: pickLang("เมนูโพสต์", "Post menu"),
      })}
    </div>
  `;
}

export function renderPostMenuAndDialog(ui, links, folders = [], currentUserId = null) {
  const sheet = ui.activeSheet;
  if (!sheet) return "";

  if (sheet.type === "postMenu") {
    const item = links.find((l) => l.id === sheet.linkId);
    if (!item) return "";
    const allowDeleteOrMove = canDeleteItem(item, folders, currentUserId);
    const allowEdit = canEditItemContent(item, folders, currentUserId);
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet">
          <div class="sheet-handle"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong style="font-size:17px;">${escHtml(pickLang("เมนูโพสต์", "Post menu"))}</strong>
            <button class="icon-btn" data-close-sheet="1">${icons.close(17)}</button>
          </div>
          <p class="tiny-hint" style="margin:0;">${escHtml(item.title)}</p>
          <div class="settings-card">
            ${
              allowDeleteOrMove
                ? `<button class="settings-row" data-open-move-folder="${escHtml(item.id)}">
                     <span>${escHtml(pickLang("ย้ายไปโฟลเดอร์อื่น", "Move to another folder"))}</span>
                     ${icons.chevronRight(16)}
                   </button>
                   <button class="settings-row" style="color:var(--theme-accent-text);font-weight:700;" data-confirm-delete-post="${escHtml(item.id)}" data-delete-mode="delete" data-folder-id="${escHtml(sheet.folderContextId || "")}">
                     <span>${escHtml(pickLang("ลบโพสต์", "Delete post"))}</span>
                     ${icons.close(16)}
                   </button>`
                : `<div class="settings-row" style="cursor:default;color:var(--ink-secondary);font-size:13px;">
                     <span>${escHtml(allowEdit ? pickLang("เฉพาะเจ้าของโพสต์หรือเจ้าของโฟลเดอร์ที่ย้ายหรือลบได้", "Only the post or folder owner can move or delete") : pickLang("คุณมีสิทธิ์ดูอย่างเดียวในโฟลเดอร์นี้", "You have view-only access in this folder"))}</span>
                   </div>`
            }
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
            <h3 class="figma-picker-title" style="margin:0;">${escHtml(pickLang("ย้ายไปโฟลเดอร์อื่น", "Move to another folder"))}</h3>
            <button class="icon-btn" data-close-sheet="1">${icons.close(17)}</button>
          </div>
          <p class="tiny-hint" style="margin:0 0 12px 0;">${escHtml(item.title)}</p>
          <div class="figma-picker-list">
            <button
              type="button"
              class="figma-picker-option ${!item.folderId ? "selected" : ""}"
              data-move-post-folder="__none__"
            >${escHtml(pickLang("ไม่ใส่โฟลเดอร์ (รวมไว้ดูทีหลัง)", "No folder (Watch Later)"))}</button>
            ${(folders || [])
              .map((f) => {
                const active = item.folderId === f.id;
                const label = localizeSystemFolderName(f.name, { asWatchLater: true });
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
            ${escHtml(isRemove ? pickLang("นำออกจากโฟลเดอร์?", "Remove from folder?") : pickLang("ลบโพสต์นี้ไหม?", "Delete this post?"))}
          </h3>
          <p style="margin:0;font-size:14px;font-weight:600;color:var(--ink-primary);">${escHtml(item.title)}</p>
          <p style="margin:0;font-size:13px;color:var(--ink-secondary);">
            ${
              isRemove
                ? pickLang("โพสต์นี้จะถูกนำออกจากโฟลเดอร์ปัจจุบัน", "This post will be removed from the current folder")
                : pickLang("โพสต์นี้จะถูกลบออกจากรายการที่บันทึกไว้อย่างถาวร", "This post will be permanently deleted from your saved items")
            }
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <button class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button class="btn-accent-pill lg" data-execute-delete-post="${escHtml(item.id)}" data-delete-mode="${escHtml(sheet.mode)}">
              ${escHtml(isRemove ? pickLang("นำออก", "Remove") : pickLang("ลบโพสต์", "Delete post"))}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}
