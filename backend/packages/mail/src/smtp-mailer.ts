import { Logger } from '@nestjs/common';
import { createTransport, type SendMailOptions } from 'nodemailer';
import type { MailFrom } from './mail-env.js';
import { Mailer, type MailMessage } from './mailer.js';

/** The part of a nodemailer transport the mailer uses, so tests can pass their own. */
export interface MailTransport {
  sendMail(mail: SendMailOptions): Promise<unknown>;
}

export interface SmtpSettings {
  host: string;
  port: number;
  /** TLS from the first byte. Otherwise the connection is upgraded with STARTTLS. */
  secure: boolean;
  user?: string;
  password?: string;
}

/** How long each step may take before the send fails, in milliseconds. */
export const SMTP_TIMEOUTS = {
  /** Reaching the server, DNS lookup included. */
  connectionTimeout: 10_000,
  /** The server's greeting (and the TLS upgrade) once connected. */
  greetingTimeout: 10_000,
  /** Silence from the server at any point while sending. */
  socketTimeout: 20_000,
} as const;

/** What nodemailer is given for these settings. */
export function smtpOptions(settings: SmtpSettings) {
  const auth =
    settings.user && settings.password
      ? { user: settings.user, pass: settings.password }
      : undefined;
  return {
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    // A password never travels over a connection that was not encrypted first.
    requireTLS: !settings.secure && auth !== undefined,
    ...(auth ? { auth } : {}),
    ...SMTP_TIMEOUTS,
  };
}

export function smtpTransport(settings: SmtpSettings): MailTransport {
  return createTransport(smtpOptions(settings));
}

/**
 * Sends email through any SMTP server, so it works with whichever provider is used
 * (Amazon SES, Resend, Postmark, Mailgun, Brevo, Google Workspace, Mailpit locally):
 * only the SMTP_* settings and MAIL_FROM change. Each email goes out as plain text with
 * an HTML copy of the same words.
 *
 * A failed send is logged with the error code only and rethrown as an error that carries
 * neither the recipient nor the message: SMTP errors often quote the address, and the
 * body may hold a setup link.
 */
export class SmtpMailer extends Mailer {
  private readonly logger = new Logger('Mail');

  constructor(
    private readonly transport: MailTransport,
    private readonly from: MailFrom,
  ) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    const failure = await this.transport
      .sendMail({
        from: this.from.name
          ? { name: this.from.name, address: this.from.address }
          : this.from.address,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: textToHtml(message.text),
      })
      .then(
        () => null,
        (error: unknown) => failureReason(error),
      );
    if (failure === null) return;
    // The original error is deliberately not kept (not even as `cause`): it may quote the
    // recipient, and whoever catches this one may log it whole.
    this.logger.error(`Email not sent: ${failure}`);
    throw new Error(`Email not sent: ${failure}`);
  }
}

/**
 * What went wrong, from the error's code and the SMTP reply code only (for example
 * `EAUTH`, `ETIMEDOUT`, `EENVELOPE 550`). The error's message is left out on purpose.
 */
function failureReason(error: unknown): string {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };
  const parts = [
    typeof code === 'string' && /^[A-Z_]+$/.test(code) ? code : 'UNKNOWN',
    typeof responseCode === 'number' ? String(responseCode) : '',
  ];
  return parts.filter(Boolean).join(' ');
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] as string);
}

/**
 * The HTML copy of a plain-text email: one paragraph per block, links clickable, a line
 * of dashes as a rule. `dir="auto"` lets each paragraph read right to left when it is
 * Arabic.
 */
export function textToHtml(text: string): string {
  const blocks = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (/^[—-]{3,}$/.test(block)) return '<hr>';
      const lines = escapeHtml(block)
        .split('\n')
        .map((line) => line.replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`));
      return `<p dir="auto">${lines.join('<br>')}</p>`;
    });
  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head><meta charset="utf-8"></head>',
    '<body style="font-family: Arial, sans-serif; line-height: 1.5">',
    ...blocks,
    '</body>',
    '</html>',
  ].join('\n');
}
