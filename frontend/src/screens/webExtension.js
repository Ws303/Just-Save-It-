/**
 * Desktop PC Web UI (Figma 383:8963 — Cherry Split Auth & 2-Column Workspace + Dedicated 2-Card Link Detail)
 * + E1 Browser Extension Quick Save Popup (51:248).
 */
import { icons, escHtml, safeHrefUrl, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { getAvatarInitial, pickLang, t } from "../i18n/index.js";
import {
  canEditItemContent,
  filterLinks,
  formatPlatformDisplayName,
  getFolderById,
  getFolderCount,
  getLinkById,
  sortFolderLinksPinnedFirst,
} from "../state/store.js";
import { renderWebAuthView } from "./auth.js";
import { renderNotificationsFullScreen } from "./home.js";
import {
  renderFilterChips,
  renderLinkCard,
  renderAdvancedFilterToggle,
  renderAdvancedFilterDrawer,
} from "./common.js";
import { renderAiPanelBody } from "./ai.js";
import {
  WATCH_LATER_FOLDER_ID,
  isWatchLaterFolder,
  computeWebFolderShareState,
  getLinksForFolderDetail,
  resolveFolderDetailTarget,
} from "./folders.js";
import { renderProfileBody, renderDisplayBody, renderSecurityBody, renderHelpBody } from "./profile.js";
import {
  canEditItemTitle,
  canPinItemInFolder,
  formatPostDetailTitleAndDesc,
  renderLinkDetailModals,
  renderOriginalDescriptionBlock,
  renderRichPreviewBox,
  renderSavedPreviewScreen,
  renderSharedEngagementSection,
  resolveDetailNavIds,
} from "./links.js";

function renderDesktopFolderThumb(folder, allLinks = [], isWatchLater = false) {
  const customCover = !isWatchLater ? safeImgUrl(folder?.cover) : "";
  if (customCover) {
    return `<img src="${escHtml(customCover)}" alt="${escHtml(folder?.name || "")}" />`;
  }

  const linkThumbs = (allLinks || [])
    .filter((l) => (isWatchLater ? !l.folderId || l.folderId === folder?.id : l.folderId === folder?.id))
    .map((l) => resolveMediaThumbUrl(l))
    .filter(Boolean)
    .slice(0, 4);

  if (isWatchLater || linkThumbs.length >= 2) {
    const slots = [0, 1, 2, 3];
    return `
      <div class="pc-folder-collage">
        ${slots
          .map((idx) => {
            const src = linkThumbs[idx] || "";
            return src
              ? `<div class="pc-folder-collage-cell"><img src="${escHtml(src)}" alt="" /></div>`
              : `<div class="pc-folder-collage-cell"><span>${icons.imagePlaceholder(14)}</span></div>`;
          })
          .join("")}
      </div>
    `;
  }

  if (linkThumbs[0]) {
    return `<img src="${escHtml(linkThumbs[0])}" alt="${escHtml(folder?.name || "")}" />`;
  }
  return `<div class="pc-folder-cover-empty">${icons.folder(26)}</div>`;
}

function renderDesktopFolderCard(folder, allLinks, activeFolderId, options = {}) {
  const isWatchLater = Boolean(options.isWatchLater);
  const selected = !isWatchLater && folder.id === activeFolderId;
  const count = isWatchLater ? Number(options.watchLaterCount || 0) : getFolderCount(folder);
  const isSharedNonOwner =
    !isWatchLater && Boolean(folder?.role && String(folder.role).trim().toLowerCase() !== "owner");
  const shareLabel = isWatchLater
    ? "ยังไม่จัดหมวด"
    : folder.sharedCount > 0
      ? `แชร์ ${folder.sharedCount} คน`
      : isSharedNonOwner
        ? "โฟลเดอร์ที่แชร์"
        : "ส่วนตัว";
  const clickAttr = `data-open-folder="${escHtml(folder.id)}"`;

  return `
    <div class="pc-folder-card figma-style ${selected ? "active" : ""}" ${clickAttr} role="button" tabindex="0">
      <div class="pc-folder-info">
        <div class="pc-folder-info-text">
          <strong>${escHtml(folder.name)}</strong>
          <span>${count} รายการ</span>
          <span class="pc-folder-share-tag">${escHtml(shareLabel)}</span>
        </div>
        ${
          isWatchLater || isSharedNonOwner
            ? ""
            : `<div class="pc-folder-card-actions">
                 <button type="button" class="icon-btn" style="width:26px;height:26px;" data-open-edit-folder="${escHtml(folder.id)}" title="แก้ไขโฟลเดอร์">
                   ${icons.pencil(13)}
                 </button>
                 <button type="button" class="icon-btn" style="width:26px;height:26px;" data-open-invite-sheet="${escHtml(folder.id)}" title="แชร์โฟลเดอร์">
                   ${icons.share(13)}
                 </button>
               </div>`
        }
      </div>
      <div class="pc-folder-cover square-86">
        ${renderDesktopFolderThumb(folder, allLinks, isWatchLater)}
      </div>
    </div>
  `;
}

function renderDesktopFilterPills(activeFilter, scope, state = null) {
  const chips = [
    { id: "all", label: t("filterAll") },
    { id: "unread", label: t("filterUnviewed") },
    { id: "read", label: t("filterViewed") },
    { id: "favorite", label: t("navFavorites"), cherry: true },
  ];
  const drawerScope = scope === "dark" ? "folder" : "home";
  return `
    <div class="figma-filter-row" role="tablist">
      ${chips
        .map(
          (c) => `
        <button
          type="button"
          class="figma-filter-pill ${activeFilter === c.id ? "active" : ""}"
          data-filter-chip="${c.id}"
          data-filter-scope="${scope}"
        >
          ${c.cherry ? `<span style="color:var(--theme-swatch);display:inline-flex;">${icons.cherry(15)}</span>` : ""}
          <span>${c.label}</span>
        </button>`
        )
        .join("")}
      ${state ? renderAdvancedFilterToggle(drawerScope, state) : ""}
    </div>
    ${state ? renderAdvancedFilterDrawer(drawerScope, state) : ""}
  `;
}

function renderDesktopLinkDetail(state) {
  const links = state.data.links || [];
  const ui = state.ui;
  const item = getLinkById(ui.activeLinkId) || links[0] || null;
  const backSection =
    ui.prevPcSection && ui.prevPcSection !== "linkDetail"
      ? ui.prevPcSection
      : ui.prevScreen === "folderDetail"
        ? "folderDetail"
        : "home";

  if (!item) {
    return `
      <button type="button" class="pc-back-link-btn" data-pc-section="${escHtml(backSection)}">
        ${icons.back(16)}
        <span>กลับ</span>
      </button>
      <div class="figma-empty-state">
        <div class="figma-empty-icon">${icons.bookmarkSolid(22)}</div>
        <p>ยังไม่มีลิงก์ที่เลือก</p>
        <button type="button" class="figma-primary-btn compact" data-open-save-sheet="1">+ เพิ่มลิงก์แรกเลย</button>
      </div>
    `;
  }

  const folder = getFolderById(item.folderId);
  const navIds = resolveDetailNavIds(state);
  const idx = Math.max(0, navIds.indexOf(item.id));
  const isSeen = item.status === "read";
  const canEdit = canEditItemContent(item, state.data.folders, state.data.user?.id);
  const folderLabel = ui.detailContextLabel || folder?.name || "ยังไม่จัดหมวด";

  return `
    <div class="pc-detail-head-bar">
      <button type="button" class="pc-folder-back-title" data-pc-section="${escHtml(backSection)}">
        ${icons.back(22)}
        <span>รายละเอียด</span>
      </button>
      <span class="figma-section-hint">${idx + 1}/${Math.max(1, navIds.length)} · ${escHtml(folderLabel)}</span>
    </div>

    <div class="pc-detail-stage" data-node-id="383:13673">
      <button
        type="button"
        class="pc-detail-arrow"
        data-link-nav="-1"
        aria-label="โพสต์ก่อนหน้า"
        ${navIds.length <= 1 ? "disabled" : ""}
      >
        ${icons.back(20)}
      </button>

      <div class="pc-detail-grid">
        <div class="pc-detail-media-card">
          ${renderRichPreviewBox(item, ui, { desktop: true })}

          ${(() => {
            const { displayTitle } = formatPostDetailTitleAndDesc(item);
            return `
          <div class="figma-detail-post-info">
            <div class="figma-detail-title-row">
              <a
                class="figma-detail-post-title-link"
                style="font-size:20px;text-decoration:underline;text-underline-offset:4px;"
                href="${escHtml(safeHrefUrl(item.url))}"
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>${escHtml(displayTitle)}</span>
                <span class="figma-detail-ext-icon">${icons.externalLink(18)}</span>
              </a>
              ${
                canEditItemTitle(item, state.data.folders, state.data.user?.id)
                  ? `<button
                       type="button"
                       class="figma-detail-title-edit-btn"
                       data-action="open-edit-title"
                       data-id="${escHtml(item.id)}"
                       title="แก้ไขชื่อ"
                       aria-label="แก้ไขชื่อ"
                     >
                       ${icons.pencil(15)}
                     </button>`
                  : ""
              }
            </div>
            <p class="figma-detail-post-meta">
              ${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")} · ${escHtml(folderLabel)} · ${escHtml(item.savedAgo || "เมื่อสักครู่")}${item.isPinned ? " · ปักหมุดแล้ว" : ""}
            </p>
          </div>`;
          })()}

          <a
            class="figma-detail-open-btn"
            href="${escHtml(safeHrefUrl(item.url))}"
            target="_blank"
            rel="noopener noreferrer"
          >
            เปิดลิงก์ต้นฉบับ
          </a>
        </div>

        <div class="pc-detail-meta-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
            <button type="button" class="figma-detail-reminder-pill" style="margin:0;flex:1;justify-content:center;" data-open-reminder="${escHtml(item.id)}">
              ${icons.clock(16)}
              <span>${escHtml(item.reminder || "ยังไม่ได้ตั้งเตือน")}</span>
            </button>
            <div style="display:flex;align-items:center;gap:6px;">
              ${
                canEdit && canPinItemInFolder(item, state.data.folders)
                  ? `<button type="button" class="pin-btn ${item.isPinned ? "active" : ""}" data-toggle-pin="${escHtml(item.id)}" title="${item.isPinned ? "ถอนหมุด" : "ปักหมุด"}">
                       ${icons.pin(16)}
                     </button>`
                  : ""
              }
              ${
                canEdit
                  ? `<button type="button" class="cherry-btn ${item.favorite ? "active" : ""}" data-toggle-fav="${escHtml(item.id)}" title="${escHtml(t("navFavorites"))}">
                       ${icons.cherry(18)}
                     </button>`
                  : `<span class="shared-engagement-role-badge">${escHtml(pickLang("ดูอย่างเดียว", "View only"))}</span>`
              }
              <button
                type="button"
                class="link-more-btn"
                data-open-post-menu="${escHtml(item.id)}"
                ${item.folderId ? `data-menu-folder="${escHtml(item.folderId)}"` : ""}
                title="${escHtml(pickLang("เมนูโพสต์", "Post menu"))}"
              >
                ${icons.kebab(17)}
              </button>
            </div>
          </div>

          <div class="figma-detail-status-block">
            <div class="figma-detail-status-row">
              <span class="figma-detail-sec-label">${escHtml(t("viewStatus"))}</span>
              ${
                canEdit
                  ? `<button
                       type="button"
                       class="figma-detail-status-toggle ${isSeen ? "seen" : "unseen"}"
                       data-toggle-seen="${escHtml(item.id)}"
                     >
                       ${
                         isSeen
                           ? `<span class="seen-check">${icons.check(12)}</span><span>${escHtml(t("filterViewed"))}</span><span class="swap-arrows">⇄</span>`
                           : `<span>${escHtml(t("filterUnviewed"))}</span><span class="swap-arrows">⇄</span>`
                       }
                     </button>`
                  : `<span class="figma-detail-status-toggle ${isSeen ? "seen" : "unseen"}" aria-readonly="true" style="cursor:default;">
                       ${
                         isSeen
                           ? `<span class="seen-check">${icons.check(12)}</span><span>${escHtml(t("filterViewed"))}</span>`
                           : `<span>${escHtml(t("filterUnviewed"))}</span>`
                       }
                     </span>`
              }
            </div>

            <div class="figma-detail-tags-row">
              ${(item.tags || [])
                .map(
                  (tag) =>
                    canEdit
                      ? `<button
                           type="button"
                           class="figma-detail-tag-pill"
                           data-action="remove-tag-inline"
                           data-id="${escHtml(item.id)}"
                           data-tag="${escHtml(tag)}"
                           title="แตะเพื่อลบแท็ก"
                         >
                           ${escHtml(tag.startsWith("#") ? tag : `#${tag}`)} ×
                         </button>`
                      : `<span class="figma-detail-tag-pill" style="cursor:default;">
                           ${escHtml(tag.startsWith("#") ? tag : `#${tag}`)}
                         </span>`
                )
                .join("")}
              ${
                canEdit
                  ? `<button type="button" class="figma-detail-add-tag-btn" data-action="toggle-tag-popover">
                       + เพิ่มแท็ก
                     </button>`
                  : ""
              }
            </div>
          </div>

          <div class="figma-detail-note-block">
            <div class="figma-detail-note-head">
              <span class="figma-detail-sec-label">โน้ตของฉัน</span>
              ${
                canEdit
                  ? `<button type="button" class="figma-detail-edit-pill" data-action="toggle-note-edit" data-id="${escHtml(item.id)}">
                       แก้ไข
                     </button>`
                  : ""
              }
            </div>
            ${
              canEdit
                ? `<div
                     class="figma-detail-note-box ${item.note ? "has-note" : ""}"
                     role="button"
                     tabindex="0"
                     data-action="toggle-note-edit"
                     data-id="${escHtml(item.id)}"
                   >
                     ${item.note ? escHtml(item.note) : `<span class="placeholder">เพิ่มโน้ต…</span>`}
                   </div>`
                : `<div class="figma-detail-note-box ${item.note ? "has-note" : ""}" style="cursor:default;">
                     ${item.note ? escHtml(item.note) : `<span class="placeholder">ยังไม่มีโน้ต</span>`}
                   </div>`
            }
          </div>

          ${renderOriginalDescriptionBlock(item, ui)}

          <div class="figma-detail-ai-block" style="margin-top:auto;">
            ${
              item.aiSummary
                ? `
              <div class="figma-detail-ai-card">
                <div class="figma-detail-ai-card-head">
                  <span class="ai-ico">${icons.bot(18)}</span>
                  <strong>สรุปจากต้นฉบับ</strong>
                  ${canEdit ? `<button type="button" class="figma-detail-ai-rerun" data-action="open-ai-confirm">สรุปใหม่</button>` : ""}
                </div>
                <p class="figma-detail-ai-card-body">${escHtml(item.aiSummary)}</p>
              </div>`
                : canEdit
                  ? `
              <button type="button" class="figma-detail-ai-trigger" data-action="open-ai-confirm">
                <span class="ai-ico">${icons.bot(18)}</span>
                <span>สรุปด้วย AI</span>
              </button>`
                  : ""
            }
          </div>

          ${renderSharedEngagementSection(state, item)}
        </div>
      </div>

      <button
        type="button"
        class="pc-detail-arrow"
        data-link-nav="1"
        aria-label="โพสต์ถัดไป"
        ${navIds.length <= 1 ? "disabled" : ""}
      >
        ${icons.chevronRight(20)}
      </button>
    </div>

    ${renderLinkDetailModals(state, item)}
  `;
}

export function renderPcHomeLinksSectionInner(state) {
  const { links } = state.data;
  const { ui } = state;
  const hasFilters = Boolean(
    ui.homeSearch ||
      (ui.homeFilter && ui.homeFilter !== "all") ||
      (ui.homePlatformFilter && ui.homePlatformFilter !== "all") ||
      (ui.homeContentTypeFilter && ui.homeContentTypeFilter !== "all")
  );
  const visibleLinks = filterLinks(links, ui.homeSearch, ui.homeFilter, {
    platform: ui.homePlatformFilter || "all",
    contentType: ui.homeContentTypeFilter || "all",
  });
  const isLibraryEmpty = links.length === 0;
  return `
    <div class="pc-section-head">
      <h2>${escHtml(t("recentlySaved"))}</h2>
      <span class="figma-section-hint">${visibleLinks.length} ${escHtml(pickLang("รายการ", "items"))}</span>
    </div>
    ${
      visibleLinks.length === 0
        ? `<div class="figma-empty-state">
             <div class="figma-empty-icon">${icons.bookmarkSolid(22)}</div>
             <p>${isLibraryEmpty ? escHtml(pickLang("ยังไม่มีลิงก์ที่บันทึกไว้", "No saved links yet")) : escHtml(pickLang("ไม่พบลิงก์ที่ตรงกับเงื่อนไข", "No links match these filters"))}</p>
             ${
               isLibraryEmpty || !hasFilters
                 ? `<button type="button" class="figma-primary-btn compact" data-open-save-sheet="1">+ ${escHtml(t("navAddLink"))}</button>`
                 : `<button type="button" class="btn-outline-pill" data-action="reset-home-filters">${escHtml(pickLang("ล้างตัวกรอง", "Reset filters"))}</button>`
             }
           </div>`
        : `<div class="pc-link-grid">
             ${visibleLinks.map((item) => renderLinkCard(item, { variant: "pc-row" })).join("")}
           </div>`
    }
  `;
}

export function renderPcFoldersGridInner(state) {
  const { folders, links } = state.data;
  const { ui } = state;
  const q = (ui.folderSearch || "").trim().toLowerCase();
  const visibleFolders = q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders;
  const uncatLinks = (links || []).filter((l) => !l.folderId);
  const hasUncatFolder = visibleFolders.some((f) => f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง");
  const activeFolder = resolveFolderDetailTarget(state);
  const cards = [];
  if (!hasUncatFolder && uncatLinks.length > 0 && !q) {
    cards.push(
      renderDesktopFolderCard(
        { id: WATCH_LATER_FOLDER_ID, name: "รวมไว้ดูทีหลัง" },
        links,
        activeFolder?.id,
        { isWatchLater: true, watchLaterCount: uncatLinks.length }
      )
    );
  }
  for (const f of visibleFolders) {
    const isWatchLater = isWatchLaterFolder(f);
    const displayFolder = f.name === "ยังไม่จัดหมวด" ? { ...f, name: "รวมไว้ดูทีหลัง" } : f;
    cards.push(
      renderDesktopFolderCard(displayFolder, links, activeFolder?.id, {
        isWatchLater,
        watchLaterCount: isWatchLater ? getLinksForFolderDetail(state, f).length : undefined,
      })
    );
  }
  return cards.length === 0
    ? `<div class="figma-empty-state" style="grid-column:1/-1;">
         <div class="figma-empty-icon">${icons.folder(22)}</div>
         <p>ไม่พบโฟลเดอร์</p>
       </div>`
    : cards.join("");
}

export function renderPcFolderDetailLinksInner(state, folderOverride = null) {
  const { ui } = state;
  const activeFolder = resolveFolderDetailTarget(state, folderOverride);
  if (!activeFolder) return "";
  const folderLinks = getLinksForFolderDetail(state, activeFolder);
  const filteredFolderLinks = sortFolderLinksPinnedFirst(
    filterLinks(folderLinks, ui.folderDetailSearch, ui.folderDetailFilter, {
      platform: ui.folderPlatformFilter || "all",
      contentType: ui.folderContentTypeFilter || "all",
    })
  );
  return filteredFolderLinks.length === 0
    ? `<div class="figma-empty-state">
         <div class="figma-empty-icon">${icons.bookmarkSolid(22)}</div>
         <p>ยังไม่มีลิงก์ที่ตรงกับตัวกรองในโฟลเดอร์นี้</p>
         <button type="button" class="figma-primary-btn compact" data-open-save-sheet="${escHtml(activeFolder.id)}">+ เพิ่มลิงก์ในโฟลเดอร์</button>
       </div>`
    : `<div class="pc-link-grid">
         ${filteredFolderLinks
           .map((item) => renderLinkCard(item, { folderContextId: activeFolder.id, variant: "pc-row", selected: ui.activeLinkId === item.id }))
           .join("")}
       </div>`;
}

export function renderPcFavoriteListInner(state) {
  const { links } = state.data;
  const { ui } = state;
  const favLinks = filterLinks(
    links.filter((l) => Boolean(l.favorite)),
    ui.homeSearch,
    "all"
  );
  return favLinks.length === 0
    ? `<div class="figma-empty-state">
         <div class="figma-empty-icon">${icons.cherry(22)}</div>
         <p>${escHtml(pickLang("ยังไม่มีลิงก์ที่ชื่นชอบ — กดไอคอนเชอร์รี่บนการ์ดเพื่อบันทึกไว้ที่นี่", "No favorites yet — tap the cherry icon on any card to save it here."))}</p>
       </div>`
    : `<div class="pc-link-grid">
         ${favLinks.map((item) => renderLinkCard(item, { variant: "pc-row", selected: ui.activeLinkId === item.id })).join("")}
       </div>`;
}

export function renderWebView(state) {
  if (["login", "emailLogin", "checkEmail", "inviteLanding"].includes(state.ui.screen)) {
    return renderWebAuthView(state);
  }

  const folders = state.data.folders || [];
  const links = state.data.links || [];
  const ui = state.ui;
  const user = state.data.user || {};
  const displayName = user.displayName || user.email?.split("@")[0] || pickLang("ผู้ใช้งาน", "User");
  const userInitial = getAvatarInitial(displayName, user.email || "U");
  const activeFolder = resolveFolderDetailTarget(state);
  const unreadNotifications = (state.data.notifications || []).filter((n) => n.unread).length;
  const unreadLinksCount = links.filter((it) => it.status !== "read").length;
  const nonUncatFolders = folders.filter((f) => f.name !== "ยังไม่จัดหมวด" && f.name !== "รวมไว้ดูทีหลัง");

  const section =
    ui.screen === "savedPreview"
      ? "savedPreview"
      : ui.notificationScreenOpen || ui.showNotifications || ui.pcSection === "notifications"
        ? "notifications"
        : ui.pcSection || "home";

  const addSheetFolderArg = section === "folderDetail" && activeFolder ? activeFolder.id : "1";

  let mainContent = "";

  const uncatLinks = links.filter((l) => !l.folderId);
  const uncatFolder = folders.find((f) => f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง") || null;

  if (section === "home") {
    mainContent = `
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("savedLinks"))}</h1>
        </div>
        <div class="pc-main-actions">
          <button type="button" class="figma-bell-btn pc-bell-circle" data-pc-section="notifications" title="${escHtml(t("notifications"))}">
            ${icons.bell(19)}
            ${unreadNotifications > 0 ? `<span class="figma-bell-dot"></span>` : ""}
          </button>
        </div>
      </header>

      <div class="pc-search-filter-block figma-col">
        <div class="pc-search-bar">
          <span class="figma-search-icon">${icons.search(17)}</span>
          <input
            type="search"
            placeholder="${escHtml(t("searchLinksPlaceholder"))}"
            value="${escHtml(ui.homeSearch || "")}"
            data-search-input="home"
          />
        </div>
        ${renderDesktopFilterPills(ui.homeFilter || "all", "home", state)}
      </div>

      ${
        links.length > 0 && unreadLinksCount > 0
          ? `<div class="pc-resume-banner lavender-figma" data-node-id="383:9129">
               <div class="pc-resume-copy">
                 <strong>${pickLang("กลับมาดู<br />สิ่งที่บันทึกไว้กันเถอะ", "Revisit your<br />saved links")}</strong>
                 <button type="button" class="pc-resume-cta cream-pill" data-open-preview="1">
                   <span>${escHtml(t("seeUnviewedLinks"))}</span>
                   ${icons.chevronRight(14)}
                 </button>
               </div>
               <div class="pc-resume-mascot">
                 <img src="./assets/icons/home-cherry-mascot.svg" alt="Sherlink mascot" />
               </div>
             </div>`
          : ""
      }

      <section class="pc-section">
        <div class="pc-section-head">
          <h2>${escHtml(t("myFolders"))}</h2>
          <button type="button" class="pc-section-link" data-pc-section="folders">${escHtml(t("viewAll"))} ${icons.chevronRight(14)}</button>
        </div>
        <div class="pc-folders-grid">
          ${
            uncatLinks.length > 0 || uncatFolder
              ? renderDesktopFolderCard(
                  { id: uncatFolder?.id || WATCH_LATER_FOLDER_ID, name: "รวมไว้ดูทีหลัง", cover: uncatFolder?.cover },
                  links,
                  null,
                  {
                    isWatchLater: true,
                    watchLaterCount: uncatFolder ? getLinksForFolderDetail(state, uncatFolder).length : uncatLinks.length,
                  }
                )
              : ""
          }
          ${
            nonUncatFolders.length === 0 && uncatLinks.length === 0 && !uncatFolder
              ? `<button type="button" class="pc-folder-card figma-style" data-open-create-folder="1" style="grid-column:1/-1;align-items:center;justify-content:center;padding:24px;">
                   <span style="color:var(--theme-accent-text);">${icons.plus(22)}</span>
                   <strong style="font-size:14px;">สร้างโฟลเดอร์แรกของคุณ</strong>
                 </button>`
              : nonUncatFolders
                  .slice(0, uncatLinks.length > 0 || uncatFolder ? 3 : 4)
                  .map((f) => renderDesktopFolderCard(f, links, null))
                  .join("")
          }
        </div>
      </section>

      <section class="pc-section" data-search-list-host="pc-home">
        ${renderPcHomeLinksSectionInner(state)}
      </section>
    `;
  } else if (section === "folders") {
    mainContent = `
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("navFolders"))}</h1>
          <span class="pc-main-sub">${escHtml(pickLang("จัดกลุ่มลิงก์และแชร์กับเพื่อน", "Organize links and collaborate with friends"))}</span>
        </div>
        <div class="pc-main-actions">
          <button type="button" class="figma-add-pill-btn" data-open-create-folder="1">
            ${icons.plus(16)}
            <span>${escHtml(pickLang("สร้างโฟลเดอร์", "New folder"))}</span>
          </button>
        </div>
      </header>

      <div class="pc-search-bar">
        <span class="figma-search-icon">${icons.search(17)}</span>
        <input
          type="search"
          placeholder="${escHtml(t("searchFoldersPlaceholder"))}"
          value="${escHtml(ui.folderSearch || "")}"
          data-search-input="folders"
        />
      </div>

      <div class="pc-folders-grid" data-search-list-host="pc-folders">
        ${renderPcFoldersGridInner(state)}
      </div>
    `;
  } else if (section === "folderDetail") {
    if (!activeFolder) {
      mainContent = `
        <button type="button" class="pc-folder-back-title" data-pc-section="folders">${icons.back(20)}<span>${escHtml(pickLang("กลับไปหน้าโฟลเดอร์", "Back to folders"))}</span></button>
        <div class="figma-empty-state"><p>${escHtml(pickLang("ยังไม่มีโฟลเดอร์", "No folders yet"))}</p></div>
      `;
    } else {
      const isWatchLater = isWatchLaterFolder(activeFolder);
      const count = isWatchLater ? getLinksForFolderDetail(state, activeFolder).length : getFolderCount(activeFolder);
      const { isOwner, shareCount, cached: cachedMembers } = computeWebFolderShareState(
        activeFolder,
        isWatchLater ? null : (state.ui.folderMembers?.[activeFolder.id] || null),
      );
      const initials = cachedMembers.length
        ? cachedMembers.slice(0, 3).map((m) => getAvatarInitial(m.display_name, m.email || m.user_id || "U"))
        : activeFolder.sharedUsers?.length
          ? activeFolder.sharedUsers.slice(0, 3).map((u) => getAvatarInitial(String(u)))
          : [userInitial];

      mainContent = `
        <header class="pc-main-header" data-node-id="383:9858">
          <button type="button" class="pc-folder-back-title" data-pc-section="folders">
            ${icons.back(22)}
            <span>${escHtml(activeFolder.name)}</span>
          </button>
          ${
            isOwner && !isWatchLater
              ? `<div class="pc-main-actions">
                   <button type="button" class="pc-invite-btn" data-open-invite-sheet="${escHtml(activeFolder.id)}">
                     <span>${escHtml(pickLang("เชิญเพื่อน", "Invite friends"))}</span>
                   </button>
                 </div>`
              : ""
          }
        </header>

        ${
          isWatchLater
            ? ""
            : `<div class="shared-bar" style="padding:0;background:transparent;">
                 <div class="avatar-stack">
                   ${initials.map((ch) => `<div class="avatar-circle">${escHtml(ch)}</div>`).join("")}
                 </div>
                 <span style="font-size:13.5px;color:var(--ink-secondary);">
                   ${
                     shareCount > 0
                       ? `แชร์กับ ${shareCount} คน`
                       : isOwner
                         ? "โฟลเดอร์ส่วนตัว · กดเชิญเพื่อนเพื่อแชร์"
                         : "โฟลเดอร์ที่แชร์"
                   }
                 </span>
               </div>`
        }

        <div class="pc-search-filter-block figma-col">
          <div class="pc-search-bar">
            <span class="figma-search-icon">${icons.search(17)}</span>
            <input
              type="search"
              placeholder="ค้นหาลิงก์ในโฟลเดอร์"
              value="${escHtml(ui.folderDetailSearch || "")}"
              data-search-input="folderDetail"
            />
          </div>
          ${renderDesktopFilterPills(ui.folderDetailFilter || "all", "dark", state)}
        </div>

        <div class="pc-section-head">
          <h2>ลิงก์ในโฟลเดอร์ (${count})</h2>
          <button type="button" class="pc-add-inline-btn" data-open-save-sheet="${escHtml(activeFolder.id)}">
            ${icons.plus(14)}
            <span>เพิ่มลิงก์</span>
          </button>
        </div>

        <div data-search-list-host="pc-folder-detail">
          ${renderPcFolderDetailLinksInner(state, activeFolder)}
        </div>
      `;
    }
  } else if (section === "favorite") {
    const favLinks = filterLinks(
      links.filter((l) => Boolean(l.favorite)),
      ui.homeSearch,
      "all"
    );
    mainContent = `
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("navFavorites"))}</h1>
          <span class="pc-main-sub">${escHtml(pickLang("รายการลิงก์ที่คุณปักหมุดหัวใจไว้", "Your favorite saved links"))} (<span data-search-count="pc-favorite">${favLinks.length}</span>)</span>
        </div>
      </header>

      <div class="pc-search-bar">
        <span class="figma-search-icon">${icons.search(17)}</span>
        <input
          type="search"
          placeholder="${escHtml(pickLang("ค้นหาในรายการชื่นชอบ", "Search favorites"))}"
          value="${escHtml(ui.homeSearch || "")}"
          data-search-input="home"
        />
      </div>

      <div data-search-list-host="pc-favorite">
        ${renderPcFavoriteListInner(state)}
      </div>
    `;
  } else if (section === "linkDetail") {
    mainContent = renderDesktopLinkDetail(state);
  } else if (section === "savedPreview") {
    mainContent = `
      <button type="button" class="pc-back-link-btn" data-pc-section="home">
        ${icons.back(16)}
        <span>${escHtml(pickLang("กลับหน้าหลัก", "Back to home"))}</span>
      </button>
      <div class="pc-panel-card full">
        ${renderSavedPreviewScreen(state)}
      </div>
    `;
  } else if (section === "notifications") {
    mainContent = `
      <div class="pc-notif-wrap">
        ${renderNotificationsFullScreen(state)}
      </div>
    `;
  } else if (section === "ai") {
    mainContent = `
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("aiConnection"))}</h1>
          <span class="pc-main-sub">${escHtml(pickLang("ใช้ Built-in Free Tier หรือเชื่อมต่อ API Key ของคุณเอง (BYOK)", "Use the built-in free tier or connect your own API key (BYOK)"))}</span>
        </div>
      </header>
      <div class="pc-panel-card" style="max-width:680px;display:flex;flex-direction:column;gap:14px;">
        ${renderAiPanelBody(state)}
      </div>
    `;
  } else if (section === "profile") {
    mainContent = `
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(pickLang("โปรไฟล์และการตั้งค่า", "Profile & Settings"))}</h1>
          <span class="pc-main-sub">${escHtml(pickLang("จัดการบัญชี การแจ้งเตือน และธีมการแสดงผล", "Manage your account, notifications, and appearance"))}</span>
        </div>
      </header>
      <div class="pc-panel-card" style="max-width:680px;display:flex;flex-direction:column;gap:16px;">
        ${renderProfileBody(state)}
      </div>
    `;
  } else if (section === "display") {
    mainContent = `
      <button type="button" class="pc-back-link-btn" data-pc-section="profile">${icons.back(16)}<span>${escHtml(pickLang("กลับไปโปรไฟล์", "Back to profile"))}</span></button>
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("appearance"))}</h1>
          <span class="pc-main-sub">${escHtml(t("colorTheme"))}</span>
        </div>
      </header>
      <div class="pc-panel-card" style="max-width:680px;display:flex;flex-direction:column;gap:18px;">
        ${renderDisplayBody(state)}
      </div>
    `;
  } else if (section === "security") {
    mainContent = `
      <button type="button" class="pc-back-link-btn" data-pc-section="profile">${icons.back(16)}<span>${escHtml(pickLang("กลับไปโปรไฟล์", "Back to profile"))}</span></button>
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("accountSecurity"))}</h1>
          <span class="pc-main-sub">${escHtml(pickLang("จัดการอีเมล รหัสผ่าน และโทเค็นเชื่อมต่อ", "Manage your email, password, and access tokens"))}</span>
        </div>
      </header>
      <div class="pc-panel-card" style="max-width:680px;display:flex;flex-direction:column;gap:16px;">
        ${renderSecurityBody(state)}
      </div>
    `;
  } else if (section === "help") {
    mainContent = `
      <button type="button" class="pc-back-link-btn" data-pc-section="profile">${icons.back(16)}<span>${escHtml(pickLang("กลับไปโปรไฟล์", "Back to profile"))}</span></button>
      <header class="pc-main-header">
        <div class="pc-main-title-wrap">
          <h1 class="pc-main-title">${escHtml(t("helpFeedback"))}</h1>
        </div>
      </header>
      <div class="pc-panel-card" style="max-width:680px;display:flex;flex-direction:column;gap:16px;">
        ${renderHelpBody()}
      </div>
    `;
  }

  const profileGroupActive = ["profile", "display", "security", "help"].includes(section);

  return `
    <div class="pc-shell" data-node-id="383:8963">
      <aside class="pc-sidebar" data-node-id="384:3028">
        <div class="pc-sidebar-brand">
          <span class="pc-brand-title">Sherlink</span>
          <span class="pc-brand-cherry">${icons.cherry(22)}</span>
        </div>

        <nav class="pc-nav-group" aria-label="PC Primary Navigation">
          <button type="button" class="pc-nav-item ${section === "home" ? "active" : ""}" data-pc-section="home">
            <span class="pc-nav-ico">${icons.home(18)}</span>
            <span class="pc-nav-label">${escHtml(t("navHome"))}</span>
          </button>

          <button type="button" class="pc-nav-item ${section === "folders" || section === "folderDetail" ? "active" : ""}" data-pc-section="folders">
            <span class="pc-nav-ico">${icons.folder(18)}</span>
            <span class="pc-nav-label">${escHtml(t("navFolders"))}</span>
          </button>

          <button type="button" class="pc-nav-item ${section === "favorite" ? "active" : ""}" data-pc-section="favorite">
            <span class="pc-nav-ico">${icons.cherry(18)}</span>
            <span class="pc-nav-label">${escHtml(t("navFavorites"))}</span>
          </button>

          <button type="button" class="pc-nav-item ${section === "ai" ? "active" : ""}" data-pc-section="ai">
            <span class="pc-nav-ico">${icons.bot(18)}</span>
            <span class="pc-nav-label">${escHtml(t("navAi"))}</span>
          </button>

          <button type="button" class="pc-nav-item ${profileGroupActive ? "active" : ""}" data-pc-section="profile">
            <span class="pc-nav-ico">${icons.profile(18)}</span>
            <span class="pc-nav-label">${escHtml(t("navProfile"))}</span>
          </button>
        </nav>

        <button type="button" class="pc-add-primary-btn figma-pill" data-open-save-sheet="${escHtml(addSheetFolderArg)}">
          ${icons.plus(16)}
          <span>${escHtml(t("navAddLink"))}</span>
        </button>
      </aside>

      <main class="pc-main">
        <div class="pc-main-inner">
          ${mainContent}
        </div>
      </main>
    </div>
  `;
}

export function renderExtensionPopup(state) {
  const draft = state.ui.extensionDraft || {
    url: "https://www.tiktok.com/@minimal.ari/video/74009911",
    title: "คาเฟ่สายมินิมอลอารีย์",
    domain: "tiktok.com",
    folderId: state.data.folders[0]?.id,
    tags: ["#คาเฟ่"],
    note: "",
    reminder: "",
  };
  const folders = (state.data.folders || []).slice(0, 4);
  const thumb = resolveMediaThumbUrl(draft);
  const userInitial = getAvatarInitial(state.data.user?.displayName, state.data.user?.email || "U");

  return `
    <div class="e1-popup">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <strong style="font-size:18px;color:var(--ink-strong);">Sherlink Extension</strong>
        <div class="avatar-circle" style="width:32px;height:32px;background:var(--theme-soft);color:var(--theme-accent-text);">
          ${escHtml(userInitial)}
        </div>
      </div>

      <div style="display:flex;gap:6px;">
        <input class="tb-mini-input" style="flex:1;" type="url" value="${escHtml(draft.url)}" data-ext-url="1" />
        <button type="button" class="tb-btn" data-ext-unfurl="1">Unfurl</button>
      </div>

      <div class="link-card" style="padding:11px;">
        <div class="link-thumb" style="width:64px;height:64px;">
          ${thumb ? `<img src="${escHtml(thumb)}" alt="" style="width:100%;height:100%;object-fit:cover;" />` : "Link"}
        </div>
        <div class="link-body">
          <p class="link-title" style="font-size:14.5px;">${escHtml(draft.title)}</p>
          <p class="link-sub">${escHtml(draft.domain)}</p>
        </div>
      </div>

      <div>
        <strong style="font-size:13.5px;display:block;margin-bottom:6px;">โฟลเดอร์</strong>
        <div class="chip-row" style="flex-wrap:wrap;">
          ${folders
            .map(
              (f) => `
            <button type="button" class="filter-chip ${draft.folderId === f.id ? "active-dark" : ""}" style="height:34px;font-size:12.5px;" data-ext-folder="${escHtml(f.id)}">
              ${escHtml(f.name)}
            </button>`
            )
            .join("")}
        </div>
      </div>

      <div>
        <strong style="font-size:13.5px;display:block;margin-bottom:6px;">แท็ก</strong>
        <div class="chip-row" style="flex-wrap:wrap;">
          ${["#คาเฟ่", "#อารีย์", "#ไอเดีย"]
            .map(
              (tag) => `
            <button type="button" class="filter-chip ${(draft.tags || []).includes(tag) ? "active-dark" : ""}" style="height:34px;font-size:12.5px;" data-ext-tag="${escHtml(tag)}">
              ${escHtml(tag)}
            </button>`
            )
            .join("")}
        </div>
      </div>

      <input class="field-input" style="height:44px;" type="text" value="${escHtml(draft.note || "")}" placeholder="เพิ่มโน้ต (ไม่บังคับ)" data-ext-note="1" />

      <div>
        <button type="button" class="reminder-pill" data-ext-toggle-reminder="1">
          ${icons.clock(16)}
          <span>${escHtml(draft.reminder || "ตั้งเตือน")}</span>
        </button>
      </div>

      <button type="button" class="btn-dark-pill" style="margin-top:auto;" data-ext-submit="1">บันทึก</button>
    </div>
  `;
}
