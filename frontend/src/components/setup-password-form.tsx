"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { LoginStory } from "@/components/login-story";
import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { PasswordInput } from "@/components/ui/password-input";
import { useI18n } from "@/i18n/provider";
import { publicApi } from "@/lib/api/client";
import { errorText, unwrap } from "@/lib/api/errors";
import { destination, writeSession } from "@/lib/session";

const MIN_LENGTH = 10;

/** Opens from an invitation or a password reset. Choosing a password also signs the person in. */
export function SetupPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const { t, href } = useI18n();
  const [password, setPassword] = useState("");
  const [repeated, setRepeated] = useState("");
  const [differs, setDiffers] = useState(false);
  const save = useMutation({
    mutationFn: () => unwrap(publicApi.POST("/v1/auth/setup-password", { body: { token, password } })),
    onSuccess: ({ accessToken, refreshToken, staff }) => {
      writeSession({ kind: "staff", accessToken, refreshToken, staff });
      router.replace(href(destination(staff.role)));
    },
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setDiffers(password !== repeated);
    if (password === repeated) save.mutate();
  }

  return (
    <main className="login-page">
      <LoginStory/>
      <section className="login-panel">
        <LanguageSwitcher/>
        <span className="stat-icon green"><Icon name="lock" size={26}/></span>
        <h2>{t("setup.heading")}</h2>
        <p className="muted">{t("setup.text", { count: MIN_LENGTH })}</p>
        {token ? (
          <form className="form-stack" onSubmit={submit}>
            <label>{t("setup.password")}<PasswordInput value={password} onChange={setPassword} autoComplete="new-password" minLength={MIN_LENGTH}/></label>
            <label>{t("setup.repeat")}<PasswordInput value={repeated} onChange={setRepeated} autoComplete="new-password"/></label>
            {(differs || save.error) && <p className="form-error" role="alert">{differs ? t("setup.differs") : errorText(save.error, t)}</p>}
            <button className="button primary" type="submit" disabled={save.isPending}>{t("setup.save")}</button>
          </form>
        ) : <p className="form-error" role="alert">{t("error.INVALID_SETUP_TOKEN")}</p>}
        <Link className="text-button" href={href("/login")}>{t("setup.toLogin")}</Link>
      </section>
    </main>
  );
}
