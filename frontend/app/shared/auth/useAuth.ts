"use client";

import { useEffect, useState } from "react";
import { AuthUser, getUser, hydrateSession, onAuthChange } from "./authClient";

/** Current user synced from HttpOnly cookie + cross-tab BroadcastChannel; re-renders on login / logout in any tab. */
export function useAuth(): { user: AuthUser | null; ready: boolean } {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const sync = () => setUser(getUser());
    sync();
    setReady(true);
    void hydrateSession().then((u) => {
      if (u !== undefined) setUser(getUser());
    });
    return onAuthChange(sync);
  }, []);

  return { user, ready };
}
