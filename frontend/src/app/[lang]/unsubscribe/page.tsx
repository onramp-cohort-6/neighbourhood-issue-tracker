import type { Metadata } from "next";
import { UnsubscribeForm } from "@/components/unsubscribe-form";

// The link holds a secret, so it must not travel to other sites as the referring page.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default async function Unsubscribe({ searchParams }: PageProps<"/[lang]/unsubscribe">) {
  const { token } = await searchParams;
  return <UnsubscribeForm token={typeof token === "string" ? token : ""}/>;
}
