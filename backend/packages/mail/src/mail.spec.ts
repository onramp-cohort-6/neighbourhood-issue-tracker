import { createTransport } from 'nodemailer';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMailer } from './create-mailer.js';
import { LogMailer } from './log-mailer.js';
import { checkMailEnv, mailEnvShape, parseMailFrom } from './mail-env.js';
import { SmtpMailer, smtpOptions, textToHtml } from './smtp-mailer.js';

const schema = z.object(mailEnvShape).superRefine(checkMailEnv);
const parse = (source: Record<string, string>) => schema.safeParse(source);
const problems = (source: Record<string, string>) =>
  parse(source).error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('mail settings', () => {
  it('needs nothing: empty values mean "not set"', () => {
    expect(parse({}).data).toEqual({ SMTP_PORT: 587, SMTP_SECURE: false });
    expect(
      parse({ SMTP_HOST: '', SMTP_PORT: '', SMTP_USER: '', SMTP_SECURE: '', MAIL_FROM: '' }).data,
    ).toEqual({ SMTP_PORT: 587, SMTP_SECURE: false });
  });

  it('reads a full SMTP configuration', () => {
    expect(
      parse({
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '465',
        SMTP_USER: 'user',
        SMTP_PASSWORD: 'secret',
        SMTP_SECURE: 'true',
        MAIL_FROM: 'Town Hall <no-reply@example.org>',
      }).data,
    ).toMatchObject({ SMTP_HOST: 'smtp.example.org', SMTP_PORT: 465, SMTP_SECURE: true });
  });

  it('refuses a server without a sender, half a sign-in, and a sender that is no address', () => {
    expect(problems({ SMTP_HOST: 'smtp.example.org' })).toEqual(['MAIL_FROM']);
    expect(problems({ SMTP_USER: 'user' })).toEqual(['SMTP_PASSWORD']);
    expect(problems({ SMTP_PASSWORD: 'secret' })).toEqual(['SMTP_USER']);
    expect(problems({ MAIL_FROM: 'Town Hall' })).toEqual(['MAIL_FROM']);
    expect(problems({ SMTP_PORT: '0' })).toEqual(['SMTP_PORT']);
    expect(problems({ SMTP_SECURE: 'yes' })).toEqual(['SMTP_SECURE']);
  });

  it('reads the sender with or without a name', () => {
    expect(parseMailFrom('Town Hall <no-reply@example.org>')).toEqual({
      name: 'Town Hall',
      address: 'no-reply@example.org',
    });
    expect(parseMailFrom('"Town Hall" <no-reply@example.org>')?.name).toBe('Town Hall');
    expect(parseMailFrom(' no-reply@example.org ')).toEqual({ address: 'no-reply@example.org' });
    expect(parseMailFrom('<no-reply@example.org>')).toEqual({ address: 'no-reply@example.org' });
    expect(parseMailFrom('a@b.org, c@d.org')).toBeNull();
    expect(parseMailFrom('a@b.org\nBcc: c@d.org')).toBeNull();
  });
});

describe('createMailer', () => {
  const env = (source: Record<string, string>, NODE_ENV = 'development') => ({
    ...schema.parse(source),
    NODE_ENV,
  });

  it('sends through SMTP when SMTP_HOST is set, and writes to the log otherwise', () => {
    expect(
      createMailer(env({ SMTP_HOST: 'localhost', SMTP_PORT: '1025', MAIL_FROM: 'a@b.test' })),
    ).toBeInstanceOf(SmtpMailer);
    expect(createMailer(env({}))).toBeInstanceOf(LogMailer);
    expect(createMailer(env({ MAIL_FROM: 'a@b.test' }, 'production'))).toBeInstanceOf(LogMailer);
  });

  it('asks for an encrypted connection before a password is sent', () => {
    const settings = { host: 'smtp.example.org', port: 587, secure: false };
    expect(smtpOptions(settings)).toMatchObject({ requireTLS: false, secure: false });
    expect(smtpOptions(settings)).not.toHaveProperty('auth');
    expect(smtpOptions({ ...settings, user: 'user', password: 'secret' })).toMatchObject({
      requireTLS: true,
      auth: { user: 'user', pass: 'secret' },
    });
    expect(
      smtpOptions({ ...settings, port: 465, secure: true, user: 'user', password: 'secret' }),
    ).toMatchObject({ requireTLS: false, secure: true });
  });
});

describe('SmtpMailer', () => {
  const message = {
    to: 'layla@example.org',
    subject: 'دعوة | Invitation',
    text: 'مرحباً ليلى\nhttps://dash.example.org/setup?token=a&b=<c>\n\n———\n\nHello Layla',
  };

  it('builds the email: sender, recipient, subject, the text and an HTML copy of it', async () => {
    // nodemailer's JSON transport builds the message and sends nothing.
    const transport = createTransport({ jsonTransport: true });
    const sent: Record<string, any>[] = [];
    const mailer = new SmtpMailer(
      {
        sendMail: async (mail) => {
          const info = await transport.sendMail(mail);
          sent.push(JSON.parse(info.message as unknown as string));
          return info;
        },
      },
      { name: 'Town Hall', address: 'no-reply@example.org' },
    );

    await mailer.send(message);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      from: { name: 'Town Hall', address: 'no-reply@example.org' },
      to: [{ address: 'layla@example.org' }],
      subject: message.subject,
      text: message.text,
    });
    expect(sent[0]?.html).toContain('<p dir="auto">مرحباً ليلى<br>');
    expect(sent[0]?.html).toContain(
      '<a href="https://dash.example.org/setup?token=a&amp;b=&lt;c&gt;">',
    );
    expect(sent[0]?.html).toContain('<hr>');
  });

  it('escapes what the text holds, so a name cannot add markup', () => {
    const html = textToHtml('Hello <script>alert("x")</script> & co');
    expect(html).toContain('Hello &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co');
    expect(html).not.toContain('<script>');
  });

  it('fails with the error code only: never the address or the server reply', async () => {
    const mailer = new SmtpMailer(
      {
        sendMail: () =>
          Promise.reject(
            Object.assign(new Error('550 mailbox layla@example.org unavailable'), {
              code: 'EENVELOPE',
              responseCode: 550,
            }),
          ),
      },
      { address: 'no-reply@example.org' },
    );
    const error = await mailer.send(message).catch((caught: unknown) => caught as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('Email not sent: EENVELOPE 550');
    expect((error as Error).cause).toBeUndefined();
  });
});
