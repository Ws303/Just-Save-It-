import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./api";

export interface ScopedEngagementRealtimeOptions {
  itemId: string;
  accessToken: string;
  onEvent: () => void;
}

interface RealtimeMessage {
  event?: string;
}

const HEARTBEAT_INTERVAL_MS = 30000;
const DEBOUNCE_EVENT_MS = 250;
const MAX_RECONNECT_ATTEMPTS = 5;

function buildRealtimeWsUrl(baseUrl: string, anonKey: string): string {
  const wsBase = baseUrl
    .trim()
    .replace(/^https:/i, "wss:")
    .replace(/^http:/i, "ws:")
    .replace(/\/+$/, "");
  return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(anonKey)}&vsn=1.0.0`;
}

/**
 * Subscribe to Supabase Realtime postgres_changes for a single shared-folder item's
 * comments & reactions while the Mobile detail screen is focused.
 */
export function subscribeItemEngagementRealtime({
  itemId,
  accessToken,
  onEvent,
}: ScopedEngagementRealtimeOptions): () => void {
  const cleanItemId = itemId.trim();
  const baseUrl = SUPABASE_URL.trim();
  const anonKey = SUPABASE_ANON_KEY.trim();
  if (!cleanItemId || !baseUrl || !anonKey || typeof WebSocket === "undefined") {
    return () => {};
  }

  let closed = false;
  let refCounter = 1;
  let reconnectAttempt = 0;
  let socket: WebSocket | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const nextRef = (): string => {
    const cur = refCounter;
    refCounter += 1;
    return String(cur);
  };

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const scheduleTrigger = () => {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!closed) onEvent();
    }, DEBOUNCE_EVENT_MS);
  };

  const connect = () => {
    if (closed) return;
    const wsUrl = buildRealtimeWsUrl(baseUrl, anonKey);
    let sock: WebSocket;
    try {
      sock = new WebSocket(wsUrl);
      socket = sock;
    } catch {
      return;
    }

    sock.onopen = () => {
      if (closed || socket !== sock) return;
      reconnectAttempt = 0;
      const effectiveToken = accessToken.trim() || anonKey;
      const filter = `item_id=eq.${cleanItemId}`;
      try {
        sock.send(
          JSON.stringify({
            topic: `realtime:public:item:${cleanItemId}`,
            event: "phx_join",
            payload: {
              config: {
                broadcast: { self: false },
                presence: { key: "" },
                postgres_changes: [
                  { event: "*", schema: "public", table: "item_comments", filter },
                  { event: "*", schema: "public", table: "item_reactions", filter },
                ],
              },
              access_token: effectiveToken,
            },
            ref: nextRef(),
          }),
        );
        if (effectiveToken && effectiveToken !== anonKey) {
          sock.send(
            JSON.stringify({
              topic: `realtime:public:item:${cleanItemId}`,
              event: "access_token",
              payload: { access_token: effectiveToken },
              ref: nextRef(),
            }),
          );
        }
      } catch {
        // ignore transient send error on closing socket
      }

      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        if (!closed && socket === sock && sock.readyState === 1) {
          try {
            sock.send(
              JSON.stringify({
                topic: "phoenix",
                event: "heartbeat",
                payload: {},
                ref: nextRef(),
              }),
            );
          } catch {
            // ignore heartbeat send failure
          }
        }
      }, HEARTBEAT_INTERVAL_MS);
    };

    sock.onmessage = (msgEvent) => {
      if (closed || socket !== sock) return;
      try {
        const raw = typeof msgEvent.data === "string" ? msgEvent.data : "";
        if (!raw) return;
        const parsed = JSON.parse(raw) as RealtimeMessage;
        if (
          parsed.event === "postgres_changes" ||
          parsed.event === "INSERT" ||
          parsed.event === "UPDATE" ||
          parsed.event === "DELETE"
        ) {
          scheduleTrigger();
        }
      } catch {
        // ignore malformed websocket frames
      }
    };

    const handleCloseOrError = () => {
      if (socket !== sock) return;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      socket = null;
      if (closed || reconnectAttempt >= MAX_RECONNECT_ATTEMPTS) return;
      const delayMs = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt));
      reconnectAttempt += 1;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delayMs);
    };

    sock.onerror = handleCloseOrError;
    sock.onclose = handleCloseOrError;
  };

  connect();

  return () => {
    closed = true;
    clearTimers();
    const active = socket;
    socket = null;
    if (active) {
      try {
        active.onopen = null;
        active.onmessage = null;
        active.onerror = null;
        active.onclose = null;
        active.close();
      } catch {
        // ignore close errors
      }
    }
  };
}
