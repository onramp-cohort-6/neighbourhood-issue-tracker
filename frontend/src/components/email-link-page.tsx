"use client";

import Link from "next/link";
import { LoginStory } from "@/components/login-story";
import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";

type Props = {
  /** The dictionary section that holds the page's texts. */
  texts: "unsubscribe" | "confirmFollow";
  /** The secret of the link, empty when the link was cut short. */
  token: string;
  /** The call the button makes with the token. */
  action: { mutate: (token: string) => void; isPending: boolean; isSuccess: boolean; error: unknown };
};

/**
 * The page a link in an email opens. Nothing happens until the button is pressed: some mail
 * programs open every link of a message to check it, and that must not count as the reader.
 */
export function EmailLinkPage({ texts, token, action }: Props) {
  const { t, href } = useI18n();

  return (
    <main className="login-page">
      <LoginStory/>
      <section className="login-panel">
        <LanguageSwitcher/>
        <span className="stat-icon green"><Icon name="shield" size={26}/></span>
        <h2>{t(`${texts}.heading`)}</h2>
        {!token ? <p className="form-error" role="alert">{t(`${texts}.badLink`)}</p>
          : action.isSuccess ? <p role="status">{t(`${texts}.done`)}</p> : (
            <>
              <p className="muted">{t(`${texts}.text`)}</p>
              {Boolean(action.error) && <p className="form-error" role="alert">{errorText(action.error, t)}</p>}
              <button className="button primary" disabled={action.isPending} onClick={() => action.mutate(token)}>{t(`${texts}.action`)}</button>
            </>
          )}
        <Link className="text-button" href={href("/login")}>{t("common.toApp")}</Link>
      </section>
    </main>
  );
}
