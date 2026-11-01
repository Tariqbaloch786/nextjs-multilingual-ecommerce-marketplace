/**
 * Tiny, dependency-free helpers for transactional email HTML.
 *
 * Email clients ignore <style> blocks unevenly, so everything is inline and
 * table-based. Direction-sensitive alignment uses `dir` on the root plus
 * `text-align: start | end`, so an RTL locale needs no template changes.
 */
import { STORE_NAME, type TextDirection } from "@/config/site";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes a value for use in HTML text or a double-quoted attribute. */
export function escapeHtml(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** Brand colours of the email template (mirrors the @theme tokens in globals.css). */
export const EMAIL_COLORS = {
  brand: "#6D28D9",
  brandForeground: "#FFFFFF",
  text: "#171717",
  muted: "#525252",
  border: "#E5E5E5",
  surface: "#FFFFFF",
  surfaceMuted: "#F5F5F5",
  success: "#15803D",
} as const;

export interface EmailLayoutOptions {
  /** BCP 47 code of the email language (for <html lang>). */
  lang: string;
  dir: TextDirection;
  /** Document title (already plain text; escaped here). */
  title: string;
  /** Hidden preview line shown by inbox lists (plain text; escaped here). */
  preheader: string;
  /** Inner HTML of the content card. Callers escape their own values. */
  bodyHtml: string;
  /** Footer line (plain text; escaped here). */
  footer: string;
  /**
   * Store name in the header band (plain text; escaped here): the email language's name from
   * getStoreName(locale) / loadStoreNames() (admin Settings). Default STORE_NAME.
   */
  storeName?: string;
}

/** Wraps already-escaped content in the shared branded email shell. */
export function renderEmailLayout({ lang, dir, title, preheader, bodyHtml, footer, storeName = STORE_NAME }: EmailLayoutOptions): string {
  const c = EMAIL_COLORS;
  return `<!doctype html>
<html lang="${escapeHtml(lang)}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${c.surfaceMuted};color:${c.text};font-family:Inter,'Segoe UI',Roboto,'Noto Sans','Noto Sans Bengali','Noto Sans SC',Arial,sans-serif;font-size:14px;line-height:1.5;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.surfaceMuted};">
<tr><td style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;margin:0 auto;">
<tr><td style="background:${c.brand};color:${c.brandForeground};padding:16px 24px;border-radius:12px 12px 0 0;font-size:18px;font-weight:700;text-align:start;">${escapeHtml(storeName)}</td></tr>
<tr><td style="background:${c.surface};padding:24px;border-radius:0 0 12px 12px;text-align:start;">
${bodyHtml}
</td></tr>
<tr><td style="padding:16px 8px;color:${c.muted};font-size:12px;text-align:center;">${escapeHtml(footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Converts a subject into a short ASCII file-name slug (falls back to "email"). */
export function slugifyForFile(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "email";
}
