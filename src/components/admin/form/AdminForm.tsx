"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { FormProvider, useForm, useFormState, type FieldPath, type FieldValues, type UseFormProps, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { useTranslateMessage } from "@/components/admin/form/FieldError";
import { adminIssueMessage } from "@/components/admin/form/schema";
import { isAdminActionErrorCode } from "@/components/admin/ui/action-errors";

/**
 * Form kit entry points:
 *
 * ```tsx
 * const form = useAdminForm(brandSchema, { defaultValues: { slug: brand.slug, logoUrl: brand.logoUrl } });
 * return (
 *   <AdminForm form={form} onSubmit={(values) => saveBrand(brand.id, values)} successMessage={t("saved")}>
 *     <TextField control={form.control} name="slug" label={t("slug")} required />
 *     <FormActions cancelHref="/admin/brands" />
 *   </AdminForm>
 * );
 * ```
 *
 * `onSubmit` receives the schema OUTPUT and may return the action result:
 * `{ ok: true }` → success toast (if `successMessage`) and the form is reset to
 * the submitted values (clean, so the unsaved-changes guard is off);
 * `{ ok: false, error, fieldErrors?, message? }` → field errors are set (keys
 * are dotted RHF paths, messages are i18n keys) and the first one focused, a
 * form-level alert shows `message` (translated key) or
 * admin.common.errors.<error>, and an error toast appears.
 */

/** Result shape accepted from `onSubmit` (what admin server actions return). */
export type AdminSubmitResult =
  | { ok: true }
  | { ok: false; error?: string; fieldErrors?: Record<string, string>; message?: string };

/**
 * `useForm` with the Zod resolver and the admin error map (built-in Zod
 * issues become admin.form.errors.* keys). Mode "onTouched": errors appear
 * after leaving a field, then update live.
 */
export function useAdminForm<TSchema extends z.ZodType<FieldValues, FieldValues>>(
  schema: TSchema,
  options: Omit<UseFormProps<z.input<TSchema>, unknown, z.output<TSchema>>, "resolver"> = {},
): UseFormReturn<z.input<TSchema>, unknown, z.output<TSchema>> {
  return useForm<z.input<TSchema>, unknown, z.output<TSchema>>({
    mode: "onTouched",
    ...options,
    resolver: zodResolver(schema, { error: adminIssueMessage }),
  });
}

/**
 * Applies server field errors (`{ "translations.ru.name": "admin.form.errors.slugTaken" }`)
 * to the form and focuses the first one. "root" (or unknown paths when
 * `rootFallback`) becomes the form-level error.
 */
export function applyFieldErrors<TFieldValues extends FieldValues, TContext, TTransformed>(
  form: UseFormReturn<TFieldValues, TContext, TTransformed>,
  fieldErrors: Record<string, string> | undefined,
): void {
  if (!fieldErrors) return;
  let first: string | null = null;
  for (const [path, message] of Object.entries(fieldErrors)) {
    if (path === "root" || path === "") {
      form.setError("root.server", { type: "server", message });
      continue;
    }
    form.setError(path as FieldPath<TFieldValues>, { type: "server", message }, { shouldFocus: false });
    first ??= path;
  }
  if (first) {
    try {
      form.setFocus(first as FieldPath<TFieldValues>);
    } catch {
      // the field may have no focusable ref (custom control)
    }
  }
}

export interface AdminFormProps<TFieldValues extends FieldValues, TContext, TTransformed> {
  form: UseFormReturn<TFieldValues, TContext, TTransformed>;
  onSubmit: (values: TTransformed) => Promise<AdminSubmitResult | void> | AdminSubmitResult | void;
  children: ReactNode;
  /** Toast after a successful submit (translated text); omit for none. */
  successMessage?: string;
  /** Reset to the submitted values after success (default true). */
  resetOnSuccess?: boolean;
  id?: string;
  /** Extra classes on the <form> (it already stacks its children with space-y-5). */
  className?: string;
  /** Accessible name of the form (e.g. the page title). */
  "aria-label"?: string;
}

export function AdminForm<TFieldValues extends FieldValues, TContext, TTransformed>({
  form,
  onSubmit,
  children,
  successMessage,
  resetOnSuccess = true,
  id,
  className,
  "aria-label": ariaLabel,
}: AdminFormProps<TFieldValues, TContext, TTransformed>) {
  const t = useTranslations("admin.common");
  const translate = useTranslateMessage();

  const errorMessage = (result: { error?: string; message?: string }) =>
    result.message ? translate(result.message) : t(`errors.${isAdminActionErrorCode(result.error) ? result.error : "unknown"}`);

  const submit = form.handleSubmit(async (values) => {
    form.clearErrors("root");
    let result: AdminSubmitResult | void;
    try {
      result = await onSubmit(values);
    } catch {
      result = { ok: false, error: "unknown" };
    }
    if (!result || result.ok) {
      if (resetOnSuccess) form.reset(form.getValues());
      if (successMessage) toast.success(successMessage);
      return;
    }
    applyFieldErrors(form, result.fieldErrors);
    const message = errorMessage(result);
    form.setError("root.server", { type: "server", message: result.message ?? `admin.common.errors.${isAdminActionErrorCode(result.error) ? result.error : "unknown"}` });
    toast.error(message);
  });

  return (
    <FormProvider {...form}>
      <form id={id} noValidate aria-label={ariaLabel} onSubmit={(event) => void submit(event)} className={`space-y-5 ${className ?? ""}`}>
        <FormErrorBanner />
        {children}
      </form>
    </FormProvider>
  );
}

/** Form-level error (root.server) as an alert; AdminForm renders it at the top. */
export function FormErrorBanner({ className }: { className?: string }) {
  const { errors } = useFormState();
  const translate = useTranslateMessage();
  const message = errors.root?.server?.message;
  if (!message) return null;
  return (
    <div role="alert" className={`mb-4 flex items-start gap-2 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 ${className ?? ""}`}>
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <p className="min-w-0 wrap-break-word">{translate(message)}</p>
    </div>
  );
}
