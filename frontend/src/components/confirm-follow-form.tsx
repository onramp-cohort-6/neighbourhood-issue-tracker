"use client";

import { EmailLinkPage } from "@/components/email-link-page";
import { useConfirmFollow } from "@/hooks/use-follow";

/** Opens from the email that asks whether the address really wants updates about an issue. */
export function ConfirmFollowForm({ token }: { token: string }) {
  return <EmailLinkPage texts="confirmFollow" token={token} action={useConfirmFollow()}/>;
}
