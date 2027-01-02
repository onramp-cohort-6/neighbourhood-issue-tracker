"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { useFollow, useStillThere } from "@/hooks/use-follow";
import { useI18n } from "@/i18n/provider";
import { errorText } from "@/lib/api/errors";
import type { PublicIssueDetail } from "@/lib/api/types";

/** Asks for an email address to tell when the issue moves. The address is never shown to anyone. */
export function FollowBox({ issueId }: { issueId: string }) {
  const { t, locale } = useI18n();
  const follow = useFollow(issueId);
  const [email, setEmail] = useState("");

  if (follow.isSuccess) return <div className="notice" role="status"><Icon name="check"/><p>{t(follow.data.confirmationNeeded ? "follow.confirm" : "follow.done")}</p></div>;
  return (
    <form className="follow-box" onSubmit={event => { event.preventDefault(); follow.mutate({ email: email.trim(), locale }); }}>
      <h3>{t("follow.title")}</h3>
      <p className="muted">{t("follow.text")}</p>
      <div className="follow-row">
        <input type="email" required maxLength={254} dir="ltr" autoComplete="email" placeholder={t("follow.placeholder")} aria-label={t("follow.email")} value={email} onChange={event => setEmail(event.target.value)}/>
        <button className="button secondary" type="submit" disabled={follow.isPending}>{t("follow.action")}</button>
      </div>
      {follow.error && <p className="form-error" role="alert">{errorText(follow.error, t)}</p>}
    </form>
  );
}

/** Shown on an old open issue: neighbours say whether the problem is still there. */
export function StillThere({ issue }: { issue: PublicIssueDetail }) {
  const { t, formatNumber } = useI18n();
  const answer = useStillThere(issue.id);
  const { yes, no } = issue.stillThere;

  return (
    <div className="still-there">
      <h3><Icon name="help" size={18}/>{t("stillThere.title")}</h3>
      {answer.isSuccess ? <p role="status">{t("stillThere.thanks")}</p> : (
        <div className="follow-row">
          <button className="button secondary" disabled={answer.isPending} onClick={() => answer.mutate("yes")}>{t("stillThere.yes")}</button>
          <button className="button secondary" disabled={answer.isPending} onClick={() => answer.mutate("no")}>{t("stillThere.no")}</button>
        </div>
      )}
      {yes + no > 0 && <small className="muted">{t("stillThere.counts", { yes: formatNumber(yes), no: formatNumber(no) })}</small>}
      {answer.error && <p className="form-error" role="alert">{errorText(answer.error, t)}</p>}
    </div>
  );
}
