import type { Metadata } from "next";
import { SetupPasswordForm } from "@/components/setup-password-form";

// The link holds a secret, so it must not travel to other sites as the referring page.
export const metadata: Metadata = { referrer: "no-referrer", robots: { index: false } };

export default async function SetupPassword({ searchParams }: PageProps<"/[lang]/setup-password">) {
  const { token } = await searchParams;
  return <SetupPasswordForm token={typeof token === "string" ? token : ""}/>;
}
