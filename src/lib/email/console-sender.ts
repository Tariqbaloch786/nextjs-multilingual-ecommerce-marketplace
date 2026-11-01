import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { EmailMessage, EmailSender } from "./index";
import { slugifyForFile } from "./html";

/** Directory the console sender writes rendered emails to. */
export const CONSOLE_MAIL_DIR = path.join(os.tmpdir(), "ecommerec-mail");

/**
 * Local-development sender: logs the recipient and subject and writes the HTML
 * body to `<os tmp>/ecommerec-mail/<timestamp>-<slug>.html` so it can be opened
 * in a browser. Never used when SMTP is configured.
 */
export class ConsoleEmailSender implements EmailSender {
  readonly name = "console" as const;

  async send(message: EmailMessage): Promise<void> {
    await mkdir(CONSOLE_MAIL_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(CONSOLE_MAIL_DIR, `${stamp}-${slugifyForFile(message.subject)}.html`);
    await writeFile(file, message.html, "utf8");
    console.info(`[email] to=${message.to} subject=${JSON.stringify(message.subject)}\n[email] html: ${file}`);
  }
}
