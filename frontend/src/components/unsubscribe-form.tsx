"use client";

import { EmailLinkPage } from "@/components/email-link-page";
import { useUnsubscribe } from "@/hooks/use-follow";

/** Opens from the link at the bottom of an email. */
export function UnsubscribeForm({ token }: { token: string }) {
  return <EmailLinkPage texts="unsubscribe" token={token} action={useUnsubscribe()}/>;
}
