"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { brandVariables } from "@/lib/theme";

export type Mode = "light" | "dark";

/** Local storage: the choice belongs to the person's device, not to an account. */
export const MODE_KEY = "baladi-theme";
export const BRAND_KEY = "baladi-brand";

/**
 * Runs before the page is drawn, so a dark-mode reader never sees a white flash and a
 * municipality's colour is there from the first frame. Only `--name: #rrggbb` pairs are applied.
 */
export const themeScript = `(function(){try{var d=document.documentElement,m=localStorage.getItem(${JSON.stringify(MODE_KEY)});d.dataset.theme=m==="dark"||m==="light"?m:(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");var b=JSON.parse(localStorage.getItem(${JSON.stringify(BRAND_KEY)})||"{}");for(var k in b)if(/^--[a-z-]+$/.test(k)&&/^#[0-9a-f]{6}$/.test(b[k]))d.style.setProperty(k,b[k])}catch(e){}})()`;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  system.addEventListener("change", listener);
  return () => { listeners.delete(listener); system.removeEventListener("change", listener); };
};

function currentMode(): Mode {
  let stored: string | null = null;
  try { stored = localStorage.getItem(MODE_KEY); } catch { /* Storage is turned off: follow the device. */ }
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const ThemeContext = createContext<{ mode: Mode; setMode: (mode: Mode) => void } | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // The server cannot know the choice: it renders light, and the script above has already set the real one.
  const mode = useSyncExternalStore<Mode>(subscribe, currentMode, () => "light");
  useEffect(() => { document.documentElement.dataset.theme = mode; }, [mode]);

  const setMode = useCallback((next: Mode) => {
    try { localStorage.setItem(MODE_KEY, next); } catch { /* Lasts for this page only. */ }
    document.documentElement.dataset.theme = next;
    listeners.forEach(listener => listener());
  }, []);
  const value = useMemo(() => ({ mode, setMode }), [mode, setMode]);
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside <ThemeProvider>.");
  return context;
}

/** Colours the whole page from one brand colour, and remembers it for the next visit. */
export function useBrandColor(color: string | null | undefined, ready = true) {
  useEffect(() => {
    if (!ready) return;
    const variables = brandVariables(color);
    for (const [name, value] of Object.entries(variables)) document.documentElement.style.setProperty(name, value);
    try { localStorage.setItem(BRAND_KEY, JSON.stringify(variables)); } catch { /* Applied for this page only. */ }
  }, [color, ready]);
}
