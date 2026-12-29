"use client";

import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { useI18n } from "@/i18n/provider";

export function LoginStory() {
  const { t, href } = useI18n();
  return (
    <section className="login-story">
      <Link href={href("/login")} className="brand">{t("brand.name")}.</Link>
      <span className="eyebrow">{t("login.eyebrow")}</span>
      <h1 className="pre-line">{t("login.title")}</h1>
      <p>{t("login.text")}</p>
      <div className="login-promise"><Icon name="building" size={32}/><span>{t("login.promise")}</span></div>
    </section>
  );
}
