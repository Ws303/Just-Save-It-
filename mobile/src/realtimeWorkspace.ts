import { subscribePhoenixRealtime } from "./realtimeEngagement";

export interface WorkspaceRealtimeOptions {
  accessToken?: string;
  getAccessToken?: () => Promise<string | null>;
  debounceMs?: number;
  onEvent: () => void;
}

/**
 * Subscribe to workspace-level Supabase Realtime `postgres_changes` (`items`, `folders`,
 * `folder_members`, `reminders`) while a Mobile tab or folder screen is focused.
 */
export function subscribeWorkspaceRealtime({
  accessToken,
  getAccessToken,
  debounceMs = 600,
  onEvent,
}: WorkspaceRealtimeOptions): () => void {
  return subscribePhoenixRealtime({
    topic: "realtime:public:workspace",
    tables: [
      { table: "items" },
      { table: "folders" },
      { table: "folder_members" },
      { table: "reminders" },
    ],
    accessToken,
    getAccessToken,
    debounceMs,
    onEvent,
  });
}
