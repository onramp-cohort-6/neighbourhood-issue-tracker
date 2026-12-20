import { NextResponse, type NextRequest } from "next/server";
import { defaultLocale, hasLocale, localeCookie, matchLocale, type Locale } from "@/i18n/config";

/** Redirects `/anything` to `/<locale>/anything`, using the saved choice, then the browser language. */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, first] = pathname.split("/");
  if (hasLocale(first)) return;

  const saved = request.cookies.get(localeCookie)?.value;
  const locale: Locale = saved && hasLocale(saved) ? saved : matchLocale(request.headers.get("accept-language")) ?? defaultLocale;
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "/login" : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Skip Next.js internals and files with an extension (icons, images, fonts).
  matcher: ["/((?!_next|api|.*\\..*).*)"],
};
