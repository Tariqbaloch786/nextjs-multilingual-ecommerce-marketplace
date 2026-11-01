import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import type { ProductCsvReference } from "@/lib/admin/product-csv";

/**
 * "Codes to use" panel of the import page (server or client; no state): the ids and keys
 * the CSV columns accept, with their names in the admin locale. Each list is a collapsed
 * <details> with its own scroll area. Sellers are listed for admins only.
 */
export function CsvReferenceLists({ reference, isAdmin }: { reference: ProductCsvReference; isAdmin: boolean }) {
  const t = useTranslations("admin.productCsv.reference");

  const code = (value: string | number) => <code className="font-mono text-xs break-all text-foreground">{value}</code>;
  const section = (title: string, count: number, body: ReactNode) => (
    <details className="border-t border-border pt-3 first-of-type:border-t-0 first-of-type:pt-0">
      <summary className="cursor-pointer text-sm font-semibold text-brand-800 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
        {title} <span className="font-normal text-muted-foreground tabular-nums">({count})</span>
      </summary>
      <div className="mt-2 max-h-72 overflow-y-auto pe-1">{count === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : body}</div>
    </details>
  );
  const pairs = (rows: readonly { key: string; name: string }[]) => (
    <table className="w-full text-sm">
      <thead className="sr-only">
        <tr>
          <th scope="col">{t("code")}</th>
          <th scope="col">{t("name")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="align-top">
            <td className="w-1/3 py-0.5 pe-3">{code(row.key)}</td>
            <td className="py-0.5 wrap-break-word text-muted-foreground">{row.name}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <section aria-labelledby="csv-reference-title" className="min-w-0 rounded-md border border-border bg-surface p-4">
      <h2 id="csv-reference-title" className="text-base font-semibold">
        {t("title")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("description")}</p>
      <div className="mt-3 space-y-3">
        {section(
          t("categories"),
          reference.categories.length,
          <table className="w-full text-sm">
            <thead className="sr-only">
              <tr>
                <th scope="col">{t("id")}</th>
                <th scope="col">{t("name")}</th>
              </tr>
            </thead>
            <tbody>
              {reference.categories.map((category) => (
                <tr key={category.id} className="align-top">
                  <td className="w-14 py-0.5 pe-3 tabular-nums">{code(category.id)}</td>
                  <td className="py-0.5 wrap-break-word text-muted-foreground">
                    {category.path}
                    {!category.isActive && (
                      <StatusBadge tone="neutral" className="ms-1.5 align-middle">
                        {t("inactive")}
                      </StatusBadge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>,
        )}
        {section(t("brands"), reference.brands.length, pairs(reference.brands.map((brand) => ({ key: brand.slug, name: brand.name }))))}
        {isAdmin && section(t("sellers"), reference.sellers.length, pairs(reference.sellers.map((seller) => ({ key: String(seller.id), name: seller.name }))))}
        {section(
          t("specs"),
          reference.specAttributes.length,
          <dl className="space-y-2 text-sm">
            {reference.specAttributes.map((attribute) => (
              <div key={attribute.key} className="min-w-0">
                <dt className="flex flex-wrap items-baseline gap-x-2">
                  {code(attribute.key)}
                  <span className="text-muted-foreground">{attribute.name}</span>
                </dt>
                <dd className="mt-0.5 ps-3">{pairs(attribute.values)}</dd>
              </div>
            ))}
          </dl>,
        )}
        {section(t("colors"), reference.colors.length, pairs(reference.colors))}
        {section(t("sizes"), reference.options.size.length, pairs(reference.options.size))}
        {section(t("storage"), reference.options.storage.length, pairs(reference.options.storage))}
      </div>
    </section>
  );
}
