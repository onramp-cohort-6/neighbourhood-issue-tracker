"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { LanguageSwitcher } from "@/components/ui/language-switcher";
import { useI18n } from "@/i18n/provider";
import { accounts, demoPassword, signIn } from "@/lib/auth";
import { municipalities, type Municipality } from "@/lib/issues";
import { destination, readSession, writeSession, type DemoSession } from "@/lib/session";

type Failure = "invalid" | "storage" | null;

export function LoginForm() {
  const router = useRouter();
  const { t, href } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure>(null);
  const [municipality, setMunicipality] = useState<Municipality>("beirut");

  // Someone who is already signed in goes straight to their workspace.
  useEffect(() => {
    const existing = readSession();
    if (existing) router.replace(href(destination(existing.role)));
  }, [router, href]);

  function enter(session: DemoSession) {
    try {
      writeSession(session);
      router.replace(href(destination(session.role)));
    } catch {
      setFailure("storage");
      setPending(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setFailure(null);
    setPending(true);
    const session = await signIn(email, password);
    if (!session) { setFailure("invalid"); setPending(false); return; }
    enter(session);
  }

  return (
    <main className="login-page">
      <section className="login-story">
        <Link href={href("/login")} className="brand">{t("brand.name")}.</Link>
        <span className="eyebrow">{t("login.eyebrow")}</span>
        <h1 className="pre-line">{t("login.title")}</h1>
        <p>{t("login.text")}</p>
        <div className="login-promise"><Icon name="building" size={32}/><span>{t("login.promise")}</span></div>
      </section>

      <section className="login-panel">
        <LanguageSwitcher/>
        <span className="stat-icon green"><Icon name="shield" size={26}/></span>
        <h2>{t("login.heading")}</h2>
        <p className="muted">{t("login.staffIntro")}</p>

        <form className="form-stack" onSubmit={submit}>
          <label>{t("login.email")}
            <input type="email" dir="ltr" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="name@municipality.gov.lb"/>
          </label>
          <label>{t("login.password")}
            <span className="password-field">
              <input type={showPassword ? "text" : "password"} dir="ltr" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)}/>
              <button type="button" onClick={() => setShowPassword(!showPassword)}>{t(showPassword ? "login.hidePassword" : "login.showPassword")}</button>
            </span>
          </label>
          {failure && <p className="form-error" role="alert">{t(failure === "invalid" ? "login.invalid" : "login.storageError")}</p>}
          <button className="button primary" type="submit" disabled={pending}>{t(pending ? "login.signingIn" : "login.submit")}{!pending && <Icon name="logout" size={18}/>}</button>
        </form>

        <details className="demo-accounts">
          <summary>{t("login.demoTitle")}</summary>
          <p className="small muted">{t("login.demoHint", { password: demoPassword })}</p>
          {accounts.map(account => (
            <button key={account.email} type="button" className="demo-account" onClick={() => { setEmail(account.email); setPassword(demoPassword); setFailure(null); }}>
              <span dir="ltr">{account.email}</span>
              <small>{account.role === "master" ? t("login.demoMaster", { role: t(`role.${account.role}`) }) : t("login.demoAccount", { role: t(`role.${account.role}`), city: t(`municipality.${account.municipality}`) })}</small>
            </button>
          ))}
        </details>

        <div className="login-divider">{t("login.or")}</div>

        <div className="login-resident">
          <h3>{t("login.residentTitle")}</h3>
          <p className="muted small">{t("login.residentText")}</p>
          <div className="form-stack">
            <label>{t("login.municipality")}
              <select value={municipality} onChange={event => setMunicipality(event.target.value as Municipality)}>{municipalities.map(item => <option key={item} value={item}>{t(`municipality.${item}`)}</option>)}</select>
            </label>
            <button className="button secondary" type="button" onClick={() => enter({ role: "resident", municipality })}>{t("login.continueResident")}</button>
          </div>
        </div>

        <p className="small muted login-disclaimer">{t("login.disclaimer")}</p>
      </section>
    </main>
  );
}
