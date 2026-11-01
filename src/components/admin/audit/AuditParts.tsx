import { ArrowRight } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { RoleBadge } from "@/components/admin/customers/RoleBadge";
import { Link } from "@/i18n/navigation";
import {
  auditChanges,
  isAuditEntity,
  splitAction,
  type AdminLogRow,
  type AuditChange,
  type AuditJsonValue,
} from "./audit-shared";

/**
 * Building blocks of the audit views (server- and client-safe: hooks only, no state).
 * Used by AuditLogPanel (server) and AuditTable (client).
 */

const linkClass =
  "rounded-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

const MAX_TEXT = 300;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** When the entry was written. */
export function AuditTime({ iso }: { iso: string }) {
  const format = useFormatter();
  return (
    <time dateTime={iso} className="whitespace-nowrap">
      {format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" })}
    </time>
  );
}

/** "Product: updated" (+ the raw code, which is what the search matches). */
export function AuditActionLabel({ action, showCode = true }: { action: string; showCode?: boolean }) {
  const t = useTranslations("admin.audit");
  const { subject, verb } = splitAction(action);
  const subjectLabel = subject === null ? null : subject === "translation" ? t("subjects.translation") : t(`entities.${subject}`);
  const label = subjectLabel && verb ? t("actionLabel", { subject: subjectLabel, verb: t(`verbs.${verb}`) }) : null;
  return (
    <span className="flex min-w-0 flex-col">
      <span className="font-medium wrap-break-word">{label ?? action}</span>
      {showCode && label && (
        <span className="font-mono text-[11px] text-muted-foreground break-all">
          <span className="sr-only">{t("actionCode")} </span>
          {action}
        </span>
      )}
    </span>
  );
}

/** The actor (current name, else email / phone) and their role at the time. */
export function AuditActor({ row, linkToAccount = false }: { row: Pick<AdminLogRow, "actor" | "role">; linkToAccount?: boolean }) {
  const t = useTranslations("admin.audit");
  const tRole = useTranslations("admin.shell.role");
  const { actor } = row;
  const name = actor.id === null ? t("deletedUser") : (actor.name ?? actor.email ?? actor.phone ?? t("unnamedUser", { id: actor.id }));
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {linkToAccount && actor.id !== null ? (
        <Link href={`/admin/customers/${actor.id}`} className={`${linkClass} min-w-0 wrap-anywhere`}>
          {name}
        </Link>
      ) : (
        <span className={`min-w-0 wrap-anywhere ${actor.id === null ? "text-muted-foreground italic" : "font-medium"}`}>{name}</span>
      )}
      <span title={t("roleAtTime", { role: tRole(row.role) })}>
        <RoleBadge role={row.role} />
      </span>
    </span>
  );
}

/** "Product 12" — linked to its admin page when it still exists. */
export function AuditEntityRef({ row }: { row: Pick<AdminLogRow, "entity" | "entityId" | "entityHref"> }) {
  const t = useTranslations("admin.audit");
  const label = isAuditEntity(row.entity) ? t(`entities.${row.entity}`) : row.entity;
  const text = row.entityId === null ? label : t("entityRef", { entity: label, id: row.entityId });
  if (!row.entityHref) return <span className="text-muted-foreground wrap-anywhere">{text}</span>;
  return (
    <Link href={row.entityHref} className={`${linkClass} wrap-anywhere`}>
      {text}
    </Link>
  );
}

function AuditValue({ value }: { value: AuditJsonValue | undefined }) {
  const t = useTranslations("admin");
  const format = useFormatter();
  if (value === undefined || value === null || value === "") {
    return (
      <>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{t("audit.diff.empty")}</span>
      </>
    );
  }
  if (typeof value === "boolean") return <>{value ? t("common.yes") : t("common.no")}</>;
  if (typeof value === "number") return <>{format.number(value, { maximumFractionDigits: 8, useGrouping: false })}</>;
  if (typeof value === "string") {
    if (ISO_DATE.test(value) && !Number.isNaN(Date.parse(value))) {
      return <time dateTime={value}>{format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" })}</time>;
    }
    return <>{value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value}</>;
  }
  if (Array.isArray(value) && value.every((item) => item === null || typeof item !== "object")) {
    if (value.length === 0) return <>[]</>;
    return <>{value.map((item) => (item === null ? "—" : String(item))).join(", ")}</>;
  }
  const json = JSON.stringify(value);
  return <>{json.length > MAX_TEXT ? `${json.slice(0, MAX_TEXT)}…` : json}</>;
}

type DiffMode = "created" | "deleted" | "changed";

function ChangeList({ changes, mode }: { changes: readonly AuditChange[]; mode: DiffMode }) {
  const t = useTranslations("admin.audit.diff");
  return (
    <dl className="space-y-1.5">
      {changes.map((change) => (
        <div key={change.path} className="min-w-0">
          <dt className="font-mono text-[11px] leading-4 text-muted-foreground break-all">{change.path}</dt>
          <dd className="min-w-0 leading-5 wrap-anywhere">
            {mode === "changed" ? (
              <>
                <span className="rounded-xs bg-red-50 px-1 text-red-800">
                  <span className="sr-only">{t("before")} </span>
                  <AuditValue value={change.before} />
                </span>
                <ArrowRight aria-hidden="true" className="mx-1 inline size-3 align-middle text-muted-foreground rtl:-scale-x-100" />
                <span className="rounded-xs bg-green-50 px-1 text-green-800">
                  <span className="sr-only">{t("after")} </span>
                  <AuditValue value={change.after} />
                </span>
              </>
            ) : (
              <AuditValue value={mode === "created" ? change.after : change.before} />
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The changed fields of an entry as "path: before → after" (created rows: their
 * values; deleted rows: their last values). The first `visible` changes are shown,
 * the rest behind a native disclosure (keyboard and screen-reader friendly).
 */
export function AuditDiff({ before, after, visible = 3 }: { before: AuditJsonValue | null; after: AuditJsonValue | null; visible?: number }) {
  const t = useTranslations("admin.audit.diff");
  const changes = auditChanges(before, after);
  if (changes.length === 0) return <p className="text-xs text-muted-foreground">{t("none")}</p>;
  const mode: DiffMode = before === null ? "created" : after === null ? "deleted" : "changed";
  const head = changes.slice(0, visible);
  const rest = changes.slice(visible);
  return (
    <div className="min-w-0 text-xs">
      <p className="mb-1 text-[11px] font-medium text-muted-foreground">
        {mode === "changed" ? t("count", { count: changes.length }) : t(mode)}
      </p>
      <ChangeList changes={head} mode={mode} />
      {rest.length > 0 && (
        <details className="group mt-1.5">
          <summary className="w-fit cursor-pointer list-none rounded-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">{t("more", { count: rest.length })}</span>
            <span className="hidden group-open:inline">{t("less")}</span>
          </summary>
          <div className="mt-1.5">
            <ChangeList changes={rest} mode={mode} />
          </div>
        </details>
      )}
    </div>
  );
}
