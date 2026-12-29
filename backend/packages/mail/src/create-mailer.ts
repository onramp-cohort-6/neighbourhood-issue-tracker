import { Logger } from '@nestjs/common';
import { LogMailer } from './log-mailer.js';
import { parseMailFrom, type MailEnv } from './mail-env.js';
import type { Mailer } from './mailer.js';
import { SmtpMailer, smtpTransport } from './smtp-mailer.js';

/**
 * The mailer for this environment: SMTP when `SMTP_HOST` is set, otherwise the log.
 * `env` is an environment already checked with `mailEnvShape` and `checkMailEnv`.
 */
export function createMailer(env: MailEnv & { NODE_ENV: string }): Mailer {
  const from = env.MAIL_FROM ? parseMailFrom(env.MAIL_FROM) : null;
  if (env.SMTP_HOST && from) {
    return new SmtpMailer(
      smtpTransport({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER,
        password: env.SMTP_PASSWORD,
      }),
      from,
    );
  }
  const production = env.NODE_ENV === 'production';
  if (production) new Logger('Mail').warn('SMTP_HOST is not set: no email is sent');
  return new LogMailer(!production);
}
