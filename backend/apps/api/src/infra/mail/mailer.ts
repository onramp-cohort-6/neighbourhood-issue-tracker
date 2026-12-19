/** One email, already written: the sender knows nothing about what it is for. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends email. Callers depend only on this, so switching provider (once the team picks
 * one) means adding one implementation and choosing it in `MailModule`.
 */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
