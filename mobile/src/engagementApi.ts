import { apiFetch, type ApiResult } from "./api";
import { getCachedLanguage, pickMobileLang } from "./i18n";
import type {
  ItemComment,
  ItemEngagementResponse,
  ItemReactionSummary,
} from "./storage";

export async function fetchItemEngagement(itemId: string): Promise<ApiResult<ItemEngagementResponse>> {
  return apiFetch<ItemEngagementResponse>(`/api/items/${encodeURIComponent(itemId)}/engagement`);
}

export async function createItemComment(
  itemId: string,
  body: string,
): Promise<ApiResult<ItemComment>> {
  return apiFetch<ItemComment>(`/api/items/${encodeURIComponent(itemId)}/comments`, {
    method: "POST",
    body: { body: body.trim() },
  });
}

export async function updateItemComment(
  itemId: string,
  commentId: string,
  body: string,
): Promise<ApiResult<ItemComment>> {
  return apiFetch<ItemComment>(
    `/api/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`,
    {
      method: "PATCH",
      body: { body: body.trim() },
    },
  );
}

export async function deleteItemComment(
  itemId: string,
  commentId: string,
): Promise<ApiResult<{ deleted: boolean; item_id: string; comment_id: string }>> {
  return apiFetch<{ deleted: boolean; item_id: string; comment_id: string }>(
    `/api/items/${encodeURIComponent(itemId)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" },
  );
}

export function resolveMobileEngagementControlState(
  engagement: ItemEngagementResponse | null,
  engagementLoading: boolean,
  engagementError: string,
) {
  const isEngLoading = engagementLoading || (!engagement && !engagementError);
  const engControlsDisabled = isEngLoading || (!engagement && Boolean(engagementError));
  return {
    isEngLoading,
    engControlsDisabled,
    engComments: engagement?.comments ?? [],
    engReactions: engagement?.reactions ?? [],
    engCommentCount:
      typeof engagement?.comment_count === "number"
        ? engagement.comment_count
        : (engagement?.comments?.length ?? 0),
    engHasMoreComments: Boolean(engagement?.has_more_comments),
    engCanComment: engagement ? Boolean(engagement.can_comment) : true,
    engCanReact: engagement ? Boolean(engagement.can_react) : true,
    engIsViewer: engagement?.role === "viewer",
    engIsShared: Boolean(engagement?.is_shared_folder),
  };
}

export function resolveMobileEngagementRealtimeOutcome(
  engRes: ApiResult<ItemEngagementResponse>,
): { kind: "update"; data: ItemEngagementResponse } | { kind: "revoke" | "error"; error: string } {
  if (engRes.ok && engRes.data) {
    return { kind: "update", data: engRes.data };
  }
  if (engRes.status === 403 || engRes.status === 404) {
    return {
      kind: "revoke",
      error:
        engRes.error ||
        pickMobileLang(
          getCachedLanguage(),
          "คุณไม่มีสิทธิ์เข้าถึงความคิดเห็นของโพสต์นี้แล้ว",
          "You no longer have access to comments on this post",
        ),
    };
  }
  return {
    kind: "error",
    error: engRes.error || pickMobileLang(getCachedLanguage(), "โหลดความคิดเห็นไม่สำเร็จ", "Failed to load comments"),
  };
}

export async function toggleItemReaction(
  itemId: string,
  emoji: string,
): Promise<ApiResult<{ item_id: string; emoji: string; active: boolean; reactions: ItemReactionSummary[] }>> {
  return apiFetch<{ item_id: string; emoji: string; active: boolean; reactions: ItemReactionSummary[] }>(
    `/api/items/${encodeURIComponent(itemId)}/reactions/toggle`,
    {
      method: "POST",
      body: { emoji: emoji.trim() },
    },
  );
}
