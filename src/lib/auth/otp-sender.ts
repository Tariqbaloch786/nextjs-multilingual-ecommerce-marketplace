/**
 * Delivery of one-time sign-in codes (server only).
 *
 *   getOtpSender("email") → EmailOtpSender when SMTP is configured, else ConsoleOtpSender
 *   getOtpSender("phone") → SmsOtpSender when SMS_PROVIDER is set (stub), else ConsoleOtpSender
 *
 * ConsoleOtpSender is the localhost delivery channel: it writes the code to
 * the server log in every environment (wanted: `npm start` on localhost has
 * no SMTP or SMS gateway either). In production it additionally warns, once
 * per channel, that codes for that channel are NOT delivered and sit in the
 * log in plain text, i.e. anyone who can read the log can sign in as the
 * user. Configure SMTP_HOST (email) before going live; SMS_PROVIDER is a stub
 * until a gateway is implemented, so phone codes always use this sender.
 *
 * `purpose` (optional, default "sign_in") picks the wording: "contact_change"
 * codes (adding an email to an existing account) use email.otpChange.*.
 */
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { OTP_TTL_SEC } from "@/lib/auth/otp";
import { getEmailSender, getEmailTranslator } from "@/lib/email";
import { EMAIL_COLORS, escapeHtml, renderEmailLayout } from "@/lib/email/html";
import { isProduction, smsEnabled, smtpEnabled } from "@/lib/env";
import { getStoreName } from "@/lib/store-name";

export type OtpDeliveryChannel = "email" | "phone";

/**
 * Why the code was sent; decides the wording of the message.
 *   sign_in        → "your sign-in code" (email.otp.*), the default;
 *   contact_change → "confirm adding this address to an account" (email.otpChange.*),
 *                    used by requestContactChange (src/actions/contact-change.ts).
 */
export type OtpPurpose = "sign_in" | "contact_change";

export interface OtpSendInput {
  /** Normalised email or phone (src/lib/identifier.ts). */
  identifier: string;
  channel: OtpDeliveryChannel;
  code: string;
  /** Language of the message (the sign-in page's locale). */
  locale: LocaleCode;
  /** Defaults to "sign_in". */
  purpose?: OtpPurpose;
}

export interface OtpSender {
  readonly name: "console" | "email" | "sms";
  /** Delivers the code; rejects when delivery failed. */
  send(input: OtpSendInput): Promise<void>;
}

const OTP_TTL_MIN = Math.round(OTP_TTL_SEC / 60);

const warnedConsoleInProduction = new Set<OtpDeliveryChannel>();

const MISSING_PROVIDER: Record<OtpDeliveryChannel, string> = {
  email: "no email provider is configured (set SMTP_HOST and the other SMTP_* variables)",
  phone: "no SMS gateway is configured (SMS_PROVIDER is only a stub, so phone codes cannot be sent by SMS yet)",
};

/** The one-time production warning for a channel without a real provider. */
export function consoleOtpProductionWarning(channel: OtpDeliveryChannel): string {
  const what = channel === "email" ? "email addresses" : "phone numbers";
  return (
    `[otp] SECURITY WARNING (production): ${MISSING_PROVIDER[channel]}. ` +
    `One-time sign-in codes for ${what} are NOT delivered to the user; they are written in plain text ` +
    "to this server log, so anyone who can read the log can sign in to those accounts. " +
    "Configure a real provider before going live. (Shown once per channel per process.)"
  );
}

/** Logs `[otp] <identifier>: <code> (valid 5 min)`. */
export class ConsoleOtpSender implements OtpSender {
  readonly name = "console" as const;

  async send({ identifier, code, channel }: OtpSendInput): Promise<void> {
    if (isProduction() && !warnedConsoleInProduction.has(channel)) {
      warnedConsoleInProduction.add(channel);
      console.warn(consoleOtpProductionWarning(channel));
    }
    console.info(`[otp] ${identifier}: ${code} (valid ${OTP_TTL_MIN} min)`);
  }
}

/**
 * Sends the code by email through the configured EmailSender (SMTP), in the
 * sign-in page's language (English fills keys that are not translated yet).
 * A contact-change code says that it links the address to an account and
 * must not be entered (or shared) by anyone who did not ask for that.
 */
export class EmailOtpSender implements OtpSender {
  readonly name = "email" as const;

  async send({ identifier, code, locale, purpose = "sign_in" }: OtpSendInput): Promise<void> {
    // The store name of the email language (admin Settings → Store name).
    const [{ t }, storeName] = await Promise.all([getEmailTranslator(locale), getStoreName(locale)]);
    const values = { code, minutes: OTP_TTL_MIN, storeName };
    const change = purpose === "contact_change";
    const texts = change
      ? {
          subject: t("email.otpChange.subject", values),
          preheader: t("email.otpChange.preheader", values),
          heading: t("email.otpChange.heading", values),
          intro: t("email.otpChange.intro", values),
          warning: t("email.otpChange.warning", values),
          text: t("email.otpChange.text", values),
          footer: t("email.otpChange.footer", values),
        }
      : {
          subject: t("email.otp.subject", values),
          preheader: t("email.otp.preheader", values),
          heading: t("email.otp.heading", values),
          intro: t("email.otp.intro", values),
          warning: t("email.otp.ignore", values),
          text: t("email.otp.text", values),
          footer: t("email.otp.footer", values),
        };
    const c = EMAIL_COLORS;
    const paragraph = (text: string, color: string = c.text) =>
      `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:${color};">${escapeHtml(text)}</p>`;
    const bodyHtml = [
      `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;">${escapeHtml(texts.heading)}</h1>`,
      paragraph(texts.intro),
      // The code is digits only: keep it LTR and centred in every locale.
      `<p dir="ltr" style="margin:4px 0 16px;padding:16px;background:${c.surfaceMuted};border:1px solid ${c.border};border-radius:8px;text-align:center;font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${c.brand};">${escapeHtml(code)}</p>`,
      paragraph(t("email.otp.expiry", values)),
      // For a contact change this is the main safety message, so it is not muted.
      paragraph(texts.warning, change ? c.text : c.muted),
      paragraph(t("email.otp.security", values), c.muted),
    ].join("\n");

    await getEmailSender().send({
      to: identifier,
      fromName: storeName,
      subject: texts.subject,
      text: [texts.text, texts.footer].join("\n\n"),
      html: renderEmailLayout({
        lang: locale,
        dir: getLocaleConfig(locale).dir,
        title: texts.heading,
        preheader: texts.preheader,
        bodyHtml,
        footer: texts.footer,
        storeName,
      }),
    });
  }
}

/** Placeholder until an SMS gateway is chosen; enabled only when SMS_PROVIDER is set. */
export class SmsOtpSender implements OtpSender {
  readonly name = "sms" as const;

  async send(): Promise<void> {
    throw new Error("SMS provider not implemented");
  }
}

/** Picks the sender for a channel from the environment (src/lib/env.ts). */
export function getOtpSender(channel: OtpDeliveryChannel): OtpSender {
  if (channel === "email" && smtpEnabled()) return new EmailOtpSender();
  if (channel === "phone" && smsEnabled()) return new SmsOtpSender();
  return new ConsoleOtpSender();
}
