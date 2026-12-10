import { isOwnedWatchLaterFolder, sortFolderItemsPinnedFirst } from "./itemHelpers";
import type { MobileFolderItem, MobileLinkItem } from "./storage";

export interface DetailNavContext {
  ids: string[];
  label: string;
  authGeneration: number;
  folderId?: string | null;
}

export interface SetDetailNavContextInput {
  ids: ReadonlyArray<string>;
  label?: string;
  authGeneration: number;
  folderId?: string | null;
}

export interface ResolveScopedDetailNavParams {
  targetId?: string | null;
  folderId?: string | null;
  allCachedItems: ReadonlyArray<MobileLinkItem>;
  allFolders: ReadonlyArray<MobileFolderItem>;
  context: DetailNavContext | null;
  currentAuthGeneration: number;
  defaultLabel: string;
  watchLaterLabel: string;
}

let _detailNavContext: DetailNavContext | null = null;

function dedupeNonEmptyIds(rawIds: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawIds || []) {
    const clean = typeof raw === "string" ? raw.trim() : "";
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function setDetailNavContext(input: SetDetailNavContextInput): void {
  const ids = dedupeNonEmptyIds(input.ids);
  _detailNavContext = {
    ids,
    label: String(input.label || "").trim(),
    authGeneration: Number.isFinite(input.authGeneration) ? input.authGeneration : 0,
    folderId: input.folderId ? String(input.folderId).trim() : null,
  };
}

export function getDetailNavContext(): DetailNavContext | null {
  if (!_detailNavContext) return null;
  return {
    ids: [..._detailNavContext.ids],
    label: _detailNavContext.label,
    authGeneration: _detailNavContext.authGeneration,
    folderId: _detailNavContext.folderId ?? null,
  };
}

export function clearDetailNavContext(): void {
  _detailNavContext = null;
}

function resolveFallbackFolderLabel(
  folderId: string,
  allFolders: ReadonlyArray<MobileFolderItem>,
  defaultLabel: string,
  watchLaterLabel: string,
): string {
  if (!folderId) return defaultLabel;
  if (folderId === "virtual-inbox") return watchLaterLabel;
  const matched = (allFolders || []).find((f) => f && f.id === folderId);
  if (!matched) return defaultLabel;
  if (isOwnedWatchLaterFolder(matched)) {
    return watchLaterLabel;
  }
  return matched.name || defaultLabel;
}

export function resolveScopedDetailNav(
  params: ResolveScopedDetailNavParams,
): { navIds: string[]; contextLabel: string } {
  const targetId = String(params.targetId || "").trim();
  const folderId = String(params.folderId || "").trim();
  const allItems = Array.isArray(params.allCachedItems) ? params.allCachedItems : [];
  const allFolders = Array.isArray(params.allFolders) ? params.allFolders : [];
  const ctx = params.context;

  const targetItem = targetId ? allItems.find((it) => it && it.id === targetId) : undefined;
  const fallbackFolderId = folderId || ctx?.folderId || targetItem?.folder_id || "";
  const fallbackLabel = resolveFallbackFolderLabel(
    fallbackFolderId,
    allFolders,
    params.defaultLabel,
    params.watchLaterLabel,
  );

  let navIds: string[];
  let contextLabel: string;

  if (
    ctx &&
    ctx.authGeneration === params.currentAuthGeneration &&
    targetId &&
    ctx.ids.includes(targetId)
  ) {
    if (allItems.length > 0) {
      const existingIds = new Set(allItems.map((it) => it?.id).filter(Boolean));
      navIds = dedupeNonEmptyIds(
        ctx.ids.filter((itemId) => itemId === targetId || existingIds.has(itemId)),
      );
    } else {
      navIds = dedupeNonEmptyIds(ctx.ids);
    }
    contextLabel = ctx.label || fallbackLabel;
  } else {
    let scopedItems: ReadonlyArray<MobileLinkItem>;
    if (folderId === "virtual-inbox") {
      scopedItems = allItems.filter((it) => it && !it.folder_id);
      contextLabel = params.watchLaterLabel;
    } else if (folderId) {
      const matchedFolder = allFolders.find((f) => f && f.id === folderId);
      const isWatchLaterReal = isOwnedWatchLaterFolder(matchedFolder);
      scopedItems = sortFolderItemsPinnedFirst(
        allItems.filter(
          (it) => it && (isWatchLaterReal ? !it.folder_id || it.folder_id === folderId : it.folder_id === folderId),
        ),
      );
      contextLabel = resolveFallbackFolderLabel(
        folderId,
        allFolders,
        params.defaultLabel,
        params.watchLaterLabel,
      );
    } else {
      scopedItems = allItems;
      contextLabel = resolveFallbackFolderLabel(
        targetItem?.folder_id || "",
        allFolders,
        params.defaultLabel,
        params.watchLaterLabel,
      );
    }
    navIds = dedupeNonEmptyIds(scopedItems.map((it) => it.id));
  }

  if (targetId && !navIds.includes(targetId)) {
    navIds = [targetId, ...navIds];
  }

  return { navIds, contextLabel };
}
