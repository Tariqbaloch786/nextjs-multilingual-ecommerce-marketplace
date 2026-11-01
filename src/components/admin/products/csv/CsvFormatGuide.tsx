import { useTranslations } from "next-intl";
import { LOCALE_CODES } from "@/config/site";
import { PRODUCT_BASE_COLUMNS, PRODUCT_TRANSLATION_FIELDS, VARIANT_COLUMNS, translationColumn, type ProductBaseColumn, type VariantColumn } from "./csv-shared";

const RULES = ["empty", "replace", "variants", "stock", "prices", "axes", "translations", "excel", "atomic"] as const;

/** "name_en … meta_description_fr": first and last translation column (headers, not UI text). */
const translationColumnsExample = `${translationColumn(PRODUCT_TRANSLATION_FIELDS[0].column, LOCALE_CODES[0])} … ${translationColumn(
  PRODUCT_TRANSLATION_FIELDS[PRODUCT_TRANSLATION_FIELDS.length - 1].column,
  LOCALE_CODES[LOCALE_CODES.length - 1],
)}`;

/**
 * Column reference of products.csv / variants.csv and the import rules (server or client;
 * no state). Column names are the language-neutral CSV headers; their descriptions are
 * translated. `seller_id` is listed for admins only (sellers' files ignore it).
 */
export function CsvFormatGuide({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations("admin.productCsv.guide");
  const productColumns = PRODUCT_BASE_COLUMNS.filter((column) => isAdmin || column !== "seller_id");

  const columnList = (columns: readonly (ProductBaseColumn | VariantColumn)[]) => (
    <dl className="mt-2 space-y-2 text-sm">
      {columns.map((column) => (
        <div key={column} className="min-w-0">
          <dt>
            <code className="rounded-xs bg-surface-muted px-1 py-0.5 font-mono text-xs text-foreground">{column}</code>
          </dt>
          <dd className="mt-0.5 text-muted-foreground wrap-break-word">{t(`columns.${column}`)}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <section aria-labelledby="csv-guide-title" className="min-w-0 rounded-md border border-border bg-surface p-4">
      <h2 id="csv-guide-title" className="text-base font-semibold">
        {t("title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("intro")}</p>
      <ul className="mt-3 list-disc space-y-1.5 ps-5 text-sm">
        {RULES.map((rule) => (
          <li key={rule} className="wrap-break-word">
            {t(`rules.${rule}`)}
          </li>
        ))}
      </ul>

      <details className="group mt-4 border-t border-border pt-3">
        <summary className="cursor-pointer text-sm font-semibold text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {t("productsColumns")}
        </summary>
        {columnList(productColumns)}
        <div className="mt-2 min-w-0 text-sm">
          <p>
            <code className="rounded-xs bg-surface-muted px-1 py-0.5 font-mono text-xs text-foreground">{translationColumnsExample}</code>
          </p>
          <p className="mt-0.5 text-muted-foreground wrap-break-word">{t("columns.translations", { locales: LOCALE_CODES.join(", ") })}</p>
        </div>
      </details>

      <details className="mt-3 border-t border-border pt-3">
        <summary className="cursor-pointer text-sm font-semibold text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {t("variantsColumns")}
        </summary>
        {columnList(VARIANT_COLUMNS)}
      </details>
    </section>
  );
}
