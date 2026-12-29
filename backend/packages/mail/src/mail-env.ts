import { z } from 'zod';

const unsetWhenEmpty = (value: unknown) => (value === '' ? undefined : value);

/** `Name <address>` or a bare address. */
const MAIL_FROM_PATTERN =
  /^(?:"?([^"<>\r\n]*?)"?\s*<([^<>\s@]+@[^<>\s@]+)>|([^<>\s@]+@[^<>\s@]+))$/;

export interface MailFrom {
  name?: string;
  address: string;
}

/** Null when the value is not a sender address. */
export function parseMailFrom(value: string): MailFrom | null {
  const match = MAIL_FROM_PATTERN.exec(value.trim());
  if (!match) return null;
  const name = match[1]?.trim();
  return { ...(name ? { name } : {}), address: (match[2] ?? match[3]) as string };
}

/**
 * The email settings, to spread into an app's environment schema (the API's and the
 * worker's are the same). Follow the schema with `.superRefine(checkMailEnv)`.
 *
 * Without SMTP_HOST no email leaves the server: each one is written to the log.
 */
export const mailEnvShape = {
  /** The SMTP server of any provider. Unset or empty: emails are only written to the log. */
  SMTP_HOST: z.preprocess(unsetWhenEmpty, z.string().min(1).optional()),
  SMTP_PORT: z.preprocess(unsetWhenEmpty, z.coerce.number().int().min(1).max(65535).default(587)),
  /** Both or neither. With a user, the connection must be encrypted before signing in. */
  SMTP_USER: z.preprocess(unsetWhenEmpty, z.string().min(1).optional()),
  SMTP_PASSWORD: z.preprocess(unsetWhenEmpty, z.string().min(1).optional()),
  /** `true`: TLS from the first byte (port 465). `false`: plain, upgraded with STARTTLS. */
  SMTP_SECURE: z
    .preprocess(unsetWhenEmpty, z.enum(['true', 'false']).optional())
    .transform((value) => value === 'true'),
  /** Who emails come from: `Name <address>` or an address. Needed with SMTP_HOST. */
  MAIL_FROM: z.preprocess(
    unsetWhenEmpty,
    z
      .string()
      .refine((value) => parseMailFrom(value) !== null, 'must be "Name <address>" or an address')
      .optional(),
  ),
};

const mailEnvSchema = z.object(mailEnvShape);
export type MailEnv = z.infer<typeof mailEnvSchema>;

/** The rules that span several settings. */
export function checkMailEnv(env: MailEnv, ctx: z.RefinementCtx): void {
  if (env.SMTP_HOST && !env.MAIL_FROM) {
    ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'SMTP_HOST needs MAIL_FROM' });
  }
  if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
    ctx.addIssue({
      code: 'custom',
      path: [env.SMTP_USER ? 'SMTP_PASSWORD' : 'SMTP_USER'],
      message: 'SMTP_USER and SMTP_PASSWORD go together',
    });
  }
}
