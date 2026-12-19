import { Logger } from '@nestjs/common';
import { Mailer, type MailMessage } from './mailer.js';

/**
 * Stand-in until an email provider is chosen: writes each email to the log instead of
 * sending it. Outside production the body is logged too, so a developer can open a setup
 * link; in production only the recipient and subject are, because bodies carry secrets.
 */
export class LogMailer extends Mailer {
  private readonly logger = new Logger('Mail');

  constructor(private readonly includeBody: boolean) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    this.logger.log(`To ${message.to}: ${message.subject}`);
    if (this.includeBody) this.logger.log(message.text);
  }
}
