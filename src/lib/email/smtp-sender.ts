import type { SMTPTransportOptions, Transporter } from "nodemailer";
import { STORE_NAME } from "@/config/site";
import type { EmailMessage, EmailSender } from "./index";

const truthy = (value: string | undefined): boolean => value === "1" || value?.toLowerCase() === "true";

/**
 * SMTP transport options from the environment:
 *   SMTP_HOST (required), SMTP_PORT (default 465 when secure, else 587),
 *   SMTP_SECURE ("true"/"1"; default: port 465), SMTP_USER + SMTP_PASS (optional auth),
 *   SMTP_FROM (default `"<STORE_NAME>" <no-reply@SMTP_HOST>`). The display name of a message
 *   is its `fromName` (the store name in the email's language) when given, else the name in
 *   SMTP_FROM, else STORE_NAME; the address always comes from SMTP_FROM / the default.
 */
export function smtpOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): { transport: SMTPTransportOptions; from: string } {
  const host = env.SMTP_HOST;
  if (!host) throw new Error("SMTP_HOST is not set");
  const explicitSecure = env.SMTP_SECURE !== undefined && env.SMTP_SECURE !== "" ? truthy(env.SMTP_SECURE) : undefined;
  const port = env.SMTP_PORT ? Number(env.SMTP_PORT) : explicitSecure ? 465 : 587;
  if (!Number.isInteger(port) || port <= 0) throw new Error(`Invalid SMTP_PORT: ${env.SMTP_PORT}`);
  const secure = explicitSecure ?? port === 465;
  const transport: SMTPTransportOptions = {
    host,
    port,
    secure,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS ?? "" } } : {}),
  };
  const from = env.SMTP_FROM || `"${STORE_NAME}" <no-reply@${host}>`;
  return { transport, from };
}

/**
 * The From header of one message: `fromName` replaces the display name of `from` (an object
 * address, so nodemailer quotes and encodes the name; the store name may contain any character).
 */
export function senderOf(from: string, fromName: string | undefined): string | { name: string; address: string } {
  const name = fromName?.trim();
  if (!name) return from;
  const match = /<([^<>]+)>\s*$/.exec(from);
  return { name, address: (match ? match[1] : from).trim() };
}

/** Sends through nodemailer; the transporter is created lazily and reused (connection settings from env). */
export class SmtpEmailSender implements EmailSender {
  readonly name = "smtp" as const;
  private transporter: Promise<{ transporter: Transporter; from: string }> | null = null;

  private connect(): Promise<{ transporter: Transporter; from: string }> {
    if (!this.transporter) {
      this.transporter = import("nodemailer").then(({ createTransport }) => {
        const { transport, from } = smtpOptionsFromEnv();
        return { transporter: createTransport(transport), from };
      });
      // Allow a retry after a failed import / bad configuration.
      this.transporter.catch(() => {
        this.transporter = null;
      });
    }
    return this.transporter;
  }

  async send(message: EmailMessage): Promise<void> {
    const { transporter, from } = await this.connect();
    await transporter.sendMail({ from: senderOf(from, message.fromName), to: message.to, subject: message.subject, html: message.html, text: message.text });
  }
}
