export type NotificationType = "success" | "error" | "warning" | "info";

export type NotificationOptions = {
  title?: string;
  /** Auto-dismiss delay in milliseconds (defaults to 4000ms). */
  duration?: number;
  /** Queue in sessionStorage so the notification survives a full-page redirect/reload. */
  persist?: boolean;
};

export type NotificationItem = {
  id: string;
  type: NotificationType;
  title?: string;
  message: string;
  duration: number;
  closing?: boolean;
  createdAt: number;
};

export const DEFAULT_NOTIFICATION_DURATION = 4000;
const PENDING_KEY = "dss_pending_notifications";
const MAX_VISIBLE = 5;
const EXIT_MS = 260;

type Listener = (items: NotificationItem[]) => void;

let items: NotificationItem[] = [];
const listeners = new Set<Listener>();
const dismissTimers = new Map<string, ReturnType<typeof setTimeout>>();
const removeTimers = new Map<string, ReturnType<typeof setTimeout>>();
let seq = 0;

function emit() {
  const snapshot = items;
  listeners.forEach((fn) => fn(snapshot));
}

function nextId(): string {
  seq += 1;
  return `notif-${Date.now()}-${seq}`;
}

function normalizeDuration(duration?: number): number {
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    return DEFAULT_NOTIFICATION_DURATION;
  }
  return duration;
}

function clearTimers(id: string) {
  const d = dismissTimers.get(id);
  if (d) {
    clearTimeout(d);
    dismissTimers.delete(id);
  }
  const r = removeTimers.get(id);
  if (r) {
    clearTimeout(r);
    removeTimers.delete(id);
  }
}

function scheduleDismiss(item: NotificationItem) {
  clearTimers(item.id);
  const timer = setTimeout(() => {
    dismissNotification(item.id);
  }, item.duration);
  dismissTimers.set(item.id, timer);
}

function enqueue(item: NotificationItem) {
  items = [...items.slice(-(MAX_VISIBLE - 1)), item];
  emit();
  scheduleDismiss(item);
}

function savePending(item: NotificationItem) {
  if (typeof window === "undefined") return;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    const list: NotificationItem[] = raw ? JSON.parse(raw) : [];
    list.push({ ...item, closing: false });
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-MAX_VISIBLE)));
  } catch {
    // Ignore storage errors (e.g., private mode quota)
  }
}

/** Flush notifications queued before a full-page redirect/reload into the live toast stack. */
export function consumePendingNotifications() {
  if (typeof window === "undefined") return;
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return;
    sessionStorage.removeItem(PENDING_KEY);
    const pending: NotificationItem[] = JSON.parse(raw);
    if (!Array.isArray(pending) || !pending.length) return;
    for (const p of pending) {
      if (!p || typeof p.message !== "string" || !p.message.trim()) continue;
      enqueue({
        id: nextId(),
        type: p.type ?? "info",
        title: p.title,
        message: p.message,
        duration: normalizeDuration(p.duration),
        createdAt: Date.now(),
      });
    }
  } catch {
    try {
      sessionStorage.removeItem(PENDING_KEY);
    } catch {
      // ignore
    }
  }
}

export function subscribeNotifications(listener: Listener): () => void {
  listeners.add(listener);
  listener(items);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissNotification(id: string) {
  const target = items.find((n) => n.id === id);
  if (!target || target.closing) return;
  const d = dismissTimers.get(id);
  if (d) {
    clearTimeout(d);
    dismissTimers.delete(id);
  }
  items = items.map((n) => (n.id === id ? { ...n, closing: true } : n));
  emit();
  const r = setTimeout(() => {
    removeTimers.delete(id);
    items = items.filter((n) => n.id !== id);
    emit();
  }, EXIT_MS);
  removeTimers.set(id, r);
}

export function clearNotifications() {
  items.forEach((n) => clearTimers(n.id));
  items = [];
  emit();
}

function show(message: string, type: NotificationType = "info", options?: NotificationOptions): string | null {
  const text = (message ?? "").toString().trim();
  if (!text) return null;

  const item: NotificationItem = {
    id: nextId(),
    type,
    title: options?.title,
    message: text,
    duration: normalizeDuration(options?.duration),
    createdAt: Date.now(),
  };

  if (options?.persist) {
    savePending(item);
    return item.id;
  }

  enqueue(item);
  return item.id;
}

export const notify = {
  show,
  success: (message: string, options?: NotificationOptions) => show(message, "success", options),
  error: (message: string, options?: NotificationOptions) => show(message, "error", options),
  warning: (message: string, options?: NotificationOptions) => show(message, "warning", options),
  info: (message: string, options?: NotificationOptions) => show(message, "info", options),
  dismiss: dismissNotification,
  clear: clearNotifications,
};
