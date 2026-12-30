"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { LoginStory } from "@/components/login-story";
import { Icon } from "@/components/ui/icon";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { PasswordInput } from "@/components/ui/password-input";
import { useBranding } from "@/hooks/use-branding";
import { useMunicipalities } from "@/hooks/use-municipalities";
import { useSession } from "@/hooks/use-session";
import { useI18n } from "@/i18n/provider";
import { publicApi } from "@/lib/api/client";
import { errorText, unwrap } from "@/lib/api/errors";
import { destination, roleOf, writeSession, type Session } from "@/lib/session";

export function LoginForm() {
  const router = useRouter();
  const { t, href, pick } = useI18n();
  const session = useSession();
  const { items, error: listError, refetch } = useMunicipalities();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [chosen, setChosen] = useState("");
  const [storageOff, setStorageOff] = useState(false);
  const municipalityId = chosen || items[0]?.id || "";
  const branding = useBranding();

  // Runs after signing in here, and for someone who already was.
  useEffect(() => { if (session) router.replace(href(destination(roleOf(session)))); }, [session, router, href]);

  function enter(next: Session) {
    try { writeSession(next); } catch { setStorageOff(true); }
  }

  const signIn = useMutation({
    mutationFn: () => unwrap(publicApi.POST("/v1/auth/sign-in", { body: { email: email.trim(), password } })),
    onSuccess: ({ accessToken, refreshToken, staff }) => enter({ kind: "staff", accessToken, refreshToken, staff }),
  });
  const failure = storageOff ? t("login.storageError") : signIn.error ? errorText(signIn.error, t) : "";

  return (
    <main className="login-page">
      <LoginStory logoUrl={branding.logoUrl}/>
      <section className="login-panel">
        <div className="login-tools"><LanguageSwitcher/><ThemeToggle/></div>
        <h2>{t("login.heading")}</h2>
        <p className="muted">{t("login.staffIntro")}</p>

        <form className="form-stack" onSubmit={event => { event.preventDefault(); setStorageOff(false); signIn.mutate(); }}>
          <label>{t("login.email")}
            <input type="email" dir="ltr" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="name@municipality.gov.lb"/>
          </label>
          <label>{t("login.password")}<PasswordInput value={password} onChange={setPassword} autoComplete="current-password"/></label>
          {failure && <p className="form-error" role="alert">{failure}</p>}
          <button className="button primary" type="submit" disabled={signIn.isPending}>{t(signIn.isPending ? "login.signingIn" : "login.submit")}{!signIn.isPending && <Icon name="arrow" size={18}/>}</button>
        </form>

        <div className="login-divider">{t("login.or")}</div>

        <div className="login-resident">
          <h3>{t("login.residentTitle")}</h3>
          <p className="muted small">{t("login.residentText")}</p>
          <div className="form-stack">
            <label>{t("login.municipality")}
              <select value={municipalityId} disabled={items.length === 0} onChange={event => setChosen(event.target.value)}>{items.map(item => <option key={item.id} value={item.id}>{pick(item.name)}</option>)}</select>
            </label>
            {listError && <p className="form-error" role="alert">{errorText(listError, t)} <button type="button" className="text-button" onClick={() => void refetch()}>{t("common.retry")}</button></p>}
            <button className="button secondary" type="button" disabled={!municipalityId} onClick={() => enter({ kind: "resident", municipalityId })}>{t("login.continueResident")}</button>
          </div>
        </div>
      </section>
    </main>
  );
}
