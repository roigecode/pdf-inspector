"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        setError(res.status === 401 ? "invalid credentials" : `error ${res.status}`);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-lg border border-(--border) bg-(--panel) p-6">
        <div className="mb-6 flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-(--border-strong) bg-(--input) font-mono text-[11px] text-emerald-300">
            &gt;_
          </span>
          <span className="font-mono text-sm font-semibold tracking-tight text-(--text)">
            pdf-inspector
          </span>
        </div>

        <p className="mb-5 font-mono text-[11px] leading-relaxed text-(--text-faint)">
          restricted area — identify yourself
        </p>

        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
              username
            </span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoFocus
              required
              className="rounded-md border border-(--border) bg-(--input) px-3 py-2 font-mono text-[13px] text-(--text) focus:border-(--border-strong) focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="font-mono text-[10px] uppercase tracking-widest text-(--text-faint)">
              password
            </span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              className="rounded-md border border-(--border) bg-(--input) px-3 py-2 font-mono text-[13px] text-(--text) focus:border-(--border-strong) focus:outline-none"
            />
          </label>

          {error && (
            <p className="rounded-md border border-red-400/40 bg-red-400/10 px-3 py-2 font-mono text-[12px] text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="mt-1 rounded-md border border-emerald-400/40 bg-emerald-400/15 px-3 py-2 font-mono text-[13px] font-medium text-emerald-200 transition-colors hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "checking…" : "enter the lab"}
          </button>
        </form>
      </div>
    </div>
  );
}
