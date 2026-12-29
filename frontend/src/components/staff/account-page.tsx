"use client";

import { useState } from "react";
import { PasswordInput } from "@/components/ui/password-input";
import { useChangePassword } from "@/hooks/use-staff-admin";
import { useI18n } from "@/i18n/provider";
import type { StaffSession } from "@/lib/session";
import { Failure } from "./failure";

const MIN_LENGTH = 10;

type Props = { staff: StaffSession["staff"]; cityName: string; onToast: (message: string) => void };

/** For every staff member: who they are signed in as, and a new password. */
export function AccountPage({ staff, cityName, onToast }: Props) {
  const { t } = useI18n();
  const change = useChangePassword();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeated, setRepeated] = useState("");
  const [differs, setDiffers] = useState(false);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setDiffers(next !== repeated);
    if (next !== repeated) return;
    change.mutate({ currentPassword: current, newPassword: next }, {
      onSuccess: () => { setCurrent(""); setNext(""); setRepeated(""); onToast(t("account.changed")); },
    });
  }

  return (
    <section className="operations">
      <header className="operations-heading">
        <div><span className="eyebrow">{t("account.eyebrow")}</span><h1>{t("account.title")}</h1><p>{t("account.text")}</p></div>
      </header>
      <div className="account-grid">
        <dl className="panel account-facts">
          <div><dt>{t("team.name")}</dt><dd>{staff.displayName}</dd></div>
          <div><dt>{t("login.email")}</dt><dd dir="ltr">{staff.email}</dd></div>
          <div><dt>{t("team.role")}</dt><dd>{t(`role.${staff.role}`)}</dd></div>
          {cityName && <div><dt>{t("table.municipality")}</dt><dd>{cityName}</dd></div>}
        </dl>
        <form className="panel form-stack" onSubmit={submit}>
          <h2>{t("account.passwordTitle")}</h2>
          <p className="muted small">{t("account.passwordHint", { count: MIN_LENGTH })}</p>
          <label>{t("account.current")}<PasswordInput value={current} onChange={setCurrent} autoComplete="current-password"/></label>
          <label>{t("setup.password")}<PasswordInput value={next} onChange={setNext} autoComplete="new-password" minLength={MIN_LENGTH}/></label>
          <label>{t("setup.repeat")}<PasswordInput value={repeated} onChange={setRepeated} autoComplete="new-password"/></label>
          {differs && <p className="form-error" role="alert">{t("setup.differs")}</p>}
          <Failure error={change.error}/>
          <button className="button primary" type="submit" disabled={change.isPending}>{t("account.save")}</button>
        </form>
      </div>
    </section>
  );
}
