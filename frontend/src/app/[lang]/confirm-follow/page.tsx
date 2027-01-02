import type { Metadata } from "next";
import { ConfirmFollowForm } from "@/components/confirm-follow-form";

// The link holds a secret, so it must not travel to other sites as the referring page.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

/** The backend's FOLLOW_CONFIRM_URL points here: /confirm-follow?token={token}. */
export default async function ConfirmFollow({ searchParams }: PageProps<"/[lang]/confirm-follow">) {
  const { token } = await searchParams;
  return <ConfirmFollowForm token={typeof token === "string" ? token : ""}/>;
}
