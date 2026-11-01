"use client";

import { Ban, LockOpen, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { changeCustomerRoleAction, setCustomerBlockedAction, type CustomerActionResult } from "@/actions/admin/customers";
import { USER_ROLES, type UserRoleCode } from "@/components/admin/customers/table-config";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { SelectField } from "@/components/admin/form/fields";
import { formError } from "@/components/admin/form/schema";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { ConfirmDialog } from "@/components/admin/ui/ConfirmDialog";
import { Modal } from "@/components/admin/ui/Modal";
import { useRouter } from "@/i18n/navigation";
import type { SellerOption } from "@/lib/admin/customers";

export interface CustomerActionsProps {
  customer: { id: number; displayName: string; role: UserRoleCode; sellerId: number | null; isBlocked: boolean };
  /** The signed-in admin's own account: no actions (another admin has to do it). */
  self: boolean;
  sellers: readonly SellerOption[];
}

const roleFormSchema = z
  .object({
    role: z.enum(USER_ROLES, { error: formError("option") }),
    sellerId: z.number({ error: formError("option") }).int().positive().nullable(),
  })
  .superRefine((value, context) => {
    if (value.role === "SELLER" && value.sellerId === null) {
      context.addIssue({ code: "custom", path: ["sellerId"], message: "admin.customers.errors.sellerRequired" });
    }
  });

/** Message key for a refused change (reason of invalid_state, else the generic action error). */
function failureMessage(result: Exclude<CustomerActionResult, { ok: true }>): string | undefined {
  const reason = "reason" in result ? result.reason : undefined;
  return reason ? `admin.customers.errors.${reason}` : undefined;
}

/**
 * Account actions on the customer page (ADMIN): block / unblock with a
 * confirmation, and a role dialog (CUSTOMER / SELLER + linked seller / ADMIN).
 * The server refuses changes to your own account and anything that would
 * leave the store without an active administrator; those come back as
 * translated messages.
 */
export function CustomerActions({ customer: props, self, sellers }: CustomerActionsProps) {
  const t = useTranslations("admin.customers.actions");
  const tErrors = useTranslations("admin.customers.errors");
  const tRole = useTranslations("admin.shell.role");
  const notify = useAdminToast();
  const router = useRouter();
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [roleOpen, setRoleOpen] = useState(false);
  // Result of the last change, shown until the refreshed server props catch up (a slow refresh must not offer the old action).
  const [applied, setApplied] = useState<{ from: Pick<CustomerActionsProps["customer"], "role" | "sellerId" | "isBlocked">; to: Pick<CustomerActionsProps["customer"], "role" | "sellerId" | "isBlocked"> } | null>(null);
  const formId = useId();
  const stale =
    applied !== null && applied.from.role === props.role && applied.from.sellerId === props.sellerId && applied.from.isBlocked === props.isBlocked;
  const customer = stale ? { ...props, ...applied.to } : props;

  const form = useAdminForm(roleFormSchema, { defaultValues: { role: customer.role, sellerId: customer.sellerId } });
  const role = useWatch({ control: form.control, name: "role" });

  if (self) return <p className="text-sm text-muted-foreground">{t("selfNotice")}</p>;

  const remember = (result: Extract<CustomerActionResult, { ok: true }>) =>
    setApplied({
      from: { role: props.role, sellerId: props.sellerId, isBlocked: props.isBlocked },
      to: { role: result.role, sellerId: result.sellerId, isBlocked: result.isBlocked },
    });

  async function toggleBlocked(): Promise<boolean> {
    const blocked = !customer.isBlocked;
    let result: CustomerActionResult;
    try {
      result = await setCustomerBlockedAction({ id: customer.id, blocked });
    } catch {
      notify.actionError("unknown");
      return false;
    }
    if (result.ok) {
      remember(result);
      notify.success(blocked ? t("blockedDone") : t("unblockedDone"));
      router.refresh();
      return true;
    }
    const reason = "reason" in result ? result.reason : undefined;
    if (reason) notify.error(tErrors(reason));
    else notify.actionError(result.error);
    return result.error !== "unknown";
  }

  async function saveRole(values: z.output<typeof roleFormSchema>): Promise<AdminSubmitResult> {
    const result = await changeCustomerRoleAction({ id: customer.id, role: values.role, sellerId: values.role === "SELLER" ? values.sellerId : null });
    if (result.ok) {
      remember(result);
      setRoleOpen(false);
      router.refresh();
      return { ok: true };
    }
    return { ok: false, error: result.error, fieldErrors: result.fieldErrors, message: failureMessage(result) };
  }

  const sellerOptions = sellers.map((seller) => ({ value: seller.id, label: seller.name }));

  return (
    <div className="flex flex-wrap gap-2">
      <Button icon={ShieldCheck} onClick={() => {
        form.reset({ role: customer.role, sellerId: customer.sellerId });
        setRoleOpen(true);
      }}>
        {t("changeRole")}
      </Button>
      {customer.isBlocked ? (
        <Button icon={LockOpen} onClick={() => setConfirmBlock(true)}>
          {t("unblock")}
        </Button>
      ) : (
        <Button variant="dangerGhost" icon={Ban} onClick={() => setConfirmBlock(true)}>
          {t("block")}
        </Button>
      )}

      <ConfirmDialog
        open={confirmBlock}
        onClose={() => setConfirmBlock(false)}
        onConfirm={toggleBlocked}
        destructive={!customer.isBlocked}
        title={customer.isBlocked ? t("unblockTitle", { name: customer.displayName }) : t("blockTitle", { name: customer.displayName })}
        description={customer.isBlocked ? t("unblockText") : t("blockText")}
        confirmLabel={customer.isBlocked ? t("unblock") : t("block")}
      />

      <Modal
        open={roleOpen}
        onClose={() => setRoleOpen(false)}
        dismissible={!form.formState.isSubmitting}
        title={t("roleTitle", { name: customer.displayName })}
        size="md"
        footer={
          <>
            <Button onClick={() => setRoleOpen(false)} disabled={form.formState.isSubmitting}>
              {t("cancel")}
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={form.formState.isSubmitting}>
              {t("saveRole")}
            </Button>
          </>
        }
      >
        <AdminForm form={form} onSubmit={saveRole} id={formId} successMessage={t("roleSaved")} aria-label={t("roleTitle", { name: customer.displayName })}>
          <SelectField
            control={form.control}
            name="role"
            label={t("roleLabel")}
            required
            options={USER_ROLES.map((value) => ({ value, label: tRole(value) }))}
            description={t(`roleHelp.${role}`)}
          />
          {role === "SELLER" && (
            <SelectField
              control={form.control}
              name="sellerId"
              label={t("sellerLabel")}
              required
              placeholder={t("sellerPlaceholder")}
              options={sellerOptions}
              description={t("sellerHelp")}
            />
          )}
        </AdminForm>
      </Modal>
    </div>
  );
}
