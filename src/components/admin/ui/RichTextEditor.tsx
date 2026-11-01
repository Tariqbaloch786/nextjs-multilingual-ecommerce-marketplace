"use client";

import { Bold, Heading2, Italic, Link2, List, ListOrdered, type LucideIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { Button } from "@/components/admin/ui/Button";
import { Modal } from "@/components/admin/ui/Modal";
import {
  applyEdit,
  insertLink,
  toggleInline,
  toggleLinePrefix,
  type TextEdit,
  type TextSelection,
} from "@/components/admin/ui/rich-text-commands";
import { RichText } from "@/components/RichText";
import { isSafeRichTextUrl } from "@/lib/rich-text";

/**
 * Markdown-subset editor for descriptions: a textarea with a toolbar (bold,
 * italic, heading, bullet list, numbered list, link) and a Write / Preview
 * switch. The value is plain text in the syntax of src/lib/rich-text.ts and is
 * rendered by <RichText> — the preview uses exactly the storefront renderer.
 *
 * Keyboard: Ctrl/⌘+B, Ctrl/⌘+I, Ctrl/⌘+K in the textarea; the toolbar is a
 * single tab stop with arrow-key navigation. Toolbar edits go through the
 * browser's insertText so Ctrl+Z undoes them.
 *
 * Controlled: `value` + `onChange(value)`; use `RichTextField` from
 * components/admin/form/fields for react-hook-form.
 */
export interface RichTextEditorProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  name?: string;
  rows?: number;
  /** Shows a counter and limits input. */
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  /** ids of the label / description / error elements. */
  labelledBy?: string;
  describedBy?: string;
  /** Language of the content (a translation tab) for spell-checking and fonts. */
  lang?: string;
  textareaRef?: Ref<HTMLTextAreaElement>;
}

type Command = "bold" | "italic" | "heading" | "bullet" | "ordered" | "link";

const TOOLBAR: { command: Command; icon: LucideIcon; shortcut?: string }[] = [
  { command: "bold", icon: Bold, shortcut: "B" },
  { command: "italic", icon: Italic, shortcut: "I" },
  { command: "heading", icon: Heading2 },
  { command: "bullet", icon: List },
  { command: "ordered", icon: ListOrdered },
  { command: "link", icon: Link2, shortcut: "K" },
];

export function RichTextEditor({
  id,
  value,
  onChange,
  onBlur,
  name,
  rows = 10,
  maxLength,
  placeholder,
  disabled = false,
  invalid = false,
  labelledBy,
  describedBy,
  lang,
  textareaRef,
}: RichTextEditorProps) {
  const t = useTranslations("admin.richText");
  const tCommon = useTranslations("admin.common");
  const format = useFormatter();
  const generatedId = useId();
  const textareaId = id ?? `${generatedId}-input`;
  const helpId = `${generatedId}-help`;
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [focusIndex, setFocusIndex] = useState(0);
  const [linkDialog, setLinkDialog] = useState<{ selection: TextSelection; url: string; label: string; error: boolean } | null>(null);
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingSelection = useRef<{ start: number; end: number } | null>(null);
  const toolbarRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const urlInputRef = useRef<HTMLInputElement>(null);

  const setRefs = (element: HTMLTextAreaElement | null) => {
    innerRef.current = element;
    if (typeof textareaRef === "function") textareaRef(element);
    else if (textareaRef) textareaRef.current = element;
  };

  // Restore the selection after a programmatic change re-rendered the textarea.
  useLayoutEffect(() => {
    const selection = pendingSelection.current;
    const element = innerRef.current;
    if (!selection || !element || mode !== "write") return;
    pendingSelection.current = null;
    element.focus();
    element.setSelectionRange(selection.start, selection.end);
  });

  function currentSelection(): TextSelection {
    const element = innerRef.current;
    return { value, start: element?.selectionStart ?? value.length, end: element?.selectionEnd ?? value.length };
  }

  function apply(edit: TextEdit) {
    const element = innerRef.current;
    const next = applyEdit(value, edit);
    if (maxLength !== undefined && next.length > maxLength) return;
    if (element) {
      element.focus();
      element.setSelectionRange(edit.from, edit.to);
      // insertText keeps the native undo stack; it fires `input`, so React's onChange sees the new value.
      const inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, edit.insert);
      if (inserted && element.value === next) {
        element.setSelectionRange(edit.selectionStart, edit.selectionEnd);
        return;
      }
      if (inserted) {
        // The browser inserted something else (should not happen): fall back to the computed value.
        pendingSelection.current = { start: edit.selectionStart, end: edit.selectionEnd };
        onChange(next);
        return;
      }
    }
    pendingSelection.current = { start: edit.selectionStart, end: edit.selectionEnd };
    onChange(next);
  }

  function run(command: Command) {
    if (disabled) return;
    if (mode !== "write") setMode("write");
    const selection = currentSelection();
    switch (command) {
      case "bold":
        return apply(toggleInline(selection, "**", t("placeholderBold")));
      case "italic":
        return apply(toggleInline(selection, "*", t("placeholderItalic")));
      case "heading":
        return apply(toggleLinePrefix(selection, "heading"));
      case "bullet":
        return apply(toggleLinePrefix(selection, "bullet"));
      case "ordered":
        return apply(toggleLinePrefix(selection, "ordered"));
      case "link": {
        const selected = value.slice(Math.min(selection.start, selection.end), Math.max(selection.start, selection.end));
        setLinkDialog({ selection, url: "https://", label: selected.trim(), error: false });
        return;
      }
    }
  }

  function onTextareaKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const key = event.key.toLowerCase();
    const command = key === "b" ? "bold" : key === "i" ? "italic" : key === "k" ? "link" : null;
    if (!command) return;
    event.preventDefault();
    run(command);
  }

  function onToolbarKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    let next: number | null = null;
    if (event.key === (rtl ? "ArrowLeft" : "ArrowRight")) next = focusIndex + 1;
    else if (event.key === (rtl ? "ArrowRight" : "ArrowLeft")) next = focusIndex - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TOOLBAR.length - 1;
    if (next === null) return;
    event.preventDefault();
    const index = (next + TOOLBAR.length) % TOOLBAR.length;
    setFocusIndex(index);
    toolbarRefs.current[index]?.focus();
  }

  function confirmLink() {
    if (!linkDialog) return;
    const url = linkDialog.url.trim();
    if (!isSafeRichTextUrl(url)) {
      setLinkDialog({ ...linkDialog, error: true });
      urlInputRef.current?.focus();
      return;
    }
    const { selection, label } = linkDialog;
    setLinkDialog(null);
    // Wait for the dialog to close (focus returns to the textarea), then insert.
    requestAnimationFrame(() => apply(insertLink(selection, url, label)));
  }

  const labels: Record<Command, string> = {
    bold: t("bold"),
    italic: t("italic"),
    heading: t("heading"),
    bullet: t("bulletList"),
    ordered: t("numberedList"),
    link: t("link"),
  };

  return (
    <div
      className={`min-w-0 rounded-sm border bg-surface focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700 ${
        invalid ? "border-danger" : "border-border"
      } ${disabled ? "opacity-60" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border px-1.5 py-1">
        <div role="toolbar" aria-label={t("toolbar")} aria-controls={textareaId} onKeyDown={onToolbarKeyDown} className="flex flex-wrap items-center gap-0.5">
          {TOOLBAR.map((item, index) => {
            const Icon = item.icon;
            const label = item.shortcut ? t("withShortcut", { action: labels[item.command], key: item.shortcut }) : labels[item.command];
            return (
              <button
                key={item.command}
                ref={(element) => {
                  toolbarRefs.current[index] = element;
                }}
                type="button"
                tabIndex={index === focusIndex ? 0 : -1}
                disabled={disabled}
                aria-label={label}
                title={label}
                onFocus={() => setFocusIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => run(item.command)}
                className="flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-50"
              >
                <Icon aria-hidden="true" className="size-4" />
              </button>
            );
          })}
        </div>
        <div role="group" aria-label={t("mode")} className="flex items-center gap-0.5 rounded-sm bg-surface-muted p-0.5 text-xs font-medium">
          {(["write", "preview"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={mode === item}
              onClick={() => setMode(item)}
              className={`rounded-xs px-2.5 py-1 focus-visible:outline-2 focus-visible:outline-brand-700 ${mode === item ? "bg-surface text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              {t(item)}
            </button>
          ))}
        </div>
      </div>

      {mode === "write" ? (
        <textarea
          ref={setRefs}
          id={textareaId}
          name={name}
          value={value}
          rows={rows}
          lang={lang}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-labelledby={labelledBy}
          aria-describedby={[describedBy, helpId].filter(Boolean).join(" ")}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          onKeyDown={onTextareaKeyDown}
          className="block w-full resize-y bg-transparent px-3 py-2 font-mono text-sm leading-relaxed focus:outline-none"
        />
      ) : (
        <div className="min-h-40 px-3 py-2" aria-live="polite">
          {value.trim() === "" ? (
            <p className="text-sm text-muted-foreground">{t("emptyPreview")}</p>
          ) : (
            <RichText text={value} lang={lang} className="max-w-3xl space-y-3 text-sm text-foreground/90 md:text-base" />
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
        <p id={helpId}>{t("help")}</p>
        {maxLength !== undefined && (
          <p className={`tabular-nums ${value.length > maxLength * 0.95 ? "text-danger" : ""}`}>
            {t("counter", { count: format.number(value.length), max: format.number(maxLength) })}
          </p>
        )}
      </div>

      <Modal
        open={linkDialog !== null}
        onClose={() => setLinkDialog(null)}
        title={t("linkTitle")}
        size="sm"
        initialFocusRef={urlInputRef}
        footer={
          <>
            <Button onClick={() => setLinkDialog(null)}>{tCommon("cancel")}</Button>
            <Button variant="primary" type="submit" form={`${generatedId}-link-form`}>
              {t("insertLink")}
            </Button>
          </>
        }
      >
        {linkDialog && (
          <form
            id={`${generatedId}-link-form`}
            noValidate
            onSubmit={(event) => {
              // React events bubble through portals: keep this submit away from an enclosing AdminForm.
              event.preventDefault();
              event.stopPropagation();
              confirmLink();
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <label htmlFor={`${generatedId}-url`} className="text-sm font-medium">
                {t("linkUrl")}
              </label>
              <input
                ref={urlInputRef}
                id={`${generatedId}-url`}
                type="url"
                inputMode="url"
                value={linkDialog.url}
                aria-invalid={linkDialog.error || undefined}
                aria-describedby={`${generatedId}-url-hint`}
                onChange={(event) => setLinkDialog({ ...linkDialog, url: event.target.value, error: false })}
                className="h-10 w-full rounded-sm border border-border bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand-700 aria-invalid:border-danger"
              />
              <p id={`${generatedId}-url-hint`} className={`text-xs ${linkDialog.error ? "text-danger" : "text-muted-foreground"}`} role={linkDialog.error ? "alert" : undefined}>
                {linkDialog.error ? t("linkInvalid") : t("linkHint")}
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor={`${generatedId}-label`} className="text-sm font-medium">
                {t("linkText")}
              </label>
              <input
                id={`${generatedId}-label`}
                type="text"
                value={linkDialog.label}
                onChange={(event) => setLinkDialog({ ...linkDialog, label: event.target.value })}
                className="h-10 w-full rounded-sm border border-border bg-surface px-3 text-sm focus-visible:outline-2 focus-visible:outline-brand-700"
              />
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
