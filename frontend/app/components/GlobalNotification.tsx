"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import {
  consumePendingNotifications,
  dismissNotification,
  subscribeNotifications,
  type NotificationItem,
  type NotificationType,
} from "../shared/notifications/notify";

const TYPE_STYLES: Record<
  NotificationType,
  {
    label: string;
    Icon: typeof Info;
    ring: string;
    accent: string;
    iconBg: string;
    iconColor: string;
    bar: string;
  }
> = {
  success: {
    label: "Success",
    Icon: CheckCircle2,
    ring: "border-emerald-200",
    accent: "bg-emerald-500",
    iconBg: "bg-emerald-50",
    iconColor: "text-emerald-600",
    bar: "bg-emerald-500",
  },
  error: {
    label: "Error",
    Icon: XCircle,
    ring: "border-red-200",
    accent: "bg-red-500",
    iconBg: "bg-red-50",
    iconColor: "text-red-600",
    bar: "bg-red-500",
  },
  warning: {
    label: "Warning",
    Icon: AlertTriangle,
    ring: "border-amber-200",
    accent: "bg-amber-500",
    iconBg: "bg-amber-50",
    iconColor: "text-amber-600",
    bar: "bg-amber-500",
  },
  info: {
    label: "Notice",
    Icon: Info,
    ring: "border-sky-200",
    accent: "bg-sky-500",
    iconBg: "bg-sky-50",
    iconColor: "text-sky-600",
    bar: "bg-sky-500",
  },
};

export default function GlobalNotification() {
  const [items, setItems] = useState<NotificationItem[]>([]);

  useEffect(() => {
    const unsubscribe = subscribeNotifications(setItems);
    consumePendingNotifications();
    return unsubscribe;
  }, []);

  if (!items.length) return null;

  return (
    <div
      id="global-notification-root"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed right-4 top-4 z-[99999] flex w-[min(92vw,380px)] flex-col gap-2.5"
    >
      {items.map((item) => {
        const style = TYPE_STYLES[item.type] ?? TYPE_STYLES.info;
        const { Icon } = style;
        return (
          <div
            key={item.id}
            role={item.type === "error" ? "alert" : "status"}
            className={`pointer-events-auto relative overflow-hidden rounded-xl border bg-white/95 shadow-xl shadow-slate-900/10 backdrop-blur-sm ${style.ring} ${
              item.closing ? "dss-notify-exit" : "dss-notify-enter"
            }`}
          >
            <span aria-hidden className={`absolute bottom-0 left-0 top-0 w-1 ${style.accent}`} />
            <div className="flex items-start gap-3 px-4 py-3 pl-4">
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${style.iconBg} ${style.iconColor}`}>
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  {item.title || style.label}
                </p>
                <p className="mt-0.5 break-words text-sm leading-snug text-slate-800">
                  {item.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => dismissNotification(item.id)}
                aria-label="Dismiss notification"
                className="shrink-0 rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="h-0.5 w-full bg-slate-100">
              <div
                aria-hidden
                className={`dss-notify-progress h-full origin-left ${style.bar}`}
                style={{ animationDuration: `${item.duration}ms` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
