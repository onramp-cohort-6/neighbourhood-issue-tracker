import type { MailMessage } from '@nit/mail';
import {
  PUBLIC_STATUSES,
  pickLocalized,
  type CoreLocale,
  type LocalizedText,
  type NotifiedStatus,
} from '@nit/shared';

/**
 * The emails sent to the followers of an issue, in the follower's language: text the
 * backend sends itself. An email names the issue by its reference code and title and
 * nothing else of it: never a staff note. The HTML copy reads right to left for Arabic.
 */
export type FollowedIssue = { issueId: string; refCode: string; title: LocalizedText };

/** PUBLIC_ISSUE_URL (with `{issueId}`) and UNSUBSCRIBE_URL (with `{token}`). */
export type FollowerLinks = Record<'issueUrl' | 'unsubscribeUrl', string>;
export type FollowerAddress = { email: string; locale: CoreLocale; token: string };

const EN = {
  hello: 'Hello,',
  subject: (refCode: string) => `News about report ${refCode}`,
  intro: 'There is news about a report you follow.',
  report: (refCode: string, title: string) => `Report ${refCode}: ${title}`,
  status: {
    acknowledged: 'The municipality has seen it and will deal with it.',
    in_progress: 'Work on it has started.',
    resolved: 'The municipality says the problem is fixed.',
    rejected: 'The municipality closed it: it is not something it can act on.',
    duplicate: 'It was merged with another report of the same problem, which stays open.',
    cant_fix: 'The municipality closed it: it cannot fix this problem.',
  } satisfies Record<NotifiedStatus, string>,
  open: 'See the report:',
  mergedOpen: 'From now on you get the news of that report:',
  askSubject: (refCode: string) => `Is report ${refCode} still there?`,
  ask: 'A report you follow has been open for a while. Is the problem still there?',
  answer: 'Open the report and answer yes or no:',
  why: 'You get this email because this address follows the report. To stop these emails, open:',
  confirmSubject: (refCode: string) => `Confirm: emails about report ${refCode}`,
  confirmIntro: 'Somebody asked for news about a report to be sent to this address.',
  confirmOpen: 'If it was you, confirm by opening:',
  confirmIgnore:
    'If it was not you, do nothing: this address gets no other email and is deleted within a week.',
};

const WORDING: Record<CoreLocale, typeof EN> = {
  en: EN,
  ar: {
    hello: 'مرحباً،',
    subject: (refCode) => `جديد البلاغ ${refCode}`,
    intro: 'هناك جديد بخصوص بلاغ تتابعه.',
    report: (refCode, title) => `البلاغ ${refCode}: ${title}`,
    status: {
      acknowledged: 'اطّلعت البلدية على البلاغ وستعالجه.',
      in_progress: 'بدأ العمل على معالجته.',
      resolved: 'أفادت البلدية بأنّ المشكلة قد حُلّت.',
      rejected: 'أغلقت البلدية البلاغ: لا يمكنها اتخاذ إجراء بشأنه.',
      duplicate: 'دُمج البلاغ مع بلاغ آخر عن المشكلة نفسها، وهو ما زال مفتوحاً.',
      cant_fix: 'أغلقت البلدية البلاغ: لا يمكنها حلّ هذه المشكلة.',
    },
    open: 'لمشاهدة البلاغ:',
    mergedOpen: 'ستصلك من الآن مستجدات ذلك البلاغ:',
    askSubject: (refCode) => `هل ما زالت مشكلة البلاغ ${refCode} قائمة؟`,
    ask: 'بلاغ تتابعه ما زال مفتوحاً منذ مدة. هل ما زالت المشكلة قائمة؟',
    answer: 'افتح البلاغ وأجب بنعم أو لا:',
    why: 'تصلك هذه الرسالة لأن هذا العنوان يتابع البلاغ. لإيقاف هذه الرسائل، افتح:',
    confirmSubject: (refCode) => `تأكيد متابعة البلاغ ${refCode}`,
    confirmIntro: 'طلب أحدهم إرسال مستجدات أحد البلاغات إلى هذا العنوان.',
    confirmOpen: 'إذا كنت أنت من طلب ذلك، أكّد بفتح الرابط:',
    confirmIgnore:
      'إذا لم تكن أنت، فلا تفعل شيئاً: لن تصل هذا العنوان أي رسالة أخرى وسيُحذف خلال أسبوع.',
  },
  fr: {
    hello: 'Bonjour,',
    subject: (refCode) => `Du nouveau pour le signalement ${refCode}`,
    intro: 'Il y a du nouveau pour un signalement que vous suivez.',
    report: (refCode, title) => `Signalement ${refCode} : ${title}`,
    status: {
      acknowledged: "La municipalité en a pris connaissance et va s'en occuper.",
      in_progress: 'Les travaux ont commencé.',
      resolved: 'La municipalité indique que le problème est résolu.',
      rejected: "La municipalité l'a clôturé : elle ne peut pas y donner suite.",
      duplicate: 'Il a été fusionné avec un autre signalement du même problème, qui reste ouvert.',
      cant_fix: "La municipalité l'a clôturé : elle ne peut pas résoudre ce problème.",
    },
    open: 'Voir le signalement :',
    mergedOpen: 'Vous recevrez désormais les nouvelles de ce signalement :',
    askSubject: (refCode) => `Le signalement ${refCode} est-il toujours d'actualité ?`,
    ask: 'Un signalement que vous suivez est ouvert depuis un moment. Le problème est-il toujours là ?',
    answer: 'Ouvrez le signalement et répondez par oui ou non :',
    why: 'Vous recevez ce message parce que cette adresse suit le signalement. Pour ne plus le recevoir, ouvrez :',
    confirmSubject: (refCode) => `Confirmez le suivi du signalement ${refCode}`,
    confirmIntro:
      "Quelqu'un a demandé que les nouvelles d'un signalement soient envoyées à cette adresse.",
    confirmOpen: "Si c'était vous, confirmez en ouvrant :",
    confirmIgnore:
      "Si ce n'était pas vous, ne faites rien : cette adresse ne recevra aucun autre message et sera supprimée d'ici une semaine.",
  },
};

/** The title in the reader's language (else another one), on one line: it adds no lines. */
const titleFor = (issue: FollowedIssue, locale: CoreLocale) =>
  (pickLocalized(issue.title, locale)?.value ?? '').replace(/\s+/g, ' ').trim();

/** The layout every email to a follower shares: greeting, issue, link, unsubscribe link. */
function compose(
  to: FollowerAddress,
  issue: FollowedIssue,
  links: FollowerLinks,
  parts: { subject: string; intro: string; about: string; open: string | null; pageOf?: string },
): MailMessage {
  const words = WORDING[to.locale];
  const title = titleFor(issue, to.locale);
  const page = links.issueUrl.replace('{issueId}', parts.pageOf ?? issue.issueId);
  const blocks = [
    words.hello,
    parts.intro,
    [words.report(issue.refCode, title), parts.about].filter(Boolean).join('\n'),
    ...(parts.open ? [`${parts.open}\n${page}`] : []),
    '———',
    `${words.why}\n${links.unsubscribeUrl.replace('{token}', encodeURIComponent(to.token))}`,
  ];
  return { to: to.email, subject: parts.subject, text: blocks.join('\n\n') };
}

/**
 * "The status of the report you follow changed." `mergedInto`: the issue a merged one was
 * merged into, which the follower follows from now on.
 */
export function statusEmail(
  to: FollowerAddress,
  issue: FollowedIssue,
  status: NotifiedStatus,
  links: FollowerLinks,
  mergedInto?: string,
): MailMessage {
  const words = WORDING[to.locale];
  // Only a public issue has a page to link to: a rejected one has none, and a merged one
  // has the page of the issue that is kept.
  const hasPage = (PUBLIC_STATUSES as readonly string[]).includes(status);
  const kept = status === 'duplicate' ? mergedInto : undefined;
  return compose(to, issue, links, {
    subject: words.subject(issue.refCode),
    intro: words.intro,
    about: words.status[status],
    open: kept ? words.mergedOpen : hasPage ? words.open : null,
    ...(kept ? { pageOf: kept } : {}),
  });
}

/** "The report you follow is old: is the problem still there?" */
export function stillThereEmail(
  to: FollowerAddress,
  issue: FollowedIssue,
  links: FollowerLinks,
): MailMessage {
  const words = WORDING[to.locale];
  const subject = words.askSubject(issue.refCode);
  return compose(to, issue, links, { subject, intro: words.ask, about: '', open: words.answer });
}

/**
 * "Somebody asked for news about this report at your address: was it you?" The only email
 * an address gets before it confirms, so it has no unsubscribe link: doing nothing ends it.
 */
export function confirmEmail(
  to: FollowerAddress,
  issue: FollowedIssue,
  confirmUrl: string,
): MailMessage {
  const words = WORDING[to.locale];
  const blocks = [
    words.hello,
    words.confirmIntro,
    words.report(issue.refCode, titleFor(issue, to.locale)),
    `${words.confirmOpen}\n${confirmUrl.replace('{token}', encodeURIComponent(to.token))}`,
    '———',
    words.confirmIgnore,
  ];
  return { to: to.email, subject: words.confirmSubject(issue.refCode), text: blocks.join('\n\n') };
}
