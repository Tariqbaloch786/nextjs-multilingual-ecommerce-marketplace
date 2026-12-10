"use server";

/**
 * Product CSV import actions (staff; sellers only reach their own products).
 *
 *   checkProductCsvImport(formData)   dry run → { report }                 (writes nothing)
 *   commitProductCsvImport(formData)  re-parses, re-validates and applies everything in ONE
 *                                     transaction → { committed: true, summary, report } or
 *                                     { committed: false, reason, report } (nothing written)
 *
 * FormData fields (each at most once): `products` (File, optional), `variants` (File,
 * optional, at least one of the two), `locale` (admin UI locale), and for the commit
 * `validOnly` ("1" = skip rows with errors, "0" = refuse when any row has an error).
 * The client keeps the File objects and sends them again for the commit, so no upload
 * is stored on the server between the two steps.
 *
 * The logic (and every check that trusts the user object) lives in src/lib/admin/product-csv.ts;
 * a commit is audited there ("product.import" per product + a summary entry) and revalidates
 * the imported products' storefront pages (whole routes for big imports).
 */
import { z } from "zod";
import { CSV_FILE_KINDS, CSV_MAX_FILE_BYTES, type CsvFileKind, type ProductImportReport, type ProductImportSummary } from "@/components/admin/products/csv/csv-shared";
import { LOCALE_CODES } from "@/config/site";
import { requireStaffAction, runAdminAction, type AdminActionFailure, type StaffUser } from "@/lib/admin/access";
import { ProductImportConflictError, checkProductImport, commitProductImport, type CsvUpload, type ProductImportUploads } from "@/lib/admin/product-csv";
import { revalidateStorefront } from "@/lib/admin/revalidate";
import { consumeRateLimit } from "@/lib/rate-limit";

/** Dry runs per staff account (each one parses up to 2 × 5,000 rows). */
const CHECK_LIMIT = { limit: 30, windowMs: 60_000 };
/** Commits per staff account. */
const COMMIT_LIMIT = { limit: 10, windowMs: 60_000 };

export type ProductCsvFailure = AdminActionFailure | { ok: false; error: "invalid_state"; reason: "rate_limited" };

export type ProductCsvCheckResult = { ok: true; report: ProductImportReport } | ProductCsvFailure;

export type ProductCsvCommitResult =
  | { ok: true; committed: true; summary: ProductImportSummary; report: ProductImportReport }
  | { ok: true; committed: false; reason: "fatal" | "errors" | "nothing"; report: ProductImportReport }
  | ProductCsvFailure;

const rateLimited = { ok: false, error: "invalid_state", reason: "rate_limited" } as const;
const invalid = { ok: false, error: "validation" } as const;

const optionsSchema = z.object({
  locale: z.enum(LOCALE_CODES),
  validOnly: z.enum(["0", "1"]).default("0"),
});

type ParsedRequest = { ok: true; uploads: ProductImportUploads; locale: (typeof LOCALE_CODES)[number]; validOnly: boolean } | { ok: false };

/** A single string field (absent → undefined, repeated → invalid). */
function singleString(formData: FormData, name: string): string | undefined | null {
  const values = formData.getAll(name);
  if (values.length === 0) return undefined;
  if (values.length > 1 || typeof values[0] !== "string") return null;
  return values[0];
}

/** Validates the shape of the request. Files are read only after the access check. */
async function parseRequest(formData: unknown): Promise<ParsedRequest> {
  if (!(formData instanceof FormData)) return { ok: false };
  for (const key of formData.keys()) {
    if (!["products", "variants", "locale", "validOnly"].includes(key)) return { ok: false };
  }
  const locale = singleString(formData, "locale");
  const validOnly = singleString(formData, "validOnly");
  if (locale === null || validOnly === null) return { ok: false };
  const options = optionsSchema.safeParse({ locale, validOnly });
  if (!options.success) return { ok: false };

  const uploads: ProductImportUploads = {};
  for (const kind of CSV_FILE_KINDS) {
    const entries = formData.getAll(kind);
    if (entries.length > 1) return { ok: false };
    const entry = entries[0];
    if (entry === undefined) continue;
    if (typeof entry === "string") return { ok: false };
    // An empty, nameless part is what a cleared <input type="file"> sends: treat it as absent.
    if (entry.size === 0 && entry.name === "") continue;
    uploads[kind] = await readUpload(entry);
  }
  if (!uploads.products && !uploads.variants) return { ok: false };
  return { ok: true, uploads, locale: options.data.locale, validOnly: options.data.validOnly === "1" };
}

/** File → upload; a file over the limit is not read (the report says it is too large). */
async function readUpload(file: File): Promise<CsvUpload> {
  const name = typeof file.name === "string" && file.name !== "" ? file.name : "upload.csv";
  if (file.size > CSV_MAX_FILE_BYTES) return { name, bytes: new Uint8Array(0), size: file.size };
  return { name, bytes: new Uint8Array(await file.arrayBuffer()), size: file.size };
}

function logImport(user: StaffUser, step: "check" | "commit", report: ProductImportReport, extra = ""): void {
  const files = (["products", "variants"] as const satisfies readonly CsvFileKind[])
    .map((kind) => {
      const file = report[kind];
      return file ? `${kind}=${file.totalRows} (c${file.counts.create}/u${file.counts.update}/=${file.counts.unchanged}/e${file.counts.error})` : null;
    })
    .filter(Boolean)
    .join(" ");
  console.info(`[product-csv] ${step} by user ${user.id} (${user.role}): ${files}${extra ? ` ${extra}` : ""}`);
}

/** Dry run: parses and validates the uploaded files and returns the full report. Writes nothing. */
export async function checkProductCsvImport(formData: FormData): Promise<ProductCsvCheckResult> {
  return runAdminAction(async (): Promise<ProductCsvCheckResult> => {
    const user = await requireStaffAction();
    if (!(await consumeRateLimit(`admin-product-csv-check:${user.id}`, CHECK_LIMIT)).allowed) return rateLimited;
    const request = await parseRequest(formData);
    if (!request.ok) return invalid;
    const report = await checkProductImport(user, request.uploads, { locale: request.locale });
    logImport(user, "check", report);
    return { ok: true, report };
  });
}

/**
 * Commit: the same files again. Everything is re-validated inside one transaction and
 * applied only when there are no errors (or, with validOnly, only the valid rows).
 * A database change between validation and a write rolls everything back (`conflict`).
 */
export async function commitProductCsvImport(formData: FormData): Promise<ProductCsvCommitResult> {
  return runAdminAction(async (): Promise<ProductCsvCommitResult> => {
    const user = await requireStaffAction();
    if (!(await consumeRateLimit(`admin-product-csv-commit:${user.id}`, COMMIT_LIMIT)).allowed) return rateLimited;
    const request = await parseRequest(formData);
    if (!request.ok) return invalid;
    let outcome: Awaited<ReturnType<typeof commitProductImport>>;
    try {
      outcome = await commitProductImport(user, request.uploads, { locale: request.locale, validOnly: request.validOnly });
    } catch (error) {
      if (error instanceof ProductImportConflictError) {
        console.warn(`[product-csv] commit by user ${user.id} rolled back: ${error.message}`);
        return { ok: false, error: "conflict" };
      }
      throw error;
    }
    if (!outcome.committed) {
      logImport(user, "commit", outcome.report, `not committed (${outcome.reason})`);
      return { ok: true, committed: false, reason: outcome.reason, report: outcome.report };
    }
    const { summary } = outcome;
    logImport(
      user,
      "commit",
      outcome.report,
      `products +${summary.productsCreated} ~${summary.productsUpdated}, variants +${summary.variantsCreated + summary.defaultVariants} ~${summary.variantsUpdated}, skipped ${summary.skippedRows}`,
    );
    // Product pages, their listings and the ISR home page (more than 50 products: whole routes).
    await revalidateStorefront({ products: outcome.productIds });
    return { ok: true, committed: true, summary, report: outcome.report };
  });
}
