"use client";

import { FileSpreadsheet, Upload, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/admin/ui/Button";
import { CSV_MAX_FILE_BYTES } from "./csv-shared";

/** Extensions the picker accepts (Excel's "CSV UTF-8" and "Unicode text" exports, plain text). */
const ACCEPTED_EXTENSIONS = [".csv", ".tsv", ".txt"] as const;
const ACCEPT_ATTRIBUTE = [...ACCEPTED_EXTENSIONS, "text/csv", "text/plain", "text/tab-separated-values"].join(",");

type Props = {
  /** Visible label, e.g. "Products file". */
  label: string;
  /** Short explanation under the label. */
  hint: string;
  file: File | null;
  onChange: (file: File | null) => void;
  disabled?: boolean;
};

/**
 * One CSV file slot: drop zone + "Choose file" button, the chosen file with its size and a
 * remove button. Checks the extension and the 5 MB limit before the file is kept (the server
 * checks again); an Excel workbook gets the "save as CSV UTF-8" hint.
 */
export function CsvFilePicker({ label, hint, file, onChange, disabled = false }: Props) {
  const t = useTranslations("admin.productCsv.upload");
  const format = useFormatter();
  const inputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const maxMb = CSV_MAX_FILE_BYTES / (1024 * 1024);

  const accept = (candidate: File | null | undefined) => {
    if (!candidate) return;
    const name = candidate.name.toLowerCase();
    if (!ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
      setError(t("notCsv", { name: candidate.name }));
      return;
    }
    if (candidate.size > CSV_MAX_FILE_BYTES) {
      setError(t("tooLarge", { name: candidate.name, maxMb }));
      return;
    }
    setError(null);
    onChange(candidate);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    accept(event.dataTransfer.files[0]);
  };

  const size =
    file === null
      ? ""
      : file.size < 1024 * 1024
        ? format.number(Math.max(1, Math.round(file.size / 1024)), { style: "unit", unit: "kilobyte" })
        : format.number(file.size / (1024 * 1024), { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });

  return (
    <div className="min-w-0">
      <p id={`${id}-label`} className="text-sm font-medium text-foreground">
        {label}
      </p>
      <p id={`${id}-hint`} className="mt-0.5 text-xs text-muted-foreground">
        {hint}
      </p>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`mt-2 flex min-h-20 min-w-0 flex-wrap items-center gap-3 rounded-md border border-dashed px-3 py-3 transition-colors ${
          dragging ? "border-brand-500 bg-brand-50" : error ? "border-danger bg-red-50/40" : "border-border bg-surface-muted/50"
        }`}
      >
        {file ? (
          <>
            <FileSpreadsheet aria-hidden="true" className="size-6 shrink-0 text-brand-700" />
            {/* Basis 9rem: the buttons wrap below instead of squeezing the name. */}
            <div className="min-w-0 flex-[1_1_9rem]">
              <p className="truncate text-sm font-medium" title={file.name} aria-hidden="true">
                {file.name}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums" aria-hidden="true">
                {size}
              </p>
              <p className="sr-only" aria-live="polite">
                {t("selected", { name: file.name, size })}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button size="sm" onClick={() => inputRef.current?.click()} disabled={disabled} aria-describedby={`${id}-label`}>
                {t("replace")}
              </Button>
              <Button
                size="iconSm"
                variant="ghost"
                icon={X}
                onClick={() => {
                  setError(null);
                  onChange(null);
                  if (inputRef.current) inputRef.current.value = "";
                }}
                disabled={disabled}
                aria-label={t("remove", { name: file.name })}
                title={t("remove", { name: file.name })}
              />
            </div>
          </>
        ) : (
          <>
            <Upload aria-hidden="true" className="size-6 shrink-0 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">{t("drop")}</p>
            <Button size="sm" icon={FileSpreadsheet} onClick={() => inputRef.current?.click()} disabled={disabled} aria-describedby={`${id}-label ${id}-hint`}>
              {t("choose")}
            </Button>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTRIBUTE}
          className="hidden"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          onChange={(event) => {
            accept(event.target.files?.[0]);
            // Allow choosing the same file again after it was edited on disk.
            event.target.value = "";
          }}
        />
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-sm text-danger wrap-break-word">
          {error}
        </p>
      )}
    </div>
  );
}
