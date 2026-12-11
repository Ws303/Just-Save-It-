/**
 * 11 / 11B / 12 / 13 / 14 Home Screen + 26 Notifications Screen
 * Matches Figma 319:871, 319:944, 319:915, 319:926, 319:935, and 357:784.
 */
import { icons, escHtml, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { pickLang, t } from "../i18n/index.js";
import { filterLinks, getFolderById, getFolderCount } from "../state/store.js";
import { renderBottomNav, renderLinkCard, renderAdvancedFilterToggle, renderAdvancedFilterDrawer } from "./common.js";

export function renderNotificationsFullScreen(state) {
  const notifications = state.data.notifications || [];
  const recent = notifications.filter((n) => n.section !== "earlier");
  const earlier = notifications.filter((n) => n.section === "earlier");

  const renderNotifCard = (n) => {
    const iconBg =
      n.type === "shared_folder"
        ? "#f3ecfb"
        : n.type === "ai_summary"
          ? "#eaf8ef"
          : n.type === "invite"
            ? "#fff4e2"
            : "#fdecef";
    const iconColor =
      n.type === "shared_folder"
        ? "#6f59a8"
        : n.type === "ai_summary"
          ? "#1c7c48"
          : n.type === "invite"
            ? "#b4690e"
            : "#be2235";
    const badgeIcon =
      n.type === "shared_folder"
        ? icons.people(17)
        : n.type === "ai_summary"
          ? icons.bot(17)
          : n.type === "invite"
            ? icons.share(17)
            : icons.clock(17);

    return `
      <button
        class="figma-notif-card ${n.unread ? "unread" : ""}"
        data-action="open-notification-item"
        data-id="${escHtml(n.id)}"
      >
        <div class="figma-notif-icon" style="background:${iconBg};color:${iconColor};">
          ${badgeIcon}
        </div>
        <div class="figma-notif-content">
          <div class="figma-notif-title-row">
            <span class="figma-notif-title">${escHtml(n.title)}</span>
            ${n.unread ? `<span class="figma-unread-dot" aria-label="${escHtml(pickLang("ยังไม่ได้อ่าน", "Unread"))}"></span>` : ""}
          </div>
          ${n.body ? `<p class="figma-notif-body">${escHtml(n.body)}</p>` : ""}
          <div class="figma-notif-meta">
            <span>${escHtml(n.time)}</span>
            ${n.badgeLabel ? `<span class="figma-notif-tag">${escHtml(n.badgeLabel)}</span>` : ""}
            ${n.badgeSecondary ? `<span class="figma-notif-tag">${escHtml(n.badgeSecondary)}</span>` : ""}
          </div>
        </div>
      </button>
    `;
  };

  return `
    <div class="screen-scroll figma-notif-screen">
      <div class="figma-notif-header">
        <button class="figma-notif-back" data-action="close-notifications">
          ${icons.back(20)}
          <span>${escHtml(pickLang("การแจ้งเตือน", "Notifications"))}</span>
        </button>
        <button class="figma-notif-mark-all" data-action="mark-all-notifications-read">
          ${escHtml(pickLang("อ่านทั้งหมด", "Mark all read"))}
        </button>
      </div>
      <p class="figma-notif-subtitle">${escHtml(pickLang("รวมแจ้งเตือนความจำและกิจกรรมที่เกี่ยวกับโฟลเดอร์ของคุณ", "Scheduled reminders and folder activity"))}</p>

      ${
        recent.length
          ? `<div class="figma-notif-section">
              <div class="figma-notif-section-label">${escHtml(pickLang("ล่าสุด", "Recent"))}</div>
              ${recent.map(renderNotifCard).join("")}
            </div>`
          : ""
      }

      ${
        earlier.length
          ? `<div class="figma-notif-section">
              <div class="figma-notif-section-label">${escHtml(pickLang("ก่อนหน้านี้", "Earlier"))}</div>
              ${earlier.map(renderNotifCard).join("")}
            </div>`
          : ""
      }
      ${
        !recent.length && !earlier.length
          ? `<div class="ai-summary-card" style="text-align:center;color:var(--ink-secondary);margin-top:12px;">
               ${escHtml(pickLang("ยังไม่มีการแจ้งเตือนใหม่", "No new notifications"))}
             </div>`
          : ""
      }
    </div>
  `;
}

export function renderFigmaLinkItemCard(item) {
  return renderLinkCard(item, { variant: "figma-home" });
}

export function renderHomeLinksSectionInner(state) {
  const { links } = state.data;
  const {
    homeSearch,
    homeFilter,
    showAllHomeLinks,
    homePlatformFilter = "all",
    homeContentTypeFilter = "all",
  } = state.ui;

  const filteredLinks = filterLinks(links, homeSearch, homeFilter, {
    platform: homePlatformFilter,
    contentType: homeContentTypeFilter,
  });
  const hasFilters = Boolean(homeSearch || homeFilter !== "all" || homePlatformFilter !== "all" || homeContentTypeFilter !== "all");
  const visibleLinks =
    !showAllHomeLinks && !hasFilters
      ? filteredLinks.slice(0, 2)
      : filteredLinks;
  const isLibraryEmpty = links.length === 0;

  return `
    <div class="figma-section-head">
      <h2 class="figma-section-title">${escHtml(t("recentlySaved"))}</h2>
      ${
        filteredLinks.length > 2
          ? `<button type="button" class="figma-section-action" data-action="toggle-home-all-links">${
              showAllHomeLinks ? escHtml(pickLang("ย่อรายการ", "Show less")) : escHtml(t("viewAll"))
            }</button>`
          : `<span class="figma-section-hint">${filteredLinks.length} ${escHtml(pickLang("รายการ", "items"))}</span>`
      }
    </div>

    ${
      visibleLinks.length === 0
        ? `
      <div class="figma-empty-state">
        <div class="figma-empty-icon">${icons.bookmarkSolid(22)}</div>
        <h3>${isLibraryEmpty ? escHtml(pickLang("ยังไม่มีลิงก์ที่บันทึกไว้", "No saved links yet")) : escHtml(pickLang("ไม่พบลิงก์ที่ตรงกับตัวกรอง", "No links match these filters"))}</h3>
        <p>${isLibraryEmpty ? escHtml(pickLang("กดปุ่ม \"+ เพิ่มลิงก์\" ด้านบน หรือแชร์ลิงก์จากแอปอื่นมาที่ Sherlink เพื่อเริ่มเก็บสิ่งน่าสนใจไว้ดูทีหลัง", "Tap \"+ Add link\" above or share a link from another app to save it to Sherlink.")) : escHtml(pickLang("ลองเปลี่ยนคำค้นหาหรือรีเซ็ตตัวกรองเพื่อดูลิงก์ทั้งหมดในคลัง", "Try clearing your search or resetting filters to see all saved links."))}</p>
        ${
          isLibraryEmpty
            ? `<button type="button" class="figma-primary-btn compact" data-open-save-sheet="1">
                 ${escHtml(pickLang("+ เพิ่มลิงก์แรกของฉัน", "+ Save your first link"))}
               </button>`
            : `<button type="button" class="btn-outline-pill" data-action="reset-home-filters">
                 ${escHtml(pickLang("ล้างตัวกรอง", "Reset filters"))}
               </button>`
        }
      </div>`
        : `<div class="figma-link-list">
            ${visibleLinks.map(renderFigmaLinkItemCard).join("")}
          </div>`
    }
  `;
}

export function renderHomeScreen(state) {
  if (state.ui.notificationScreenOpen) {
    return renderNotificationsFullScreen(state);
  }

  const { folders, links, notifications } = state.data;
  const {
    homeSearch,
    homeFilter,
    homePlatformFilter = "all",
    homeContentTypeFilter = "all",
  } = state.ui;

  const unreadNotifications = notifications.filter((n) => n.unread).length;
  const unreadLinksCount = links.filter((it) => it.status !== "read").length;
  const homeFolders = folders.filter((f) => f.name !== "ยังไม่จัดหมวด").slice(0, 6);

  const filterChips = [
    { id: "all", label: t("filterAll") },
    { id: "unread", label: t("filterUnviewed") },
    { id: "read", label: t("filterViewed") },
    { id: "favorite", label: t("navFavorites"), hasCherry: true },
  ];

  return `
    <div class="screen-scroll with-nav-pad figma-home-page">
      <div class="figma-home-header">
        <h1 class="figma-home-brand">Sherlink</h1>
        <div class="figma-home-header-actions">
          <button type="button" class="figma-add-pill-btn" data-open-save-sheet="1">
            ${icons.plus(14)}
            <span>${escHtml(t("navAddLink"))}</span>
          </button>
          <button type="button" class="figma-bell-btn" data-action="open-notifications" title="${escHtml(t("notifications"))}">
            ${icons.bell(18)}
            ${unreadNotifications > 0 ? `<span class="figma-bell-dot"></span>` : ""}
          </button>
        </div>
      </div>

      <div class="figma-home-content">
        <div class="figma-search-bar">
          <span class="figma-search-icon">${icons.search(17)}</span>
          <input
            type="search"
            placeholder="${escHtml(t("searchLinksPlaceholder"))}"
            value="${escHtml(homeSearch)}"
            data-search-input="home"
          />
        </div>

        <div class="figma-filter-row" role="tablist">
          ${filterChips
            .map(
              (c) => `
            <button
              type="button"
              class="figma-filter-pill ${homeFilter === c.id ? "active" : ""}"
              data-filter-chip="${c.id}"
              data-filter-scope="home"
            >
              ${c.hasCherry ? `<span class="figma-chip-cherry">${icons.cherry(14)}</span>` : ""}
              <span>${escHtml(c.label)}</span>
            </button>`
            )
            .join("")}
          ${renderAdvancedFilterToggle("home", state)}
        </div>
        ${renderAdvancedFilterDrawer("home", state)}

        ${
          homeFilter === "all" && !homeSearch && links.length > 0 && unreadLinksCount > 0
            ? `
          <div class="figma-resume-banner">
            <div class="figma-resume-copy">
              <strong>${pickLang("กลับมาดู<br />สิ่งที่บันทึกไว้กันเถอะ", "Revisit your<br />saved links")}</strong>
              <button type="button" class="figma-resume-cta" data-open-preview="1">
                <span>${escHtml(t("seeUnviewedLinks"))}</span>
                ${icons.chevronRight(14)}
              </button>
            </div>
            <div class="figma-resume-thumb figma-resume-mascot-wrap">
              <img src="./assets/icons/home-cherry-mascot.svg" alt="Sherlink mascot" class="figma-resume-mascot" />
            </div>
          </div>`
            : ""
        }

        <div class="figma-section-block">
          <div class="figma-section-head">
            <h2 class="figma-section-title">${escHtml(t("myFolders"))}</h2>
            <button type="button" class="figma-section-action" data-nav="folders">${escHtml(t("viewAll"))}</button>
          </div>

          <div class="figma-folder-grid">
            ${
              homeFolders.length === 0
                ? `<button type="button" class="figma-folder-card" data-open-create-folder="1" style="grid-column:1/-1;align-items:center;justify-content:center;padding:18px;gap:8px;">
                     <span style="color:var(--theme-accent-text);">${icons.plus(22)}</span>
                     <div class="figma-folder-card-name">${escHtml(pickLang("สร้างโฟลเดอร์แรกของคุณ", "Create your first folder"))}</div>
                   </button>`
                : homeFolders
                    .map((f) => {
                      const customCover = safeImgUrl(f.cover);
                      const folderThumbs = links
                        .filter((l) => l.folderId === f.id)
                        .map((l) => resolveMediaThumbUrl(l))
                        .filter(Boolean)
                        .slice(0, 4);
                      let coverHtml = "";
                      if (customCover) {
                        coverHtml = `<img src="${escHtml(customCover)}" alt="" class="figma-folder-cover-img" />`;
                      } else if (folderThumbs.length >= 2) {
                        coverHtml = `
                          <div class="pc-folder-collage">
                            ${[0, 1, 2, 3]
                              .map((idx) =>
                                folderThumbs[idx]
                                  ? `<div class="pc-folder-collage-cell"><img src="${escHtml(folderThumbs[idx])}" alt="" /></div>`
                                  : `<div class="pc-folder-collage-cell"><span>${icons.imagePlaceholder(12)}</span></div>`
                              )
                              .join("")}
                          </div>`;
                      } else if (folderThumbs[0]) {
                        coverHtml = `<img src="${escHtml(folderThumbs[0])}" alt="" class="figma-folder-cover-img" />`;
                      } else {
                        coverHtml = `<div class="pc-folder-cover-empty">${icons.folder(26)}</div>`;
                      }
                      return `
              <button type="button" class="figma-folder-card" data-open-folder="${escHtml(f.id)}">
                <div class="figma-folder-cover-wrap">
                  ${coverHtml}
                </div>
                <div class="figma-folder-card-name">${escHtml(f.name)}</div>
                <div class="figma-folder-card-count">${getFolderCount(f)} ${escHtml(pickLang("รายการ", "items"))}</div>
              </button>`;
                    })
                    .join("")
            }
          </div>
        </div>

        <div class="figma-section-block" data-search-list-host="mobile-home">
          ${renderHomeLinksSectionInner(state)}
        </div>
      </div>
    </div>
    ${renderBottomNav("home")}
  `;
}
