// Auth client: HttpOnly server cookies (same-site) + persistent Bearer token fallback (cross-domain .in <-> .xyz) + cross-tab sync.
import { BACKEND_URL } from "../config";
import { notify } from "../notifications/notify";

export type AuthUser = {
  id: number;
  email: string;
  full_name: string | null;
  role: "superuser" | "user";
};

const USER_STORAGE_KEY = "dss_user";
const ACCESS_TOKEN_KEY = "dss_access_token";
const REFRESH_TOKEN_KEY = "dss_refresh_token";
const LEGACY_STORAGE_KEY = "dss_auth";
const ROLE_COOKIE = "dss_role";
const AUTH_EVENT = "dss-auth-change";
const SYNC_CHANNEL = "slcr-dss-sync";

// Cached in memory and persisted in localStorage so cross-domain deployments
// (e.g. holistic.slcrdss.in -> holistic.slcrdss.xyz) stay authenticated across full page reloads
// even when third-party cookies are blocked or domain-mismatched.
let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Ignore storage errors (private mode / quota)
  }
}

function broadcastTabSync(user: AuthUser | null) {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL);
    ch.postMessage({ type: "AUTH_STATE", user });
    ch.close();
  } catch {
    // Ignore environments without BroadcastChannel support
  }
}

function readUser(): AuthUser | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as AuthUser;
    // Migrate legacy dss_auth cache if present.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as { user?: AuthUser; access_token?: string; refresh_token?: string };
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      if (parsed?.access_token) {
        memoryAccessToken = parsed.access_token;
        writeStorage(ACCESS_TOKEN_KEY, parsed.access_token);
      }
      if (parsed?.refresh_token) {
        memoryRefreshToken = parsed.refresh_token;
        writeStorage(REFRESH_TOKEN_KEY, parsed.refresh_token);
      }
      if (parsed?.user) {
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(parsed.user));
        return parsed.user;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function writeSession(user: AuthUser | null, tokens?: { access_token?: string; refresh_token?: string }, notifyRemote = true) {
  if (tokens?.access_token) {
    memoryAccessToken = tokens.access_token;
    writeStorage(ACCESS_TOKEN_KEY, tokens.access_token);
  } else if (!user) {
    memoryAccessToken = null;
    writeStorage(ACCESS_TOKEN_KEY, null);
  }

  if (tokens?.refresh_token) {
    memoryRefreshToken = tokens.refresh_token;
    writeStorage(REFRESH_TOKEN_KEY, tokens.refresh_token);
  } else if (!user) {
    memoryRefreshToken = null;
    writeStorage(REFRESH_TOKEN_KEY, null);
  }

  if (typeof window !== "undefined") {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (user) {
      localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
      document.cookie = `${ROLE_COOKIE}=${user.role}; path=/; max-age=${60 * 60 * 24}; SameSite=Lax`;
    } else {
      localStorage.removeItem(USER_STORAGE_KEY);
      document.cookie = `${ROLE_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
    }
    window.dispatchEvent(new Event(AUTH_EVENT));
    if (notifyRemote) broadcastTabSync(user);
  }
}

export function getUser(): AuthUser | null {
  return readUser();
}

export function getAccessToken(): string | null {
  if (!memoryAccessToken) memoryAccessToken = readStorage(ACCESS_TOKEN_KEY);
  return memoryAccessToken;
}

function getRefreshToken(): string | null {
  if (!memoryRefreshToken) memoryRefreshToken = readStorage(REFRESH_TOKEN_KEY);
  return memoryRefreshToken;
}

export function onAuthChange(listener: () => void): () => void {
  window.addEventListener(AUTH_EVENT, listener);
  window.addEventListener("storage", listener);
  let ch: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      ch = new BroadcastChannel(SYNC_CHANNEL);
      ch.onmessage = (event) => {
        if (event.data?.type === "AUTH_STATE") {
          writeSession(event.data.user ?? null, undefined, false);
          listener();
        }
      };
    } catch {
      ch = null;
    }
  }
  return () => {
    window.removeEventListener(AUTH_EVENT, listener);
    window.removeEventListener("storage", listener);
    ch?.close();
  };
}

let hydrating: Promise<AuthUser | null> | null = null;

/** Verify or recover user profile from the backend HttpOnly cookie session across tabs/subdomains. */
export async function hydrateSession(): Promise<AuthUser | null> {
  if (typeof window === "undefined") return null;
  hydrating ??= (async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/auth/me`, withAuth({ method: "GET" }));
      if (res.ok) {
        const user = (await res.json()) as AuthUser;
        writeSession(user, undefined, false);
        return user;
      }
      if (res.status === 401 && (await refresh())) {
        const retry = await fetch(`${BACKEND_URL}/api/auth/me`, withAuth({ method: "GET" }));
        if (retry.ok) {
          const user = (await retry.json()) as AuthUser;
          writeSession(user, undefined, false);
          return user;
        }
      }
      if (res.status === 401 && readUser()) {
        writeSession(null, undefined, false);
      }
      return null;
    } catch {
      return readUser();
    } finally {
      hydrating = null;
    }
  })();
  return hydrating;
}

export async function errorMessage(res: Response, fallback: string): Promise<string> {
  const data = await res.json().catch(() => null);
  return (data && (data.detail || data.error)) || `${fallback} (${res.status})`;
}

/** portal "admin" is the superuser page (/admin/login); "user" is everyone else. The backend refuses a mismatch. */
export async function login(email: string, password: string, portal: "user" | "admin" = "user"): Promise<AuthUser> {
  const res = await fetch(`${BACKEND_URL}/api/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, portal }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, "Login failed"));
  const data = await res.json();
  writeSession(data.user, { access_token: data.access_token, refresh_token: data.refresh_token });
  return data.user;
}

export type RegisterResult = {
  approved: boolean;
  pending_approval: boolean;
  message: string;
  user: AuthUser;
};

export async function registerAccount(
  email: string,
  password: string,
  fullName: string,
  portal: "user" | "admin" = "user",
): Promise<RegisterResult> {
  const res = await fetch(`${BACKEND_URL}/api/auth/register`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, full_name: fullName, portal }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, "Registration failed"));
  const data = await res.json();
  if (data.approved && data.user) {
    writeSession(data.user, { access_token: data.access_token, refresh_token: data.refresh_token });
  }
  return data;
}

export async function forgotPassword(email: string, portal: "user" | "admin" = "user"): Promise<string> {
  const res = await fetch(`${BACKEND_URL}/api/auth/forgot-password`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, portal }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, "Could not send reset code"));
  const data = await res.json();
  return data.message;
}

export async function resetPassword(
  email: string,
  code: string,
  newPassword: string,
  portal: "user" | "admin" = "user",
): Promise<string> {
  const res = await fetch(`${BACKEND_URL}/api/auth/reset-password`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code, new_password: newPassword, portal }),
  });
  if (!res.ok) throw new Error(await errorMessage(res, "Could not reset password"));
  const data = await res.json();
  return data.message;
}

export function logout(redirect = true) {
  fetch(`${BACKEND_URL}/api/auth/logout`, withAuth({ method: "POST" })).catch(() => {});
  writeSession(null);
  if (redirect && typeof window !== "undefined") {
    notify.info("Signed out successfully.", { title: "Signed out", persist: true });
    window.location.replace("/homepage");
  }
}

let refreshing: Promise<boolean> | null = null;

export async function refreshSession(): Promise<boolean> {
  return refresh();
}

async function refresh(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const refreshToken = getRefreshToken();
      const res = await fetch(`${BACKEND_URL}/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
      });
      if (!res.ok) return false;
      const data = await res.json();
      writeSession(data.user, { access_token: data.access_token, refresh_token: data.refresh_token });
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

function withAuth(init: RequestInit = {}): RequestInit {
  const token = getAccessToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  return { ...init, credentials: "include", headers };
}

/**
 * fetch() against the backend using HttpOnly cookies (plus in-memory bearer token when available);
 * refreshes expired sessions once and preserves anonymous access on public pages.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = path.startsWith("http") ? path : `${BACKEND_URL}${path}`;
  const hadSession = !!(getAccessToken() || readUser());
  let res = await fetch(url, withAuth(init));
  if (res.status === 401 && hadSession) {
    if (await refresh()) res = await fetch(url, withAuth(init));
    else logout(false);
  }
  return res;
}

/** XHR upload with HttpOnly cookie credentials so progress tracking works for files up to 1 GB. */
export function apiUpload(
  path: string,
  form: FormData,
  onProgress: (fraction: number) => void,
): { promise: Promise<{ status: number; body: any }>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const send = () =>
    new Promise<{ status: number; body: any }>((resolve, reject) => {
      xhr.open("POST", `${BACKEND_URL}${path}`);
      xhr.withCredentials = true;
      xhr.timeout = 120_000;
      const token = getAccessToken();
      if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        let body: any = null;
        try { body = JSON.parse(xhr.responseText); } catch { body = { detail: xhr.responseText }; }
        resolve({ status: xhr.status, body });
      };
      xhr.onerror = () => reject(new Error("Network error during upload"));
      xhr.ontimeout = () => reject(new Error("Upload timed out"));
      xhr.onabort = () => reject(new Error("Upload cancelled"));
      xhr.send(form);
    });
  const promise = (async () => {
    await apiFetch("/api/auth/me");
    return send();
  })();
  return { promise, abort: () => xhr.abort() };
}
