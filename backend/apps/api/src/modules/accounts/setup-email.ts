import type { AccountTokenPurpose, SetupLink } from '@nit/shared';
import type { MailMessage } from '../../infra/mail/mailer.js';

/**
 * The email carrying a setup link. Staff have no language preference stored yet, so
 * every email is written in Arabic, English and French, one after the other. This is
 * text the backend sends itself, the one place it writes words instead of codes.
 */

const SUBJECTS: Record<AccountTokenPurpose, string> = {
  invite:
    'دعوة إلى لوحة البلدية | Your municipality dashboard invitation | Invitation au tableau de bord',
  reset: 'إعادة تعيين كلمة المرور | Reset your password | Réinitialiser votre mot de passe',
};

const BODIES: Record<AccountTokenPurpose, (name: string, url: string, until: string) => string[]> =
  {
    invite: (name, url, until) => [
      `مرحباً ${name}،\nتمت دعوتك إلى لوحة البلدية. اختر كلمة مرورك من هذا الرابط:\n${url}\nينتهي الرابط في ${until}.`,
      `Hello ${name},\nYou have been invited to the municipality dashboard. Choose your password here:\n${url}\nThe link expires on ${until}.`,
      `Bonjour ${name},\nVous êtes invité(e) au tableau de bord de la municipalité. Choisissez votre mot de passe ici :\n${url}\nLe lien expire le ${until}.`,
    ],
    reset: (name, url, until) => [
      `مرحباً ${name}،\nلاختيار كلمة مرور جديدة، افتح هذا الرابط:\n${url}\nينتهي الرابط في ${until}. إن لم تطلب ذلك، تجاهل هذه الرسالة.`,
      `Hello ${name},\nTo choose a new password, open this link:\n${url}\nThe link expires on ${until}. If you did not ask for this, ignore this email.`,
      `Bonjour ${name},\nPour choisir un nouveau mot de passe, ouvrez ce lien :\n${url}\nLe lien expire le ${until}. Si vous n'avez rien demandé, ignorez ce message.`,
    ],
  };

/** `template` is STAFF_SETUP_URL, with `{token}` where the setup token goes. */
export function setupLinkUrl(template: string, setupToken: string): string {
  return template.replace('{token}', encodeURIComponent(setupToken));
}

export function setupEmail(
  to: { email: string; displayName: string },
  link: SetupLink,
  urlTemplate: string,
): MailMessage {
  const url = setupLinkUrl(urlTemplate, link.setupToken);
  const until = `${link.expiresAt.replace('T', ' ').slice(0, 16)} UTC`;
  return {
    to: to.email,
    subject: SUBJECTS[link.purpose],
    text: BODIES[link.purpose](to.displayName, url, until).join('\n\n———\n\n'),
  };
}
