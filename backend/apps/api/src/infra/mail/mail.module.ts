import { Global, Module } from '@nestjs/common';
import { Mailer, createMailer } from '@nit/mail';
import { ENV, type Env } from '../../config/env.js';

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [ENV],
      // SMTP when SMTP_HOST is set, otherwise the log (packages/mail).
      useFactory: (env: Env): Mailer => createMailer(env),
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
