"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

/** Generic apparel size chart (cm). Values are numeric, so no translation is needed. */
const ROWS: { size: string; chest: string; waist: string; hips: string }[] = [
  { size: "XS", chest: "80–84", waist: "62–66", hips: "86–90" },
  { size: "S", chest: "84–88", waist: "66–70", hips: "90–94" },
  { size: "M", chest: "88–92", waist: "70–74", hips: "94–98" },
  { size: "L", chest: "92–98", waist: "74–80", hips: "98–104" },
  { size: "XL", chest: "98–104", waist: "80–88", hips: "104–110" },
  { size: "XXL", chest: "104–112", waist: "88–96", hips: "110–118" },
];

export function SizeTableModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("sizeTable");
  const tCommon = useTranslations("common");
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={(event) => event.target === event.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-md rounded-lg border border-border bg-surface p-4 shadow-lg">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-bold">
            {t("title")}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label={tCommon("close")}
            className="rounded-sm p-1 text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-start text-xs text-muted-foreground">
              <th scope="col" className="py-1 text-start font-medium">{t("size")}</th>
              <th scope="col" className="py-1 text-start font-medium">{t("chest")}</th>
              <th scope="col" className="py-1 text-start font-medium">{t("waist")}</th>
              <th scope="col" className="py-1 text-start font-medium">{t("hips")}</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.size} className="border-t border-border">
                <th scope="row" className="py-1.5 text-start font-semibold">{row.size}</th>
                <td className="py-1.5">{row.chest}</td>
                <td className="py-1.5">{row.waist}</td>
                <td className="py-1.5">{row.hips}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted-foreground">{t("note")}</p>
      </div>
    </div>
  );
}
