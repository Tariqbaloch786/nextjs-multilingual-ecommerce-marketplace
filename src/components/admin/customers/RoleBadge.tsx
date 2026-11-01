import { useTranslations } from "next-intl";
import type { UserRoleCode } from "@/components/admin/customers/table-config";
import { StatusBadge, type BadgeTone } from "@/components/admin/ui/StatusBadge";

const TONES: Record<UserRoleCode, BadgeTone> = { CUSTOMER: "neutral", SELLER: "info", ADMIN: "brand" };

/** Account role pill (labels from admin.shell.role). Server- and client-safe. */
export function RoleBadge({ role }: { role: UserRoleCode }) {
  const t = useTranslations("admin.shell.role");
  return <StatusBadge tone={TONES[role]}>{t(role)}</StatusBadge>;
}

/** "Blocked" / "Active" pill for an account. */
export function AccountStateBadge({ blocked }: { blocked: boolean }) {
  const t = useTranslations("admin.customers");
  return <StatusBadge tone={blocked ? "danger" : "success"}>{blocked ? t("blocked") : t("active")}</StatusBadge>;
}
