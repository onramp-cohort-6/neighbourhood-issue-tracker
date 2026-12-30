"use client";

import { Icon } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";
import { useTheme } from "./theme-provider";

export function ThemeToggle() {
  const t = useT();
  const { mode, setMode } = useTheme();
  const dark = mode === "dark";
  return (
    <button type="button" className="icon-button theme-toggle" aria-pressed={dark} aria-label={t(dark ? "theme.useLight" : "theme.useDark")} title={t(dark ? "theme.useLight" : "theme.useDark")} onClick={() => setMode(dark ? "light" : "dark")}>
      <Icon name={dark ? "sun" : "moon"} size={19}/>
    </button>
  );
}
