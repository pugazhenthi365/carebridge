import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import type { Logger } from 'pino';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Abstraction so routes never depend on a specific email provider. */
export interface Mailer {
  send(message: EmailMessage): Promise<void>;
}

/** Development: prints emails to the log so links can be copied. */
export class ConsoleMailer implements Mailer {
  constructor(private readonly logger: Logger) {}
  async send(message: EmailMessage): Promise<void> {
    this.logger.info({ to: message.to, subject: message.subject }, `[email]\n${message.text}`);
  }
}

/** Tests: keeps emails in memory so tests can read the token links. */
export class MemoryMailer implements Mailer {
  readonly sent: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
  clear(): void {
    this.sent.length = 0;
  }
  lastTo(email: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to === email);
  }
}

/** Production: any SMTP provider (Brevo, Resend SMTP, Mailgun, Gmail app password...). */
export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(
    opts: { host: string; port: number; user: string; pass: string },
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport({
      host: opts.host,
      port: opts.port,
      secure: opts.port === 465,
      auth: opts.user ? { user: opts.user, pass: opts.pass } : undefined,
    });
  }
  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...message });
  }
}

/**
 * Development/test only: each email becomes a JSON file in a folder, so
 * end-to-end tests can open verification and invitation links. Never used in
 * production (server refuses MAIL_OUTBOX_DIR when NODE_ENV=production).
 */
export class FileMailer implements Mailer {
  private n = 0;
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }
  async send(message: EmailMessage): Promise<void> {
    mkdirSync(this.dir, { recursive: true }); // the folder may have been cleaned by a test run
    const name = `${Date.now()}-${process.pid}-${++this.n}.json`;
    writeFileSync(join(this.dir, name), JSON.stringify(message, null, 2));
  }
}
