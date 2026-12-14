import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { LogMailer } from './log-mailer.js';
import { Mailer } from './mailer.js';

@Global()
@Module({
  providers: [
    {
      provide: Mailer,
      inject: [ENV],
      // Only the log stand-in exists so far; a real provider is added here.
      useFactory: (env: Env): Mailer => new LogMailer(env.NODE_ENV !== 'production'),
    },
  ],
  exports: [Mailer],
})
export class MailModule {}
