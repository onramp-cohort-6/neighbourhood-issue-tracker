import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/noto-sans-arabic/index.css";
import "../globals.css";
import { Providers } from "@/components/providers";
import { ThemeProvider, themeScript } from "@/components/theme/theme-provider";
import { directions, hasLocale, locales } from "@/i18n/config";
import { getDictionary } from "@/i18n/dictionaries";
import { I18nProvider } from "@/i18n/provider";

export function generateStaticParams() {
  return locales.map(lang => ({ lang }));
}

export async function generateMetadata({ params }: LayoutProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const { meta } = getDictionary(lang);
  return { title: meta.title, description: meta.description };
}

export default async function RootLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return (
    // The script sets the theme on <html> before React takes over, hence the suppression.
    <html lang={lang} dir={directions[lang]} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }}/></head>
      <body>
        <I18nProvider locale={lang} dictionary={getDictionary(lang)}>
          <ThemeProvider><Providers>{children}</Providers></ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
