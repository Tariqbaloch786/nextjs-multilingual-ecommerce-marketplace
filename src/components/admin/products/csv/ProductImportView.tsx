"use client";

import { CheckCircle2, CircleAlert, FileCheck2, RotateCcw, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { checkProductCsvImport, commitProductCsvImport, type ProductCsvFailure } from "@/actions/admin/product-csv";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button, buttonClasses } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Spinner } from "@/components/admin/ui/Spinner";
import type { LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { CsvFilePicker } from "./CsvFilePicker";
import { CSV_MAX_FILE_BYTES, CSV_MAX_ROWS, type CsvFileKind, type ProductImportReport, type ProductImportSummary } from "./csv-shared";
import { FileReportCard } from "./ImportReport";

type Files = Record<CsvFileKind, File | null>;
type Phase = "idle" | "checking" | "committing";
type Notice = { tone: "success" | "warning" | "danger"; text: string } | null;

type Props = {
  /** Admin UI locale: sent with the files (category names in messages). */
  locale: LocaleCode;
  /** Unlinked SELLER account: the import is shown but disabled. */
  disabled?: boolean;
};

const NOTICE_CLASS = {
  success: "border-green-200 bg-green-50 text-green-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  danger: "border-red-200 bg-red-50 text-red-900",
} as const;
const NOTICE_ICON = { success: CheckCircle2, warning: CircleAlert, danger: CircleAlert } as const;

/**
 * Steps 2–4 of the import page. The chosen File objects stay in the browser: the dry run
 * sends them to checkProductCsvImport, the commit sends the same files again to
 * commitProductCsvImport, which re-validates everything in one transaction. Changing a
 * file invalidates the report; Import is enabled only for a fresh report without fatal
 * errors that changes something, and with row errors only when "valid rows only" is ticked.
 */
export function ProductImportView({ locale, disabled = false }: Props) {
  const t = useTranslations("admin.productCsv");
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const id = useId();
  const resultRef = useRef<HTMLHeadingElement>(null);

  const [files, setFiles] = useState<Files>({ products: null, variants: null });
  const [checked, setChecked] = useState<Files | null>(null);
  const [report, setReport] = useState<ProductImportReport | null>(null);
  const [reportVersion, setReportVersion] = useState(0);
  const [summary, setSummary] = useState<ProductImportSummary | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [validOnly, setValidOnly] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [missingFiles, setMissingFiles] = useState(false);

  const busy = phase !== "idle";
  const hasFiles = files.products !== null || files.variants !== null;
  const stale = report !== null && checked !== null && (checked.products !== files.products || checked.variants !== files.variants);

  // Leaving while the server is working does not stop it, but the result would be lost.
  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  const showReport = (next: ProductImportReport) => {
    setReport(next);
    setReportVersion((version) => version + 1);
    setValidOnly(false);
    requestAnimationFrame(() => resultRef.current?.focus());
  };

  const formData = (withValidOnly: boolean): FormData => {
    const data = new FormData();
    data.set("locale", locale);
    if (files.products) data.set("products", files.products, files.products.name);
    if (files.variants) data.set("variants", files.variants, files.variants.name);
    if (withValidOnly) data.set("validOnly", validOnly ? "1" : "0");
    return data;
  };

  const failure = (result: ProductCsvFailure) => {
    if ("reason" in result && result.reason === "rate_limited") notify.error(t("rateLimited"));
    else if (result.error === "conflict") {
      setNotice({ tone: "danger", text: t("result.conflict") });
      notify.error(t("result.conflict"));
    } else notify.actionError(result.error);
  };

  const setFile = (kind: CsvFileKind, file: File | null) => {
    setFiles((current) => ({ ...current, [kind]: file }));
    setMissingFiles(false);
    setSummary(null);
    setNotice(null);
  };

  const runCheck = async () => {
    if (!hasFiles) {
      setMissingFiles(true);
      return;
    }
    setPhase("checking");
    setSummary(null);
    setNotice(null);
    const snapshot = files;
    try {
      const result = await checkProductCsvImport(formData(false));
      if (result.ok) {
        setChecked(snapshot);
        showReport(result.report);
      } else failure(result);
    } catch (error) {
      console.error(error);
      notify.actionError("unknown");
    } finally {
      setPhase("idle");
    }
  };

  const runCommit = async () => {
    if (!report) return;
    const skipped = validOnly ? report.errorRows : 0;
    const ok = await confirm({
      title: t("commit.confirmTitle"),
      description: [t("commit.confirmDescription", { count: report.changeRows }), skipped > 0 ? t("commit.confirmSkipped", { count: skipped }) : null, t("commit.atomic")]
        .filter(Boolean)
        .join(" "),
      confirmLabel: t("commit.confirm"),
    });
    if (!ok) return;
    setPhase("committing");
    setNotice(null);
    try {
      const result = await commitProductCsvImport(formData(true));
      if (!result.ok) {
        failure(result);
        return;
      }
      showReport(result.report);
      if (result.committed) {
        setSummary(result.summary);
        setNotice({ tone: "success", text: t("result.title") });
        notify.success(t("result.toast"));
      } else {
        const text = result.reason === "errors" ? t("result.notCommittedErrors") : result.reason === "fatal" ? t("result.notCommittedFatal") : t("result.notCommittedNothing");
        setNotice({ tone: result.reason === "nothing" ? "warning" : "danger", text });
        notify.error(text);
      }
    } catch (error) {
      console.error(error);
      notify.actionError("unknown");
    } finally {
      setPhase("idle");
    }
  };

  const reset = () => {
    setFiles({ products: null, variants: null });
    setChecked(null);
    setReport(null);
    setSummary(null);
    setNotice(null);
    setValidOnly(false);
    setMissingFiles(false);
  };

  // Why Import is not available (null = it is).
  const blocked: string | null =
    report === null
      ? null
      : stale
        ? t("commit.blockedStale")
        : report.fatal
          ? t("commit.blockedFatal")
          : report.changeRows === 0
            ? t("commit.blockedNothing")
            : report.errorRows > 0 && !validOnly
              ? t("commit.blockedErrors")
              : null;
  const canCommit = report !== null && blocked === null && summary === null && !busy && !disabled;

  const status: Notice =
    report === null
      ? null
      : stale
        ? { tone: "warning", text: t("report.stale") }
        : report.fatal
          ? { tone: "danger", text: t("report.fatal") }
          : report.errorRows > 0
            ? { tone: "danger", text: t("report.errors", { count: report.errorRows }) }
            : report.changeRows === 0
              ? { tone: "warning", text: t("report.nothing") }
              : { tone: "success", text: t("report.ready", { count: report.changeRows }) };
  const shownStatus = summary ? null : status;

  return (
    <div className="space-y-6">
      {dialog}

      <section aria-labelledby={`${id}-upload`} className="rounded-md border border-border bg-surface p-4 md:p-5">
        <h2 id={`${id}-upload`} className="text-lg font-semibold">
          {t("upload.title")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("upload.description", { maxMb: CSV_MAX_FILE_BYTES / (1024 * 1024), maxRows: CSV_MAX_ROWS })}</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <CsvFilePicker label={t("upload.products")} hint={t("upload.productsHint")} file={files.products} onChange={(file) => setFile("products", file)} disabled={busy || disabled} />
          <CsvFilePicker label={t("upload.variants")} hint={t("upload.variantsHint")} file={files.variants} onChange={(file) => setFile("variants", file)} disabled={busy || disabled} />
        </div>
        {missingFiles && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {t("upload.none")}
          </p>
        )}
        {stale && (
          <p role="status" className="mt-3 text-sm text-amber-800">
            {t("upload.changed")}
          </p>
        )}

        <div className="mt-5 border-t border-border pt-4">
          <h2 className="text-lg font-semibold">{t("check.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("check.description")}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button variant={report && !stale ? "secondary" : "primary"} icon={FileCheck2} loading={phase === "checking"} disabled={busy || disabled} onClick={runCheck}>
              {report ? t("check.again") : t("check.run")}
            </Button>
            {(report || hasFiles) && (
              <Button variant="ghost" icon={RotateCcw} onClick={reset} disabled={busy}>
                {t("commit.reset")}
              </Button>
            )}
            {phase === "checking" && (
              <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                <Spinner />
                {t("check.running")}
              </span>
            )}
          </div>
        </div>
      </section>

      {report && (
        <section aria-labelledby={`${id}-report`} aria-busy={busy} className="space-y-4">
          <h2 id={`${id}-report`} ref={resultRef} tabIndex={-1} className="text-lg font-semibold focus:outline-none">
            {summary ? t("result.title") : t("report.title")}
          </h2>

          {notice && <NoticeBox notice={notice} />}
          {shownStatus && <NoticeBox notice={shownStatus} live />}

          {summary && (
            <div className="rounded-md border border-green-200 bg-surface p-4">
              <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <li>{t("result.productsCreated", { count: summary.productsCreated })}</li>
                <li>{t("result.productsUpdated", { count: summary.productsUpdated })}</li>
                <li>{t("result.variantsCreated", { count: summary.variantsCreated })}</li>
                <li>{t("result.variantsUpdated", { count: summary.variantsUpdated })}</li>
                {summary.defaultVariants > 0 && <li>{t("result.defaultVariants", { count: summary.defaultVariants })}</li>}
                {summary.skippedRows > 0 && <li>{t("result.skippedRows", { count: summary.skippedRows })}</li>}
              </ul>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/admin/products" className={buttonClasses({ variant: "primary", size: "sm" })}>
                  {t("commit.viewProducts")}
                </Link>
                <Button size="sm" icon={RotateCcw} onClick={reset}>
                  {t("commit.reset")}
                </Button>
              </div>
            </div>
          )}

          {!summary && report.defaultVariants > 0 && !report.fatal && (
            <p className="text-sm text-muted-foreground">{t("report.defaultVariants", { count: report.defaultVariants })}</p>
          )}

          {report.products && <FileReportCard key={`products-${reportVersion}`} file={report.products} label={t("upload.products")} />}
          {report.variants && <FileReportCard key={`variants-${reportVersion}`} file={report.variants} label={t("upload.variants")} />}

          {!summary && (
            <div className="sticky bottom-0 z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:rounded-md md:border md:p-4">
              <h2 className="sr-only">{t("commit.title")}</h2>
              {report.errorRows > 0 && report.changeRows > 0 && !report.fatal && !stale && (
                <label className="mb-3 flex min-w-0 cursor-pointer items-start gap-2 text-sm">
                  <input type="checkbox" checked={validOnly} onChange={(event) => setValidOnly(event.target.checked)} disabled={busy} className="mt-0.5 size-4 shrink-0 accent-brand-700" />
                  <span className="min-w-0">{t("commit.validOnly", { count: report.errorRows })}</span>
                </label>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="primary" icon={Upload} loading={phase === "committing"} disabled={!canCommit} onClick={runCommit} aria-describedby={`${id}-commit-hint`}>
                  {phase === "committing" ? t("commit.running") : t("commit.run", { count: report.changeRows })}
                </Button>
                <p id={`${id}-commit-hint`} className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {blocked ?? t("commit.atomic")}
                </p>
              </div>
            </div>
          )}
          <p className="sr-only" aria-live="polite">
            {phase === "committing" ? t("commit.running") : ""}
          </p>
        </section>
      )}
    </div>
  );
}

function NoticeBox({ notice, live = false }: { notice: NonNullable<Notice>; live?: boolean }) {
  const Icon = NOTICE_ICON[notice.tone];
  return (
    <p role={live ? "status" : undefined} className={`flex items-start gap-2 rounded-md border px-4 py-3 text-sm ${NOTICE_CLASS[notice.tone]}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-break-word">{notice.text}</span>
    </p>
  );
}
