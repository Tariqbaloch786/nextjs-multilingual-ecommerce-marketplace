import { History } from "lucide-react";
import { getTranslations } from "next-intl/server";
import type { LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { isAdmin, type StaffUser } from "@/lib/admin/access";
import { getEntityLogs } from "@/lib/admin/audit-queries";
import { auditHref, type AuditEntity } from "./audit-shared";
import { AuditActionLabel, AuditActor, AuditDiff, AuditTime } from "./AuditParts";

export interface AuditLogPanelProps {
  locale: LocaleCode;
  user: StaffUser;
  entity: AuditEntity;
  entityId: string | number;
  /** Entries shown (default 10); the rest are one click away on the audit page. */
  limit?: number;
  /** Heading id (several panels on one page need distinct ids). */
  headingId?: string;
}

/**
 * "Change history" card of a detail page (async server component): the latest audit
 * entries about one entity, newest first, with a link to the full, filtered audit log.
 * Applies the seller rule itself (getEntityLogs: sellers only see their own entries).
 *
 *   <AuditLogPanel locale={locale} user={staffUser} entity="order" entityId={order.id} />
 */
export async function AuditLogPanel({ locale, user, entity, entityId, limit = 10, headingId = "audit-log" }: AuditLogPanelProps) {
  const [{ rows, total }, t] = await Promise.all([getEntityLogs(user, entity, entityId, limit), getTranslations({ locale, namespace: "admin.audit" })]);
  const admin = isAdmin(user);

  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-md border border-border bg-surface p-4 md:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="flex items-center gap-2 text-base font-semibold wrap-break-word">
          <History aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t("panel.title")}
        </h2>
        {total > 0 && (
          <Link
            href={auditHref(entity, entityId)}
            className="rounded-xs text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t("panel.viewAll", { count: total })}
          </Link>
        )}
      </div>
      {!admin && <p className="mb-3 text-xs text-muted-foreground">{t("panel.ownOnly")}</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("panel.empty")}</p>
      ) : (
        <ol className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-4">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <AuditActionLabel action={row.action} />
                <span className="text-xs text-muted-foreground">
                  <AuditTime iso={row.createdAt} />
                </span>
                <span className="text-xs">
                  <AuditActor row={row} linkToAccount={admin} />
                </span>
              </div>
              <AuditDiff before={row.before} after={row.after} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
