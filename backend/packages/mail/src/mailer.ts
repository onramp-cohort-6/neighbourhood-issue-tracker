/** One email, already written: the sender knows nothing about what it is for. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends email. Callers depend only on this; `createMailer` picks the implementation from
 * the environment, in the API and in the worker alike.
 */
export abstract class Mailer {
  abstract send(message: MailMessage): Promise<void>;
}
