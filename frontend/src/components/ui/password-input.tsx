"use client";

import { useState } from "react";
import { useT } from "@/i18n/provider";

type Props = { value: string; onChange: (value: string) => void; autoComplete: "current-password" | "new-password"; minLength?: number };

export function PasswordInput({ value, onChange, autoComplete, minLength }: Props) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  return (
    <span className="password-field">
      <input type={visible ? "text" : "password"} dir="ltr" autoComplete={autoComplete} required minLength={minLength} maxLength={200} value={value} onChange={event => onChange(event.target.value)}/>
      <button type="button" onClick={() => setVisible(!visible)}>{t(visible ? "login.hidePassword" : "login.showPassword")}</button>
    </span>
  );
}
