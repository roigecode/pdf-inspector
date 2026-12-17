"use client";

import { useRef, useSyncExternalStore } from "react";
import FieldGuide from "./FieldGuide";

export type TabId = "deobfuscate" | "obfuscate";

export default function Header({ tab, onTab }: { tab: TabId; onTab: (t: TabId) => void }) {
  const guide = useRef<HTMLDialogElement>(null);
  return (
    <header className="masthead">
      <h1>
        <svg width="36" viewBox="0 0 36 36" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 10 18 2l16 8-16 8zM2 18l16 8 16-8M2 26l16 8 16-8"/>
          <path d="M10 10l8-4 8 4-8 4z" fill="currentColor" stroke="none"/>
        </svg>
        PDF Inspector
      </h1>
      <nav>
        {(["deobfuscate", "obfuscate"] as const).map((t, i) =>
          <button key={t} aria-pressed={tab === t} onClick={() => onTab(t)}>
            <svg width="17" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden="true">
              {i === 0 ? <><circle cx="8.5" cy="8.5" r="6.2"/><path d="M13 13l5 5M5 8.5h7"/></>
                : <path d="M10 1 18 4v5q0 6-8 10Q2 15 2 9V4ZM6 9h8M10 5v8"/>}
            </svg>
            {i === 0 ? "Deobfuscate" : "Obfuscate"}
          </button>
        )}
      </nav>
      <div className="tools">
        <button aria-label="Field guide" onClick={() => guide.current?.showModal()}>
          <svg width="19" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.4">
            <path d="M1 3q5-1 9 2 4-3 9-2v13q-5-1-9 2-4-3-9-2ZM10 5v13"/>
          </svg>
          <span>Field guide</span>
        </button>
        <ThemeToggle/>
      </div>
      <dialog ref={guide} className="lab-dialog" aria-label="Field guide"
        onClick={e => { if (e.target === guide.current) guide.current.close(); }}>
        <div>
          <div className="dialog-head"><h2>Watermark field guide</h2>
            <button aria-label="Close field guide" onClick={() => guide.current?.close()}>×</button>
          </div>
          <FieldGuide/>
        </div>
      </dialog>
    </header>
  );
}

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
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
    >
      <svg width="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        {theme === "dark" ? <><circle cx="12" cy="12" r="4"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4 4l3 3m10 10 3 3M4 20l3-3M17 7l3-3"/></>
          : <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>}
      </svg>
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
