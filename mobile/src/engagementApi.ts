import { apiFetch, type ApiResult } from "./api";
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
