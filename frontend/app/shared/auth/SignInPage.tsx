"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, KeyRound, Loader2, Lock, Mail, ShieldCheck, UserRound, Waves } from "lucide-react";
import { forgotPassword, login, registerAccount, resetPassword } from "./authClient";
import { notify } from "../notifications/notify";

type Props = {
  portal: "user" | "admin";
  title: string;
  subtitle: string;
  defaultNext: string;
  note: string;
};

type Mode = "signin" | "register" | "forgot";

function SignInForm({ portal, title, subtitle, defaultNext, note }: Props) {
  const router = useRouter();
  const params = useSearchParams();
  const goBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else router.push("/homepage");
  };
  const [mode, setMode] = useState<Mode>("signin");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const switchMode = (nextMode: Mode) => {
    setMode(nextMode);
    setError("");
    setNotice("");
    setPassword("");
    setConfirmPassword("");
    setResetCode("");
    setCodeSent(false);
  };

  const redirectAfterLogin = () => {
    const next = params.get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
    // Full page load, not router.replace: in production builds Next prefetches /admin links
    // while signed out and caches the middleware redirect to this page, so a client-side
    // navigation would bounce straight back here and leave the button spinning.
    window.location.replace(safeNext ?? defaultNext);
  };

  const submitSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const user = await login(email, password, portal);
      notify.success(
        user?.full_name ? `Welcome back, ${user.full_name}!` : "Signed in successfully.",
        { title: "Login successful", persist: true },
      );
      redirectAfterLogin();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Login failed";
      setError(msg);
      notify.error(msg, { title: "Login failed" });
      setBusy(false);
    }
  };

  const submitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 8) {
      const msg = "Password must be at least 8 characters";
      setError(msg);
      notify.error(msg);
      return;
    }
    if (password !== confirmPassword) {
      const msg = "Passwords do not match";
      setError(msg);
      notify.error(msg);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await registerAccount(email, password, fullName.trim(), portal);
      if (res.approved) {
        notify.success(res.message || "Account created successfully.", {
          title: "Registration successful",
          persist: true,
        });
        redirectAfterLogin();
        return;
      }
      setNotice(res.message);
      notify.info(res.message, { title: "Registration submitted" });
      setPassword("");
      setConfirmPassword("");
      setBusy(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed";
      setError(msg);
      notify.error(msg, { title: "Registration failed" });
      setBusy(false);
    }
  };

  const submitForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!codeSent) {
        const msg = await forgotPassword(email, portal);
        setCodeSent(true);
        setNotice(msg);
        notify.success(msg, { title: "Reset code sent" });
      } else {
        if (password.length < 8) {
          const msg = "New password must be at least 8 characters";
          setError(msg);
          notify.error(msg);
          setBusy(false);
          return;
        }
        if (password !== confirmPassword) {
          const msg = "Passwords do not match";
          setError(msg);
          notify.error(msg);
          setBusy(false);
          return;
        }
        const msg = await resetPassword(email, resetCode, password, portal);
        setMode("signin");
        setCodeSent(false);
        setResetCode("");
        setPassword("");
        setConfirmPassword("");
        setNotice(msg);
        notify.success(msg, { title: "Password updated" });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Request failed";
      setError(msg);
      notify.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const heading = mode === "register"
    ? (portal === "admin" ? "Data Admin registration" : "Create account")
    : mode === "forgot"
      ? "Reset password"
      : title;

  const subheading = mode === "register"
    ? (portal === "admin" ? "Register for Data Admin upload access (requires approval)" : "Register to view data and save your sessions")
    : mode === "forgot"
      ? (codeSent ? "Enter the 6-digit code sent to your email and your new password" : "Enter your registered email to receive a reset code")
      : subtitle;

  return (
    <div className="flex min-h-[calc(100vh-220px)] items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-4">
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
        </div>
        <div className="mb-6 flex flex-col items-center text-center">
          <div className={`mb-3 flex h-12 w-12 items-center justify-center rounded-xl text-white shadow ${portal === "admin" ? "bg-slate-800" : "bg-sky-700"}`}>
            {portal === "admin" ? <ShieldCheck className="h-6 w-6" /> : <Waves className="h-6 w-6" />}
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{heading}</h1>
          <p className="mt-1 text-sm text-slate-500">{subheading}</p>
        </div>

        <div className="mb-4 grid grid-cols-2 rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => switchMode("signin")}
            className={`rounded-lg py-2 transition ${mode === "signin" ? "bg-sky-700 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => switchMode("register")}
            className={`rounded-lg py-2 transition ${mode === "register" ? "bg-sky-700 text-white shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
          >
            Register
          </button>
        </div>

        {mode === "signin" ? (
          <form onSubmit={submitSignIn} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Email</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Mail className="h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                  placeholder="name@example.com"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Password</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Lock className="h-4 w-4 text-slate-400" />
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                />
              </div>
            </label>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className="text-xs font-medium text-sky-700 hover:underline"
              >
                Forgot password?
              </button>
            </div>

            {notice ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p> : null}
            {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-800 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Sign in
            </button>
          </form>
        ) : mode === "register" ? (
          <form onSubmit={submitRegister} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            {portal === "admin" ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Data Admin accounts must be approved before uploading data.
              </p>
            ) : null}

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Full name</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <UserRound className="h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                  placeholder={portal === "admin" ? "Data Admin name" : "Your name"}
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Email</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Mail className="h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                  placeholder="name@example.com"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Password</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Lock className="h-4 w-4 text-slate-400" />
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                  placeholder="Minimum 8 characters"
                />
              </div>
            </label>

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Confirm password</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Lock className="h-4 w-4 text-slate-400" />
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full py-2.5 text-sm outline-none"
                />
              </div>
            </label>

            {notice ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</p> : null}
            {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-800 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Register
            </button>
          </form>
        ) : (
          <form onSubmit={submitForgot} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Email</span>
              <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                <Mail className="h-4 w-4 text-slate-400" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={codeSent}
                  className="w-full py-2.5 text-sm outline-none disabled:text-slate-500"
                  placeholder="name@example.com"
                />
              </div>
            </label>

            {codeSent ? (
              <>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Verification code</span>
                  <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                    <KeyRound className="h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      className="w-full py-2.5 text-sm outline-none"
                      placeholder="6-digit code"
                    />
                  </div>
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">New password</span>
                  <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                    <Lock className="h-4 w-4 text-slate-400" />
                    <input
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full py-2.5 text-sm outline-none"
                      placeholder="Minimum 8 characters"
                    />
                  </div>
                </label>

                <label className="block">
                  <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Confirm new password</span>
                  <div className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 focus-within:border-sky-600 focus-within:ring-2 focus-within:ring-sky-100">
                    <Lock className="h-4 w-4 text-slate-400" />
                    <input
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full py-2.5 text-sm outline-none"
                    />
                  </div>
                </label>
              </>
            ) : null}

            {notice ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p> : null}
            {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-700 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-800 disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {codeSent ? "Reset password" : "Send reset code"}
            </button>

            <button
              type="button"
              onClick={() => switchMode("signin")}
              className="w-full text-center text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Back to sign in
            </button>
          </form>
        )}

        <p className="mt-4 text-center text-xs text-slate-500">
          {note}
        </p>
      </div>
    </div>
  );
}

/** Sign-in page shared by /login (users) and /admin/login (superusers). */
export default function SignInPage(props: Props) {
  return (
    <Suspense>
      <SignInForm {...props} />
    </Suspense>
  );
}
