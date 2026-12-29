"use client";

import { BACKEND_URL } from "../config";

const CHANNEL_NAME = "slcr-dss-workspace-sync";

export type SyncMessage =
  | { type: "DATASET_CATALOG_UPDATED"; sourceId?: string; datasetId?: number }
  | {
      type: "SPLIT_STATE_SYNC";
      sourceId: string;
      selectedZones: string[];
      visibleDataKeys: string[];
      clipMode: "none" | "zones" | "polygon";
    };

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function getTabId(): string {
  return TAB_ID;
}

/** Broadcast an event to other open browser tabs on the same origin. */
export function broadcastWorkspaceEvent(msg: SyncMessage): void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage({ ...msg, sourceId: msg.sourceId || TAB_ID });
    ch.close();
  } catch {
    // BroadcastChannel unavailable
  }
}

/** Listen for cross-tab workspace events; returns an unsubscribe cleanup callback. */
export function subscribeWorkspaceEvents(onMessage: (msg: SyncMessage) => void): () => void {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return () => {};
  let ch: BroadcastChannel | null = null;
  try {
    ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (event: MessageEvent<SyncMessage>) => {
      const data = event.data;
      if (!data || data.sourceId === TAB_ID) return;
      onMessage(data);
    };
  } catch {
    ch = null;
  }
  return () => {
    ch?.close();
  };
}

/** Optional WebSocket room connection for syncing separate screens/devices via Redis Pub/Sub. */
export function connectSyncRoom(
  roomId: string,
  onMessage: (msg: SyncMessage) => void,
): { send: (msg: SyncMessage) => void; close: () => void } {
  if (typeof window === "undefined" || typeof WebSocket === "undefined" || !roomId) {
    return { send: () => {}, close: () => {} };
  }

  let closed = false;
  const base = BACKEND_URL.startsWith("http")
    ? BACKEND_URL.replace(/^http/, "ws")
    : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;
  const ws = new WebSocket(`${base}/api/ws/sync/${encodeURIComponent(roomId)}`);

  ws.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as SyncMessage;
      if (!parsed || parsed.sourceId === TAB_ID) return;
      onMessage(parsed);
    } catch {
      // Ignore malformed payloads
    }
  };

  return {
    send(msg: SyncMessage) {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ ...msg, sourceId: msg.sourceId || TAB_ID }));
      }
    },
    close() {
      closed = true;
      ws.close();
    },
  };
}
