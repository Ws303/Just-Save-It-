/**
 * Folders & Collaborative Invite Flows (Figma 1:1 Fidelity):
 * - Folders Overview & Detail
 * - Share Folder Bottom Sheet (319:3107), Generating State (319:3429), Error State (319:3751)
 * - Choose Share App & Preview Message
 */
import { icons, escHtml, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { COVER_CHOICES } from "../data/seed.js";
import { getAvatarInitial, pickLang, t, localizeSystemFolderName } from "../i18n/index.js";
import { filterLinks, getFolderById, getFolderCount, buildFolderInviteUrl, sortFolderLinksPinnedFirst } from "../state/store.js";
import { renderBottomNav, renderFilterChips, renderLinkCard } from "./common.js";

function renderMobileFolderCover(folder, links = [], isWatchLater = false) {
  const linkThumbs = (links || [])
    .filter((l) => (isWatchLater ? !l.folderId || l.folderId === folder?.id : l.folderId === folder?.id))
    .map((l) => resolveMediaThumbUrl(l))
    .filter(Boolean)
    .slice(0, 4);

  if (isWatchLater || (!folder?.cover && linkThumbs.length >= 2)) {
    return `
      <div class="pc-folder-collage">
        ${[0, 1, 2, 3]
          .map((idx) =>
            linkThumbs[idx]
              ? `<div class="pc-folder-collage-cell"><img src="${escHtml(linkThumbs[idx])}" alt="" /></div>`
              : `<div class="pc-folder-collage-cell"><span>${icons.imagePlaceholder(14)}</span></div>`
          )
          .join("")}
      </div>
    `;
  }

  const cover = safeImgUrl(folder?.cover) || linkThumbs[0] || "";
  if (cover) {
    return `<img src="${escHtml(cover)}" alt="${escHtml(folder?.name || "")}" />`;
  }
  return `<div class="pc-folder-cover-empty">${icons.folder(26)}</div>`;
}

export const WATCH_LATER_FOLDER_ID = "__watch_later__";

export function isWatchLaterFolder(folder) {
  if (!folder) return false;
  return Boolean(
    folder.id === WATCH_LATER_FOLDER_ID ||
      folder.isWatchLaterVirtual ||
      folder.name === "ยังไม่จัดหมวด" ||
      folder.name === "รวมไว้ดูทีหลัง"
  );
}

export function resolveFolderDetailTarget(state, folderOverride = null) {
  if (folderOverride) {
    if (folderOverride.name === "ยังไม่จัดหมวด") {
      return { ...folderOverride, name: pickLang("รวมไว้ดูทีหลัง", "Watch Later"), isWatchLaterFolder: true };
    }
    return folderOverride;
  }
  const links = state?.data?.links || [];
  const folders = state?.data?.folders || [];
  const activeId = state?.ui?.activeFolderId;
  if (activeId === WATCH_LATER_FOLDER_ID) {
    const existingUncat = folders.find((f) => f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง") || null;
    const uncatLinks = links.filter((l) => !l.folderId || (existingUncat && l.folderId === existingUncat.id));
    return {
      id: WATCH_LATER_FOLDER_ID,
      name: pickLang("รวมไว้ดูทีหลัง", "Watch Later"),
      role: "owner",
      isWatchLaterVirtual: true,
      item_count: uncatLinks.length,
    };
  }
  const found = getFolderById(activeId) || folders[0] || null;
  if (found && found.name === "ยังไม่จัดหมวด") {
    return { ...found, name: pickLang("รวมไว้ดูทีหลัง", "Watch Later"), isWatchLaterFolder: true };
  }
  return found;
}

export function getLinksForFolderDetail(state, folder) {
  const links = state?.data?.links || [];
  if (!folder) return [];
  if (isWatchLaterFolder(folder)) {
    return links.filter((l) => !l.folderId || l.folderId === folder.id);
  }
  return links.filter((l) => l.folderId === folder.id);
}

export function renderFoldersGridInner(state) {
  const { folders, links } = state.data;
  const q = (state.ui.folderSearch || "").trim().toLowerCase();
  const visible = q ? folders.filter((f) => f.name.toLowerCase().includes(q)) : folders;
  const uncatLinks = (links || []).filter((l) => !l.folderId);
  const hasUncatFolder = visible.some((f) => f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง");

  return `
    ${
      !hasUncatFolder && uncatLinks.length > 0 && !q
        ? `<div class="folder-card" data-open-folder="${WATCH_LATER_FOLDER_ID}">
             <div class="folder-cover-wrap">
               ${renderMobileFolderCover({ id: WATCH_LATER_FOLDER_ID, name: pickLang("รวมไว้ดูทีหลัง", "Watch Later") }, links, true)}
             </div>
             <p class="folder-name">${escHtml(pickLang("รวมไว้ดูทีหลัง", "Watch Later"))}</p>
             <p class="folder-meta">${uncatLinks.length} ${escHtml(pickLang("ลิงก์ · ยังไม่จัดหมวด", "links · Uncategorized"))}</p>
           </div>`
        : ""
    }
    ${visible
      .map((f) => {
        const isWatchLater = f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง";
        const displayName = f.name === "ยังไม่จัดหมวด" ? pickLang("รวมไว้ดูทีหลัง", "Watch Later") : f.name;
        const isSharedNonOwner = Boolean(f.role && String(f.role).toLowerCase() !== "owner");
        const shareText = isWatchLater
          ? pickLang("ยังไม่จัดหมวด", "Uncategorized")
          : f.sharedCount > 0
            ? pickLang(`แชร์กับ ${f.sharedCount} คน`, `Shared with ${f.sharedCount}`)
            : isSharedNonOwner
              ? pickLang("โฟลเดอร์ที่แชร์", "Shared folder")
              : pickLang("ส่วนตัว", "Private");
        const cardCount = isWatchLater ? getLinksForFolderDetail(state, f).length : getFolderCount(f);
        return `
        <div class="folder-card" data-open-folder="${escHtml(f.id)}">
          <div class="folder-cover-wrap">
            ${renderMobileFolderCover(f, links, isWatchLater)}
            ${
              !isSharedNonOwner && !isWatchLater
                ? `<button
                     type="button"
                     class="folder-edit-circle"
                     data-open-edit-folder="${escHtml(f.id)}"
                     title="${escHtml(pickLang("แก้ไขโฟลเดอร์", "Edit folder"))}"
                   >
                     ${icons.pencil(14)}
                   </button>`
                : ""
            }
          </div>
          <p class="folder-name">${escHtml(displayName)}</p>
          <p class="folder-meta">${cardCount} ${escHtml(pickLang("ลิงก์", "links"))} · ${escHtml(shareText)}</p>
        </div>`;
      })
      .join("")}
  `;
}

export function renderFolderDetailLinksInner(state, folderOverride = null) {
  const folder = resolveFolderDetailTarget(state, folderOverride);
  if (!folder) return "";
  const folderLinks = getLinksForFolderDetail(state, folder);
  const filtered = sortFolderLinksPinnedFirst(
    filterLinks(folderLinks, state.ui.folderDetailSearch, state.ui.folderDetailFilter, {
      platform: state.ui.folderPlatformFilter || "all",
      contentType: state.ui.folderContentTypeFilter || "all",
    })
  );
  return filtered.length === 0
    ? `<div class="ai-summary-card" style="text-align:center;color:var(--ink-secondary);">
         ${escHtml(pickLang("ยังไม่มีลิงก์ที่ตรงกับตัวกรองในโฟลเดอร์นี้", "No links match this filter in this folder"))}
       </div>`
    : `<div class="link-list">
         ${filtered.map((item) => renderLinkCard(item, { folderContextId: folder.id })).join("")}
       </div>`;
}

export function renderFoldersScreen(state) {
  return `
    <div class="screen-scroll with-nav-pad">
      <div class="home-topbar">
        <h1 class="brand-heading">${escHtml(t("navFolders"))}</h1>
        <button type="button" class="btn-accent-pill" data-open-create-folder="1">
          ${icons.plus(16)}
          <span>${escHtml(pickLang("สร้างโฟลเดอร์", "New folder"))}</span>
        </button>
      </div>

      <div class="app-pad" style="display:flex;flex-direction:column;gap:14px;padding-top:6px;">
        <div class="search-box">
          <span style="color:var(--ink-strong);display:inline-flex;">${icons.search(18)}</span>
          <input
            type="search"
            placeholder="${escHtml(pickLang("ค้นหาชื่อโฟลเดอร์", "Search folders"))}"
            value="${escHtml(state.ui.folderSearch)}"
            data-search-input="folders"
          />
        </div>

        <h2 class="section-title">${escHtml(t("allFolders"))}</h2>

        <div class="folder-grid" data-search-list-host="mobile-folders">
          ${renderFoldersGridInner(state)}
        </div>
      </div>

      ${renderBottomNav("folders")}
    </div>
  `;
}

export function computeWebFolderShareState(folder, memberBundle = null) {
  const effectiveRole = String(memberBundle?.caller_role || folder?.role || "")
    .trim()
    .toLowerCase();
  const isOwner = !effectiveRole || effectiveRole === "owner";
  const ownerId = memberBundle?.owner_id || folder?.ownerId || "";
  const cached = Array.isArray(memberBundle?.members) ? memberBundle.members : [];
  const hasExplicitOwnerRow = cached.some(
    (m) => String(m.role || "").trim().toLowerCase() === "owner" || Boolean(ownerId && m.user_id === ownerId),
  );
  const computedPeers = hasExplicitOwnerRow
    ? Math.max(0, cached.length - 1)
    : cached.filter((m) => String(m.role || "").trim().toLowerCase() !== "owner").length;
  const shareCount = Math.max(folder?.sharedCount || 0, computedPeers);
  return { isOwner, shareCount, cached, hasExplicitOwnerRow };
}

export function renderFolderDetailScreen(state) {
  const folder = resolveFolderDetailTarget(state);
  if (!folder) {
    return `<div class="app-pad"><button class="btn-outline-pill" data-nav="folders">${escHtml(pickLang("กลับหน้าโฟลเดอร์", "Back to folders"))}</button></div>`;
  }
  const isWatchLater = isWatchLaterFolder(folder);
  const count = isWatchLater ? getLinksForFolderDetail(state, folder).length : getFolderCount(folder);

  const memberBundle = isWatchLater ? null : (state.ui.folderMembers?.[folder.id] || null);
  const { isOwner, shareCount, cached } = computeWebFolderShareState(folder, memberBundle);

  return `
    <div class="screen-scroll with-nav-pad">
      <div class="sub-topbar">
        <div class="sub-topbar-left">
          <button type="button" class="icon-btn" data-nav="folders">${icons.back(22)}</button>
          <h1 style="margin:0;font-size:22px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escHtml(folder.name)}
          </h1>
        </div>
        ${
          isOwner && !isWatchLater
            ? `<div style="display:flex;align-items:center;gap:6px;">
                 <button type="button" class="btn-outline-pill" style="height:36px;padding:0 14px;font-size:13px;" data-open-invite-sheet="${escHtml(folder.id)}">
                   ${escHtml(pickLang("เชิญเพื่อน", "Invite"))}
                 </button>
               </div>`
            : ""
        }
      </div>

      ${isWatchLater ? "" : (() => {
        const userInitial = getAvatarInitial(state.data.user?.displayName, state.data.user?.email || "U");
        const initials = cached.length
          ? cached.slice(0, 3).map((m) => getAvatarInitial(m.display_name, m.email || m.user_id || "U"))
          : folder.sharedUsers?.length
            ? folder.sharedUsers.slice(0, 3).map((u) => getAvatarInitial(String(u)))
            : [userInitial];
        return `
      <div class="shared-bar">
        <div class="avatar-stack">
          ${initials.map((ch) => `<div class="avatar-circle">${escHtml(ch)}</div>`).join("")}
        </div>
        <span style="font-size:13px;color:var(--ink-secondary);">
          ${
            shareCount > 0
              ? pickLang(`แชร์กับ ${shareCount} คน`, `Shared with ${shareCount}`)
              : isOwner
                ? pickLang("โฟลเดอร์ส่วนตัว · กดเชิญเพื่อนเพื่อแชร์", "Private folder · Invite friends to share")
                : pickLang("โฟลเดอร์ที่แชร์", "Shared folder")
          }
        </span>
      </div>`;
      })()}

      <div class="app-pad" style="display:flex;flex-direction:column;gap:13px;padding-top:4px;">
        <div class="search-box">
          <span style="color:var(--ink-strong);display:inline-flex;">${icons.search(18)}</span>
          <input
            type="search"
            placeholder="${escHtml(pickLang("ค้นหาลิงก์ในโฟลเดอร์", "Search links in folder"))}"
            value="${escHtml(state.ui.folderDetailSearch)}"
            data-search-input="folderDetail"
          />
        </div>

        ${renderFilterChips(state.ui.folderDetailFilter, "dark", state)}

        <div class="section-header-row" style="margin-bottom:0;margin-top:4px;">
          <h2 class="section-title">${escHtml(pickLang(`ลิงก์ในโฟลเดอร์ (${count})`, `Links in folder (${count})`))}</h2>
          <button type="button" class="btn-accent-pill" style="height:36px;padding:0 14px;font-size:13px;" data-open-save-sheet="${escHtml(folder.id)}">
            ${icons.plus(14)}
            <span>${escHtml(pickLang("เพิ่มลิงก์", "Add link"))}</span>
          </button>
        </div>

        <div data-search-list-host="mobile-folder-detail">
          ${renderFolderDetailLinksInner(state, folder)}
        </div>
      </div>

      ${renderBottomNav("folders")}
    </div>
  `;
}

export function renderFolderSheets(state) {
  const sheet = state.ui.activeSheet;
  if (!sheet) return "";

  // Create or Edit folder sheet (319:4659 / 129:360)
  if (sheet.type === "createFolder" || sheet.type === "editFolder") {
    const isEdit = sheet.type === "editFolder";
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-white-sheet" data-node-id="319:4659">
          <div class="figma-sheet-handle"></div>
          <h3 class="figma-add-sheet-title" style="font-size:22px;">
            ${isEdit ? escHtml(pickLang("แก้ไขโฟลเดอร์", "Edit folder")) : escHtml(t("createFolder"))}
          </h3>

          <div class="figma-sheet-field">
            <label class="figma-sheet-label">${escHtml(t("folderName"))}</label>
            <div class="figma-url-control">
              <input
                type="text"
                class="figma-url-input"
                value="${escHtml(sheet.nameDraft)}"
                placeholder="${escHtml(pickLang("ตั้งชื่อโฟลเดอร์ของคุณ", "Name your folder"))}"
                data-bind-folder-name="1"
              />
            </div>
          </div>

          <div class="figma-sheet-field">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <label class="figma-sheet-label">${escHtml(pickLang("รูปปกโฟลเดอร์", "Folder cover"))}</label>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  data-folder-cover-input="1"
                  hidden
                />
                <button
                  type="button"
                  class="btn-outline-pill"
                  style="height:32px;padding:0 12px;font-size:12px;"
                  data-action="trigger-folder-cover-upload"
                  ${state.ui.folderCoverUploading ? "disabled" : ""}
                >
                  ${state.ui.folderCoverUploading ? escHtml(pickLang("กำลังอัปโหลด…", "Uploading…")) : escHtml(pickLang("อัปโหลดรูปปก", "Upload cover"))}
                </button>
                <button
                  type="button"
                  class="btn-outline-pill"
                  style="height:32px;padding:0 12px;font-size:12px;"
                  data-open-pick-cover="1"
                  ${state.ui.folderCoverUploading ? "disabled" : ""}
                >
                  ${escHtml(pickLang("เลือกรูปสำเร็จรูป", "Choose preset"))}
                </button>
                ${
                  sheet.coverDraft
                    ? `<button
                         type="button"
                         class="btn-outline-pill"
                         style="height:32px;padding:0 10px;font-size:12px;color:var(--theme-accent-text);"
                         data-action="reset-folder-cover"
                         ${state.ui.folderCoverUploading ? "disabled" : ""}
                       >
                         ${escHtml(pickLang("ใช้ภาพปกอัตโนมัติ", "Use auto cover"))}
                       </button>`
                    : ""
                }
              </div>
            </div>
            <div class="folder-cover-preview-box">
              ${
                safeImgUrl(sheet.coverDraft)
                  ? `<img src="${escHtml(safeImgUrl(sheet.coverDraft))}" alt="Cover preview" style="width:100%;height:100%;object-fit:cover;" />`
                  : `<div class="folder-cover-auto-hint">
                       ${icons.imagePlaceholder(22)}
                       <span>${escHtml(pickLang("ใช้ภาพปกอัตโนมัติจากลิงก์ในโฟลเดอร์", "Use auto cover from folder links"))}</span>
                     </div>`
              }
            </div>
            ${
              state.ui.folderCoverError
                ? `<p style="margin:0;font-size:12px;color:var(--theme-accent-text);font-weight:600;">${escHtml(state.ui.folderCoverError)}</p>`
                : ""
            }
          </div>

          <div class="figma-privacy-info-card">
            <strong>${escHtml(pickLang("มองเห็นได้เฉพาะคุณ", "Visible only to you"))}</strong>
            <p>${escHtml(pickLang("แชร์ให้เพื่อนได้ภายหลังจากหน้าโฟลเดอร์", "You can share with friends later from the folder page"))}</p>
          </div>

          <div class="figma-reminder-actions">
            <button type="button" class="figma-btn-outline-48" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button type="button" class="figma-btn-red-48" data-save-folder-sheet="1" ${state.ui.folderCoverUploading ? "disabled" : ""}>${state.ui.folderCoverUploading ? escHtml(pickLang("กำลังอัปโหลด…", "Uploading…")) : isEdit ? escHtml(pickLang("บันทึก", "Save")) : escHtml(t("createFolder"))}</button>
          </div>
          ${
            isEdit
              ? `<button type="button" class="figma-btn-outline-48 full" style="color:var(--theme-accent-text);border-color:var(--theme-soft-border);" data-confirm-delete-folder="${escHtml(sheet.folderId)}">
                   ${escHtml(pickLang("ลบโฟลเดอร์นี้", "Delete folder"))}
                 </button>`
              : ""
          }
        </div>
      </div>
    `;
  }

  // Pick Cover sheet
  if (sheet.type === "pickCover") {
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-white-sheet">
          <div class="figma-sheet-handle"></div>
          <h3 style="margin:0;font-size:20px;color:var(--ink-primary);">${escHtml(pickLang("เลือกรูปปก", "Choose cover"))}</h3>
          <p class="tiny-hint" style="margin:0;">${escHtml(sheet.returnSheet.nameDraft || pickLang("โฟลเดอร์", "Folder"))}</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            ${COVER_CHOICES.map((c) => {
              const selected = sheet.returnSheet.coverDraft === c.src;
              return `
                <button
                  type="button"
                  class="folder-card"
                  style="padding:6px;border-color:${selected ? "var(--theme-accent)" : "var(--border-card)"};"
                  data-select-cover="${escHtml(c.src)}"
                >
                  <div class="folder-cover-wrap" style="height:76px;">
                    <img src="${escHtml(safeImgUrl(c.src))}" alt="${escHtml(c.label)}" />
                  </div>
                  <span style="font-size:12.5px;font-weight:600;color:var(--ink-primary);">${escHtml(c.label)}</span>
                </button>`;
            }).join("")}
          </div>
          <button type="button" class="figma-btn-outline-48 full" data-back-to-folder-edit="1">${escHtml(pickLang("กลับไปแก้ไข", "Back to edit"))}</button>
        </div>
      </div>
    `;
  }

  // 24 Share Folder Sheet: 319:3107 (Discord-style expiry, max uses & role)
  if (sheet.type === "invite") {
    const folder = getFolderById(sheet.folderId);
    if (!folder) return "";
    const count = getFolderCount(folder);
    const sharePerm = state.ui.sharePermission === "editor" ? "editor" : "viewer";
    const inviteExpiry = state.ui.inviteExpiry || "7d";
    const inviteMaxUses = String(state.ui.inviteMaxUses ?? "");
    const shareState = state.ui.shareSheetState || "idle";

    const memberBundle = state.ui.folderMembers?.[folder.id] || null;
    const members = Array.isArray(memberBundle?.members) ? memberBundle.members : [];
    const activeInvites = Array.isArray(memberBundle?.active_invites) ? memberBundle.active_invites : [];
    const preferredInviteUrl = activeInvites[0]?.invite_url || folder.inviteUrl || "";
    const inviteUrl = buildFolderInviteUrl(folder, sharePerm, preferredInviteUrl);
    const ownerId = memberBundle?.owner_id || folder.ownerId || "";
    const { isOwner } = computeWebFolderShareState(folder, memberBundle);
    const folderCoverThumb = safeImgUrl(folder.cover) || resolveMediaThumbUrl((state.data.links || []).find((l) => l.folderId === folder.id)) || "";

    const formatInvExpiry = (inv) => {
      if (inv.never_expires || inv.expires_at === null) return pickLang("ไม่มีวันหมดอายุ", "Never expires");
      if (!inv.expires_at) return pickLang("จำกัดเวลา", "Limited time");
      try {
        const dt = new Date(inv.expires_at);
        if (!Number.isNaN(dt.getTime())) {
          const lang = document.documentElement?.lang === "en" ? "en-US" : "th-TH";
          return pickLang("หมดอายุ ", "Expires ") + new Intl.DateTimeFormat(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(dt);
        }
      } catch {}
      return pickLang("จำกัดเวลา", "Limited time");
    };

    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div
          class="bottom-sheet figma-share-sheet"
          data-node-id="${shareState === "loading" ? "319:3429" : shareState === "error" ? "319:3751" : "319:3107"}"
        >
          <div class="figma-share-header">
            <h3 class="figma-share-title">${escHtml(pickLang("เชิญเพื่อนเข้าโฟลเดอร์", "Invite to folder"))}</h3>
            <button type="button" class="figma-share-close-btn" data-close-sheet="1" aria-label="${escHtml(t("close"))}">×</button>
          </div>

          <div class="figma-share-folder-preview">
            ${
              folderCoverThumb
                ? `<img class="figma-share-thumb" src="${escHtml(folderCoverThumb)}" alt="${escHtml(folder.name)}" />`
                : `<div class="figma-share-thumb" style="display:flex;align-items:center;justify-content:center;color:var(--ink-secondary);">${icons.folder(24)}</div>`
            }
            <div class="figma-share-folder-meta">
              <strong>${escHtml(folder.name)}</strong>
              <span>${escHtml(pickLang(`${count} ลิงก์ที่บันทึก · ${members.length || 1} สมาชิก`, `${count} links · ${members.length || 1} members`))}</span>
            </div>
          </div>

          <div class="figma-sheet-field">
            <span class="figma-share-label">${escHtml(pickLang("สิทธิ์ของผู้ได้รับเชิญ", "Invitee permission"))}</span>
            <div class="figma-share-perm-group">
              <button
                type="button"
                class="figma-share-perm-pill ${sharePerm === "viewer" ? "selected" : ""}"
                data-action="set-invite-role"
                data-role="viewer"
              >${escHtml(pickLang("ผู้ดู (Viewer)", "Viewer"))}</button>
              <button
                type="button"
                class="figma-share-perm-pill ${sharePerm === "editor" ? "selected" : ""}"
                data-action="set-invite-role"
                data-role="editor"
              >${escHtml(pickLang("ผู้แก้ไข (Editor)", "Editor"))}</button>
            </div>
          </div>

          <div class="invite-config-grid">
            <div class="figma-sheet-field">
              <label class="figma-share-label" for="invite-expiry-select">${escHtml(pickLang("หมดอายุลิงก์", "Link expiration"))}</label>
              <select id="invite-expiry-select" class="invite-select" data-invite-expiry="1">
                <option value="30m" ${inviteExpiry === "30m" ? "selected" : ""}>${escHtml(pickLang("30 นาที", "30 minutes"))}</option>
                <option value="1h" ${inviteExpiry === "1h" ? "selected" : ""}>${escHtml(pickLang("1 ชั่วโมง", "1 hour"))}</option>
                <option value="6h" ${inviteExpiry === "6h" ? "selected" : ""}>${escHtml(pickLang("6 ชั่วโมง", "6 hours"))}</option>
                <option value="12h" ${inviteExpiry === "12h" ? "selected" : ""}>${escHtml(pickLang("12 ชั่วโมง", "12 hours"))}</option>
                <option value="1d" ${inviteExpiry === "1d" ? "selected" : ""}>${escHtml(pickLang("1 วัน", "1 day"))}</option>
                <option value="7d" ${inviteExpiry === "7d" ? "selected" : ""}>${escHtml(pickLang("7 วัน", "7 days"))}</option>
                <option value="never" ${inviteExpiry === "never" ? "selected" : ""}>${escHtml(pickLang("ไม่มีวันหมดอายุ", "Never expires"))}</option>
              </select>
            </div>
            <div class="figma-sheet-field">
              <label class="figma-share-label" for="invite-uses-select">${escHtml(pickLang("จำนวนครั้งที่ใช้ได้", "Max uses"))}</label>
              <select id="invite-uses-select" class="invite-select" data-invite-max-uses="1">
                <option value="" ${inviteMaxUses === "" ? "selected" : ""}>${escHtml(pickLang("ไม่จำกัด", "Unlimited"))}</option>
                <option value="1" ${inviteMaxUses === "1" ? "selected" : ""}>${escHtml(pickLang("1 ครั้ง", "1 use"))}</option>
                <option value="5" ${inviteMaxUses === "5" ? "selected" : ""}>${escHtml(pickLang("5 ครั้ง", "5 uses"))}</option>
                <option value="10" ${inviteMaxUses === "10" ? "selected" : ""}>${escHtml(pickLang("10 ครั้ง", "10 uses"))}</option>
                <option value="25" ${inviteMaxUses === "25" ? "selected" : ""}>${escHtml(pickLang("25 ครั้ง", "25 uses"))}</option>
                <option value="50" ${inviteMaxUses === "50" ? "selected" : ""}>${escHtml(pickLang("50 ครั้ง", "50 uses"))}</option>
              </select>
            </div>
          </div>

          <div class="figma-sheet-field">
            <span class="figma-share-label">${escHtml(pickLang("ลิงก์คำเชิญล่าสุด", "Latest invite link"))}</span>
            <div class="figma-share-url-box">
              ${
                shareState === "loading"
                  ? `<span class="figma-share-url-muted">${escHtml(pickLang("กำลังสร้างลิงก์คำเชิญ…", "Generating invite link…"))}</span>`
                  : shareState === "error"
                    ? `<span class="figma-share-url-error">${escHtml(pickLang("สร้างลิงก์ไม่สำเร็จ กรุณาลองอีกครั้ง", "Failed to create invite link. Please try again."))}</span>`
                    : `
                  <span class="figma-share-url-text">${escHtml(inviteUrl)}</span>
                  <button type="button" class="figma-red-inline-action" data-copy-invite="${escHtml(inviteUrl)}">${escHtml(pickLang("คัดลอก", "Copy"))}</button>`
              }
            </div>
          </div>

          ${
            isOwner
              ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%;">
                   <button
                     type="button"
                     class="figma-btn-outline-48"
                     data-action="generate-share-link"
                     ${shareState === "loading" ? "disabled" : ""}
                   >${escHtml(pickLang("สร้างลิงก์ใหม่", "Create new link"))}</button>
                   <button
                     type="button"
                     class="figma-btn-red-48"
                     data-copy-invite="${escHtml(inviteUrl)}"
                     ${shareState === "loading" ? "disabled" : ""}
                   >${escHtml(pickLang("คัดลอกลิงก์เชิญ", "Copy invite link"))}</button>
                 </div>`
              : `<button
                   type="button"
                   class="figma-btn-red-48 full"
                   data-copy-invite="${escHtml(inviteUrl)}"
                   ${shareState === "loading" ? "disabled" : ""}
                 >${escHtml(pickLang("คัดลอกลิงก์เชิญ", "Copy invite link"))}</button>`
          }

          <button
            type="button"
            class="figma-btn-outline-48 full ${shareState !== "idle" ? "is-muted" : ""}"
            ${shareState !== "idle" ? "disabled" : ""}
            data-open-invite-apps="${escHtml(folder.id)}"
          >${escHtml(pickLang("แชร์ผ่านแอปอื่น", "Share via another app"))}</button>

          <p class="figma-share-footnote">
            ${escHtml(pickLang("สิทธิ์ที่เลือก:", "Selected role:"))} ${escHtml(sharePerm === "editor" ? pickLang("ผู้แก้ไข (เพิ่ม/แก้ไขลิงก์ได้)", "Editor (can add/edit links)") : pickLang("ผู้ดู (อ่านอย่างเดียว)", "Viewer (read-only)"))}
          </p>

          ${
            members.length > 0 || activeInvites.length > 0
              ? `
            <div class="figma-sheet-field" style="width:100%;">
              <span class="figma-share-label">${escHtml(pickLang(`สมาชิกที่เข้าร่วม (${members.length}) · ลิงก์ที่ใช้งานอยู่ (${activeInvites.length})`, `Members (${members.length}) · Active invites (${activeInvites.length})`))}</span>
              <div class="figma-member-list">
                ${members
                  .map((m) => {
                    const uid = m.user_id || m.userId || "";
                    const isMemberOwner = uid === ownerId || m.role === "owner";
                    const nextRole = m.role === "editor" ? "viewer" : "editor";
                    const label = m.display_name || m.email || (uid ? pickLang(`สมาชิก ${uid.slice(0, 6)}`, `Member ${uid.slice(0, 6)}`) : pickLang("สมาชิก", "Member"));
                    return `
                      <div class="figma-member-row">
                        <div class="figma-member-meta">
                          <strong>${escHtml(label)}</strong>
                          <span>${escHtml(isMemberOwner ? pickLang("เจ้าของโฟลเดอร์", "Owner") : m.role === "editor" ? pickLang("ผู้แก้ไข (Editor)", "Editor") : pickLang("ผู้ดู (Viewer)", "Viewer"))}</span>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px;">
                          ${
                            isOwner && !isMemberOwner && uid
                              ? `
                            <button type="button" class="btn-outline-pill" style="height:28px;padding:0 10px;font-size:11.5px;" data-change-member-role="${escHtml(uid)}" data-role="${nextRole}">
                              ${escHtml(nextRole === "editor" ? pickLang("สลับเป็นแก้ไข", "Make Editor") : pickLang("สลับเป็นดู", "Make Viewer"))}
                            </button>
                            <button type="button" class="btn-outline-pill" style="height:28px;padding:0 10px;font-size:11.5px;color:var(--theme-accent-text);" data-remove-member="${escHtml(uid)}">
                              ${escHtml(pickLang("นำออก", "Remove"))}
                            </button>`
                              : ""
                          }
                        </div>
                      </div>`;
                  })
                  .join("")}
                ${activeInvites
                  .map((inv) => {
                    const invLink = inv.invite_url || buildFolderInviteUrl({ id: folder.id, inviteSlug: inv.token }, inv.role);
                    const usesText = inv.max_uses
                      ? pickLang(`ใช้ไป ${Number(inv.use_count || 0)}/${Number(inv.max_uses)} ครั้ง`, `Used ${Number(inv.use_count || 0)}/${Number(inv.max_uses)}`)
                      : `${Number(inv.use_count || 0) > 0 ? pickLang(`ใช้ไป ${Number(inv.use_count)} ครั้ง · `, `Used ${Number(inv.use_count)} · `) : ""}${pickLang("ไม่จำกัดครั้ง", "Unlimited")}`;
                    return `
                  <div class="figma-member-row">
                    <div class="figma-member-meta">
                      <strong>${inv.role === "editor" ? "Editor" : "Viewer"} · ${escHtml(formatInvExpiry(inv))}</strong>
                      <span>${escHtml(usesText)} · ${escHtml((inv.token || "").slice(0, 10))}…</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <button type="button" class="btn-outline-pill" style="height:28px;padding:0 10px;font-size:11.5px;" data-copy-invite="${escHtml(invLink)}">${escHtml(pickLang("คัดลอก", "Copy"))}</button>
                      ${
                        isOwner && inv.token
                          ? `<button type="button" class="btn-outline-pill" style="height:28px;padding:0 10px;font-size:11.5px;color:var(--theme-accent-text);" data-revoke-invite="${escHtml(inv.token)}">${escHtml(t("cancel"))}</button>`
                          : ""
                      }
                    </div>
                  </div>`;
                  })
                  .join("")}
              </div>
            </div>`
              : ""
          }
        </div>
      </div>
    `;
  }

  // 24.1 Folder · เลือกแอปแชร์
  if (sheet.type === "inviteShareApp") {
    const folder = getFolderById(sheet.folderId);
    if (!folder) return "";
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-share-sheet">
          <div class="figma-sheet-handle"></div>
          <div class="figma-share-header">
            <h3 class="figma-share-title">${escHtml(pickLang("แชร์คำเชิญ", "Share invite"))}</h3>
            <button type="button" class="figma-share-close-btn" data-close-sheet="1" aria-label="${escHtml(t("close"))}">×</button>
          </div>
          <p class="tiny-hint" style="margin:0;">${escHtml(pickLang(`เลือกแอปเพื่อสร้างข้อความเชิญเข้าโฟลเดอร์ ${folder.name}`, `Choose an app to share invite to ${folder.name}`))}</p>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;width:100%;">
            ${["LINE", "Messages", pickLang("อีเมล", "Email")]
              .map(
                (app) => `
              <button type="button" class="figma-btn-outline-44" data-open-invite-preview="${escHtml(folder.id)}" data-share-app="${escHtml(app)}">
                ${app}
              </button>`
              )
              .join("")}
          </div>
        </div>
      </div>
    `;
  }

  if (sheet.type === "invitePreview") {
    const folder = getFolderById(sheet.folderId);
    if (!folder) return "";
    const activeInvites = Array.isArray(state.ui.folderMembers?.[folder.id]?.active_invites)
      ? state.ui.folderMembers[folder.id].active_invites
      : [];
    const inviteUrl = buildFolderInviteUrl(
      folder,
      state.ui.sharePermission || "viewer",
      activeInvites[0]?.invite_url || folder.inviteUrl
    );
    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-share-sheet">
          <div class="figma-sheet-handle"></div>
          <div class="figma-share-header">
            <h3 class="figma-share-title">${escHtml(pickLang("ตัวอย่างข้อความเชิญ", "Invite message preview"))}</h3>
            <button type="button" class="figma-share-close-btn" data-close-sheet="1" aria-label="${escHtml(t("close"))}">×</button>
          </div>
          <span style="font-size:13px;font-weight:700;color:var(--ink-secondary);">${escHtml(pickLang("ผ่าน", "Via"))} ${escHtml(sheet.appName || "LINE")}</span>
          <div style="background:var(--bg-muted);border-radius:12px;padding:12px;font-size:13px;width:100%;">
            <div>${escHtml(pickLang(`ชวนมาดูและช่วยกันเก็บลิงก์ในโฟลเดอร์ "${folder.name}" บน Sherlink`, `Join me to save and view links in "${folder.name}" on Sherlink`))}</div>
            <div style="color:var(--theme-accent-text);margin-top:4px;font-weight:600;word-break:break-all;">${escHtml(inviteUrl)}</div>
          </div>
          <button type="button" class="figma-sheet-submit-btn" data-preview-recipient-invite="${escHtml(folder.id)}">
            ${icons.share(17)}
            <span>${escHtml(pickLang("ดูหน้าที่ผู้รับจะเห็น", "Preview recipient view"))}</span>
          </button>
        </div>
      </div>
    `;
  }

  if (sheet.type === "deleteFolderDialog") {
    const folder = getFolderById(sheet.folderId);
    if (!folder) return "";
    const count = getFolderCount(folder);
    return `
      <div class="modal-backdrop center" data-close-sheet="1">
        <div class="center-dialog">
          <h3 style="margin:0;font-size:19px;color:var(--ink-primary);">${escHtml(pickLang("ลบโฟลเดอร์นี้ไหม?", "Delete this folder?"))}</h3>
          <p style="margin:0;font-size:14px;font-weight:600;color:var(--ink-primary);">${escHtml(folder.name)}</p>
          <p style="margin:0;font-size:13px;color:var(--ink-secondary);">
            ${
              count > 0
                ? pickLang(`ลิงก์ทั้งหมด ${count} รายการในโฟลเดอร์นี้จะถูกย้ายไปที่ "ยังไม่จัดหมวด" และจะไม่ถูกลบ`, `All ${count} links in this folder will be moved to Uncategorized and will not be deleted`)
                : pickLang("โฟลเดอร์นี้จะถูกลบออกอย่างถาวร", "This folder will be permanently deleted")
            }
          </p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
            <button type="button" class="btn-outline-pill" data-close-sheet="1">${escHtml(t("cancel"))}</button>
            <button type="button" class="btn-accent-pill lg" data-execute-delete-folder="${escHtml(folder.id)}">
              ${escHtml(pickLang("ลบโฟลเดอร์", "Delete folder"))}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}
