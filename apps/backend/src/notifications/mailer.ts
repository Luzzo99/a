import type { Logger } from '@jarvis/shared';
import nodemailer from 'nodemailer';
import type { Config } from '../core/config';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  /** False when nothing can be delivered: features that depend on email are switched off. */
  readonly available: boolean;
  send(mail: Mail): Promise<void>;
}

export function createMailer(config: Pick<Config, 'mail' | 'env'>, logger: Logger): Mailer {
  if (config.mail) {
    const transport = nodemailer.createTransport(config.mail.smtpUrl);
    const { from } = config.mail;
    return {
      available: true,
      async send(mail) {
        await transport.sendMail({ from, ...mail });
      },
    };
  }
  if (config.env === 'development') {
    return {
      available: true,
      async send(mail) {
        logger.warn({ subject: mail.subject, text: mail.text }, 'SMTP not set: email not sent');
      },
    };
  }
  return {
    available: false,
    async send() {
      throw new Error('SMTP is not configured');
    },
  };
}
