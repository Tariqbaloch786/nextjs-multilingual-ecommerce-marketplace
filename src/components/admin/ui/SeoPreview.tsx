import { useFormatter, useTranslations } from "next-intl";

/**
 * Search-result snippet preview for SEO fields, with length counters
 * (no hooks beyond next-intl: server or client). Bind it to live form values
 * (useWatch) in a client form.
 *
 * ```tsx
 * <SeoPreview title={metaTitle || name} description={metaDescription || shortDescription}
 *   url={`${siteUrl}/${locale}/p/${slug}`} lang={locale} />
 * <TextField … description={<SeoCounter value={metaTitle} max={SEO_TITLE_MAX} />} />
 * ```
 */
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;

export type SeoLengthStatus = "empty" | "short" | "ok" | "long";

/** empty / short (< 40 % of max) / ok / long (over max). */
export function seoLengthStatus(length: number, max: number): SeoLengthStatus {
  if (length === 0) return "empty";
  if (length > max) return "long";
  if (length < max * 0.4) return "short";
  return "ok";
}

const STATUS_COLOR: Record<SeoLengthStatus, string> = {
  empty: "text-muted-foreground",
  short: "text-amber-700",
  ok: "text-green-700",
  long: "text-danger",
};

/** "42 / 60" with a colour and a screen-reader hint (too long / short). */
export function SeoCounter({ value, max, id }: { value: string | null | undefined; max: number; id?: string }) {
  const t = useTranslations("admin.seo");
  const format = useFormatter();
  const length = (value ?? "").trim().length;
  const status = seoLengthStatus(length, max);
  return (
    <span id={id} className={`text-xs tabular-nums ${STATUS_COLOR[status]}`}>
      {t("counter", { count: format.number(length), max: format.number(max) })}
      {status === "long" && <span className="ms-1">{t("tooLong")}</span>}
      {status === "short" && <span className="ms-1">{t("tooShort")}</span>}
    </span>
  );
}

export interface SeoPreviewProps {
  title: string | null | undefined;
  description: string | null | undefined;
  /** Absolute URL of the page. */
  url: string;
  titleMax?: number;
  descriptionMax?: number;
  /** Language of the previewed texts (translation tabs). */
  lang?: string;
  className?: string;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text;
}

function displayUrl(url: string): string[] {
  try {
    const parsed = new URL(url);
    return [parsed.host, ...parsed.pathname.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment))];
  } catch {
    return [url];
  }
}

export function SeoPreview({ title, description, url, titleMax = SEO_TITLE_MAX, descriptionMax = SEO_DESCRIPTION_MAX, lang, className }: SeoPreviewProps) {
  const t = useTranslations("admin.seo");
  const cleanTitle = (title ?? "").trim();
  const cleanDescription = (description ?? "").trim();
  const [host, ...segments] = displayUrl(url);

  return (
    <section aria-label={t("previewLabel")} className={`min-w-0 rounded-md border border-border bg-surface p-4 ${className ?? ""}`}>
      <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">{t("previewLabel")}</p>
      <div className="min-w-0 space-y-1" lang={lang}>
        <p className="flex min-w-0 items-center gap-1 truncate text-xs text-neutral-600" dir="ltr">
          <span className="font-medium text-foreground">{host}</span>
          {segments.map((segment, index) => (
            <span key={index} className="truncate">
              <span aria-hidden="true"> › </span>
              {segment}
            </span>
          ))}
        </p>
        <p className={`text-lg leading-snug wrap-break-word ${cleanTitle ? "text-blue-800" : "text-muted-foreground italic"}`}>
          {cleanTitle ? truncate(cleanTitle, titleMax + 5) : t("noTitle")}
        </p>
        <p className={`line-clamp-2 text-sm wrap-break-word ${cleanDescription ? "text-neutral-700" : "text-muted-foreground italic"}`}>
          {cleanDescription ? truncate(cleanDescription, descriptionMax + 10) : t("noDescription")}
        </p>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-1 border-t border-border pt-3 text-xs sm:grid-cols-2">
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <dt className="text-muted-foreground">{t("titleLength")}</dt>
          <dd>
            <SeoCounter value={cleanTitle} max={titleMax} />
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <dt className="text-muted-foreground">{t("descriptionLength")}</dt>
          <dd>
            <SeoCounter value={cleanDescription} max={descriptionMax} />
          </dd>
        </div>
      </dl>
    </section>
  );
}
