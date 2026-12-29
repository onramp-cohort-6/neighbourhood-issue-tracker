"use client";

import Link from "next/link";
import { LoginStory } from "@/components/login-story";
import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useUnsubscribe } from "@/hooks/use-follow";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";


/** Opens from the link at the bottom of an email. Nothing happens until the button is pressed. */
export function UnsubscribeForm({ token }: { token: string }) {
  const { t, href } = useI18n();
  const stop = useUnsubscribe();

  return (
    <main className="login-page">
      <LoginStory/>
      <section className="login-panel">
        <LanguageSwitcher/>
        <span className="stat-icon green"><Icon name="shield" size={26}/></span>
        <h2>{t("unsubscribe.heading")}</h2>
        {!token ? <p className="form-error" role="alert">{t("unsubscribe.badLink")}</p>
          : stop.isSuccess ? <p role="status">{t("unsubscribe.done")}</p> : (
            <>
              <p className="muted">{t("unsubscribe.text")}</p>
              {stop.error && <p className="form-error" role="alert">{errorText(stop.error, t)}</p>}
              <button className="button primary" disabled={stop.isPending} onClick={() => stop.mutate(token)}>{t("unsubscribe.action")}</button>
            </>
          )}
        <Link className="text-button" href={href("/login")}>{t("unsubscribe.toApp")}</Link>
      </section>
    </main>
  );
}
