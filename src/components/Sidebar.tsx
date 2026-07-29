"use client";

import { useSyncExternalStore } from "react";

export type TabId = "deobfuscate" | "obfuscate";

const TABS: Array<{ id: TabId; label: string; blurb: string }> = [
  { id: "deobfuscate", label: "Deobfuscate", blurb: "Decompile a PDF, expose its watermarks, strip them." },
  { id: "obfuscate", label: "Obfuscate", blurb: "Embed a watermark our own remover cannot remove." },
];

export default function Sidebar({
  tab,
  onTab,
}: {
  tab: TabId;
  onTab: (t: TabId) => void;
}) {
  return (
    <aside className="flex w-full shrink-0 flex-col border-r border-(--border) bg-(--panel)">
      <div className="border-b border-(--border) px-4 py-4">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-(--border-strong) bg-(--input) font-mono text-[11px] text-emerald-300">
            &gt;_
          </span>
          <span className="font-mono text-sm font-semibold tracking-tight text-(--text)">
            pdf-inspector
          </span>
        </div>
        <p className="mt-1.5 font-mono text-[10px] leading-relaxed text-(--text-faint)">
          watermark reverse-engineering lab
        </p>
      </div>

      <nav className="flex flex-col gap-1 p-2">
        {TABS.map((t) => {
          const active = t.id === tab;
          return (
            <button
              key={t.id}
              onClick={() => onTab(t.id)}
              className={`rounded-md border px-3 py-2.5 text-left transition-colors ${
                active
                  ? "border-(--border-strong) bg-(--panel-strong) text-(--text)"
                  : "border-transparent text-(--text-dim) hover:bg-(--panel-hover) hover:text-(--text)"
              }`}
            >
              <span className="flex items-center gap-2 text-[13px] font-medium">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${active ? "bg-emerald-400" : "bg-(--text-faint)"}`}
                />
                {t.label}
              </span>
              <span className="mt-1 block text-[11px] leading-snug text-(--text-faint)">{t.blurb}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-(--border) px-4 py-3">
        <ThemeToggle />
        <button
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST" });
            window.location.href = "/login";
          }}
          className="mt-2 w-full rounded-md border border-(--border) px-2.5 py-1.5 font-mono text-[10px] text-(--text-faint) transition-colors hover:border-(--border-strong) hover:text-(--text)"
        >
          ⏻ log out
        </button>
      </div>
    </aside>
  );
}

/**
 * Light/dark switch. The theme lives in the data-theme attribute on <html>,
 * set pre-paint by the inline script in layout.tsx; useSyncExternalStore
 * subscribes to attribute changes, so the label always reflects the real
 * value without a hydration mismatch (server snapshot is "dark").
 */
function ThemeToggle() {
  const theme = useSyncExternalStore<"dark" | "light">(
    subscribeTheme,
    () => (document.documentElement.dataset.theme === "light" ? "light" : "dark"),
    () => "dark",
  );

  return (
    <button
      onClick={() => {
        const next = theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        localStorage.setItem("theme", next);
      }}
      className="mt-3 w-full rounded-md border border-(--border) px-2.5 py-1.5 font-mono text-[10px] text-(--text-faint) transition-colors hover:border-(--border-strong) hover:text-(--text)"
    >
      {theme === "dark" ? "☾ dark" : "☀ light"}
    </button>
  );
}

function subscribeTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => observer.disconnect();
}
