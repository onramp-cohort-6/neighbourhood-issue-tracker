import type { MailMessage } from '@nit/mail';
import {
  pickLocalized,
  type DigestFigures,
  type DigestHighlight,
  type LocalizedText,
} from '@nit/shared';

/**
 * The words of the weekly digest: the summary used when the AI wrote none, and the email
 * to the managers. Their language is not stored, so the email is written in Arabic,
 * English and French, one after the other, like the setup email.
 */
type Words = (figures: DigestFigures) => string[];

const SUMMARY: Record<'ar' | 'en' | 'fr', Words> = {
  en: ({ totals, urgentOpen, oldestOpen, hotspots: [busiest] }) => [
    // Counts after a colon read right for 0, 1 and many.
    `New issues reported: ${totals.reported}. Resolved: ${totals.resolved}.`,
    busiest ? `Most new reports came from ${busiest.area}: ${busiest.reported}.` : '',
    `Still open: ${totals.open}, of which urgent: ${urgentOpen}.`,
    oldestOpen
      ? `The oldest, ${oldestOpen.refCode}, has been open for ${oldestOpen.daysOpen} days.`
      : '',
  ],
  ar: ({ totals, urgentOpen, oldestOpen, hotspots: [busiest] }) => [
    `عدد البلاغات الجديدة: ${totals.reported}، وعدد البلاغات التي حُلّت: ${totals.resolved}.`,
    busiest ? `أكثر البلاغات الجديدة من ${busiest.area}: ${busiest.reported}.` : '',
    `عدد البلاغات المفتوحة: ${totals.open}، منها ${urgentOpen} عاجلة.`,
    oldestOpen ? `أقدمها ${oldestOpen.refCode}، وهو مفتوح منذ ${oldestOpen.daysOpen} يوماً.` : '',
  ],
  fr: ({ totals, urgentOpen, oldestOpen, hotspots: [busiest] }) => [
    `Nouveaux signalements : ${totals.reported}. Signalements résolus : ${totals.resolved}.`,
    busiest ? `Le plus de nouveaux signalements à ${busiest.area} : ${busiest.reported}.` : '',
    `Encore ouverts : ${totals.open}, dont ${urgentOpen} urgents.`,
    oldestOpen
      ? `Le plus ancien, ${oldestOpen.refCode}, est ouvert depuis ${oldestOpen.daysOpen} jours.`
      : '',
  ],
};

/** The summary the backend writes itself, from the figures alone. */
export function templateSummary(
  figures: DigestFigures,
): Required<Pick<LocalizedText, 'ar' | 'en' | 'fr'>> {
  const say = (locale: 'ar' | 'en' | 'fr') => SUMMARY[locale](figures).filter(Boolean).join(' ');
  return { ar: say('ar'), en: say('en'), fr: say('fr') };
}

const TITLES = {
  ar: (from: string, to: string) => `ملخّص الأسبوع من ${from} إلى ${to}`,
  en: (from: string, to: string) => `The week from ${from} to ${to}`,
  fr: (from: string, to: string) => `La semaine du ${from} au ${to}`,
};

/** What the email is written from: the stored digest of the week. */
type DigestToSend = {
  figures: DigestFigures;
  headline: LocalizedText | null;
  summary: LocalizedText;
  highlights: readonly DigestHighlight[];
};

export function digestEmail(to: string, digest: DigestToSend): MailMessage {
  const { from, to: until } = digest.figures.period;
  const blocks = (['ar', 'en', 'fr'] as const).map((locale) => {
    const say = (text: LocalizedText | null) => (text && pickLocalized(text, locale)?.value) || '';
    return [
      TITLES[locale](from, until),
      say(digest.headline),
      say(digest.summary),
      ...digest.highlights.map(({ text, refCodes }) =>
        refCodes.length > 0 ? `- ${say(text)} (${refCodes.join(', ')})` : `- ${say(text)}`,
      ),
    ]
      .filter(Boolean)
      .join('\n');
  });
  return {
    to,
    subject: `الملخّص الأسبوعي | Weekly summary | Résumé de la semaine (${from})`,
    text: blocks.join('\n\n———\n\n'),
  };
}
