"use client";

import Link from "next/link";
import { TownIllustration } from "@/components/map/illustrations";
import { Brand } from "@/components/theme/brand-mark";
import { useI18n } from "@/i18n/provider";

export function LoginStory({ logoUrl }: { logoUrl?: string | null }) {
  const { t, href } = useI18n();
  return (
    <section className="login-story">
      <Link href={href("/login")}><Brand logoUrl={logoUrl}/></Link>
      <div className="login-story-copy">
        <span className="eyebrow">{t("login.eyebrow")}</span>
        <h1 className="pre-line">{t("login.title")}</h1>
        <p>{t("login.text")}</p>
      </div>
      <TownIllustration/>
    </section>
  );
}
