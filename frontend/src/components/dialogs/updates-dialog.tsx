"use client";

import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { useT } from "@/i18n/provider";

type Props = {
  email: string;
  subscribed: boolean;
  onEmailChange: (email: string) => void;
  onSubscribe: () => void;
  onRemove: () => void;
  onClose: () => void;
};

export function UpdatesDialog({ email, subscribed, onEmailChange, onSubscribe, onRemove, onClose }: Props) {
  const t = useT();
  return (
    <Dialog title={t("updates.title")} onClose={onClose}>
      <div className="dialog-body">
        <div className="newsletter-art"><Icon name="mail" size={36}/></div>
        <h3>{t("updates.heading")}</h3>
        <p className="muted">{t("updates.intro")}</p>
        <form className="form-stack" onSubmit={event => { event.preventDefault(); onSubscribe(); }}>
          <label>{t("updates.email")}<input type="email" required dir="ltr" placeholder="you@example.com" value={email} onChange={event => onEmailChange(event.target.value)}/></label>
          <label className="checkbox-row"><input type="checkbox" required defaultChecked={subscribed}/>{t("updates.consent")}</label>
          <button className="button primary" type="submit"><Icon name={subscribed ? "check" : "mail"} size={18}/>{t(subscribed ? "updates.saved" : "updates.save")}</button>
          {subscribed && <button className="text-button" type="button" onClick={onRemove}>{t("updates.remove")}</button>}
        </form>
        <div className="notice"><Icon name="help"/><p>{t("updates.notice")}</p></div>
      </div>
    </Dialog>
  );
}
