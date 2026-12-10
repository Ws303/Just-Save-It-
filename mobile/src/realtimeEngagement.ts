import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./api";

export interface ScopedEngagementRealtimeOptions {
  itemId: string;
  accessToken?: string;
  getAccessToken?: () => Promise<string | null>;
  onEvent: () => void;
}

export interface PhoenixChannelTableSpec {
  event?: string;
  schema?: string;
  table: string;
  filter?: string;
}

export interface PhoenixRealtimeOptions {
  topic: string;
  tables: PhoenixChannelTableSpec[];
  accessToken?: string;
  getAccessToken?: () => Promise<string | null>;
  debounceMs?: number;
  maxReconnectAttempts?: number;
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
 * Shared Hermes-safe Phoenix WebSocket subscriber for Supabase Realtime `postgres_changes`.
 * Connects synchronously on initial call and refreshes access tokens via `getAccessToken` on reconnects.
 */
export function subscribePhoenixRealtime({
  topic,
  tables,
  accessToken = "",
  getAccessToken,
  debounceMs = DEBOUNCE_EVENT_MS,
  maxReconnectAttempts = MAX_RECONNECT_ATTEMPTS,
  onEvent,
}: PhoenixRealtimeOptions): () => void {
  const cleanTopic = topic.trim();
  const baseUrl = SUPABASE_URL.trim();
  const anonKey = SUPABASE_ANON_KEY.trim();
  if (!cleanTopic || !tables.length || !baseUrl || !anonKey || typeof WebSocket === "undefined") {
    return () => {};
  }

  let closed = false;
  let refCounter = 1;
  let reconnectAttempt = 0;
  let latestToken = String(accessToken || "").trim();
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
    }, debounceMs);
  };

  const sendAccessTokenFrame = (sock: WebSocket, token: string) => {
    const clean = token.trim();
    if (!clean || clean === anonKey || closed || socket !== sock || sock.readyState !== 1) return;
    try {
      sock.send(
        JSON.stringify({
          topic: cleanTopic,
          event: "access_token",
          payload: { access_token: clean },
          ref: nextRef(),
        }),
      );
    } catch {
      // ignore transient send error
    }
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
      const effectiveToken = latestToken || anonKey;
      const pgChanges = tables.map((spec) => ({
        event: spec.event || "*",
        schema: spec.schema || "public",
        table: spec.table,
        ...(spec.filter ? { filter: spec.filter } : {}),
      }));
      try {
        sock.send(
          JSON.stringify({
            topic: cleanTopic,
            event: "phx_join",
            payload: {
              config: {
                broadcast: { self: false },
                presence: { key: "" },
                postgres_changes: pgChanges,
              },
              access_token: effectiveToken,
            },
            ref: nextRef(),
          }),
        );
        if (effectiveToken && effectiveToken !== anonKey) {
          sock.send(
            JSON.stringify({
              topic: cleanTopic,
              event: "access_token",
              payload: { access_token: effectiveToken },
              ref: nextRef(),
            }),
          );
        } else if (getAccessToken) {
          void Promise.resolve(getAccessToken())
            .then((fresh) => {
              const cleanFresh = String(fresh || "").trim();
              if (cleanFresh) {
                latestToken = cleanFresh;
                sendAccessTokenFrame(sock, cleanFresh);
              }
            })
            .catch(() => {});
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
      if (closed || reconnectAttempt >= maxReconnectAttempts) return;
      const delayMs = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt));
      reconnectAttempt += 1;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (closed) return;
        if (getAccessToken) {
          void Promise.resolve(getAccessToken())
            .then((fresh) => {
              const cleanFresh = String(fresh || "").trim();
              if (cleanFresh) latestToken = cleanFresh;
            })
            .catch(() => {})
            .finally(() => {
              if (!closed) connect();
            });
          return;
        }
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

/**
 * Subscribe to Supabase Realtime postgres_changes for a single shared-folder item's
 * comments & reactions while the Mobile detail screen is focused.
 */
export function subscribeItemEngagementRealtime({
  itemId,
  accessToken,
  getAccessToken,
  onEvent,
}: ScopedEngagementRealtimeOptions): () => void {
  const cleanItemId = itemId.trim();
  if (!cleanItemId) return () => {};
  const filter = `item_id=eq.${cleanItemId}`;
  return subscribePhoenixRealtime({
    topic: `realtime:public:item:${cleanItemId}`,
    tables: [
      { table: "item_comments", filter },
      { table: "item_reactions", filter },
    ],
    accessToken,
    getAccessToken,
    debounceMs: DEBOUNCE_EVENT_MS,
    onEvent,
  });
}
