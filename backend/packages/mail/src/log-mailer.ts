import { Logger } from '@nestjs/common';
import { Mailer, type MailMessage } from './mailer.js';

/**
 * Used when no SMTP server is set: writes each email to the log instead of sending it.
 * Outside production the body is logged too, so a developer can open a setup link; in
 * production only the subject is: bodies carry secrets, and an address is personal data.
 */
export class LogMailer extends Mailer {
  private readonly logger = new Logger('Mail');

  constructor(private readonly includeBody: boolean) {
    super();
  }

  async send(message: MailMessage): Promise<void> {
    this.logger.log(this.includeBody ? `To ${message.to}: ${message.subject}` : message.subject);
    if (this.includeBody) this.logger.log(message.text);
  }
}
