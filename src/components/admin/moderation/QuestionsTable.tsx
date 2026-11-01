"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { BadgeCheck, Check, EyeOff, MessageSquareReply, MessageSquareText, Pencil, Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { parseAsInteger, useQueryState } from "nuqs";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { approveQuestions, deleteQuestionsAction, hideQuestions } from "@/actions/admin/moderation";
import { ProductCell, StateBadge } from "@/components/admin/moderation/moderation-ui";
import { QuestionDrawer } from "@/components/admin/moderation/QuestionDrawer";
import { QUESTIONS_TABLE } from "@/components/admin/moderation/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { actionsColumn, type RowAction } from "@/components/admin/ui/data-table-columns";
import { DataTable, type BulkAction } from "@/components/admin/ui/DataTable";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { LOCALES } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { AdminQuestionRow } from "@/lib/admin/moderation";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

export interface QuestionsTableProps {
  rows: AdminQuestionRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** ADMIN: approve / hide / delete (single and bulk). Sellers only open and answer. */
  canModerate: boolean;
  /** Question of `?open=` (deep link), loaded by the page. */
  initialOpen: AdminQuestionRow | null;
  emptyState?: ReactNode;
}

const openParser = parseAsInteger.withOptions({ shallow: true, history: "replace", scroll: false });

/**
 * Question moderation table: product, excerpt, author, date, answer state and
 * moderation state; row menu and bulk actions for admins; the detail drawer
 * (`?open={id}`) to read, moderate and answer as the store.
 */
export function QuestionsTable({ rows, total, page, pageSize, pageCount, canModerate, initialOpen, emptyState }: QuestionsTableProps) {
  const t = useTranslations("admin.questions");
  const format = useFormatter();
  const router = useRouter();
  const notify = useAdminToast();
  const [, startTransition] = useTransition();
  const [, setOpenParam] = useQueryState("open", openParser);
  const [drawer, setDrawer] = useState<{ question: AdminQuestionRow; focusAnswer: boolean } | null>(
    initialOpen ? { question: initialOpen, focusAnswer: false } : null,
  );

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const openDrawer = useCallback(
    (question: AdminQuestionRow, focusAnswer = false) => {
      setDrawer({ question, focusAnswer });
      void setOpenParam(question.id);
    },
    [setOpenParam],
  );

  const closeDrawer = useCallback(() => {
    setDrawer(null);
    void setOpenParam(null);
  }, [setOpenParam]);

  const moderateOne = useCallback(
    async (question: AdminQuestionRow, action: "approve" | "hide") => {
      try {
        const result = await (action === "approve" ? approveQuestions : hideQuestions)({ ids: [question.id] });
        if (!result.ok) {
          notify.actionError(result.error);
          return;
        }
        notify.success(result.updated === 0 ? t("toast.unchanged") : t(action === "approve" ? "toast.approved" : "toast.hidden"));
        refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const deleteOne = useCallback(
    async (question: AdminQuestionRow) => {
      try {
        const result = await deleteQuestionsAction({ ids: [question.id] });
        if (!result.ok) {
          notify.actionError(result.error);
          return;
        }
        notify.success(t("toast.deleted"));
        refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const authorOf = useCallback((question: AdminQuestionRow) => question.author.name ?? t("unknownAuthor"), [t]);
  const rowLabel = useCallback(
    (question: AdminQuestionRow) => `${authorOf(question)} · ${question.product.name || t("untitledProduct", { id: question.product.id })}`,
    [authorOf, t],
  );

  const filters = useMemo<FilterDef<FilterKey<typeof QUESTIONS_TABLE>>[]>(
    () => [
      { id: "locale", type: "select", label: t("filters.language"), options: LOCALES.map((entry) => ({ value: entry.code, label: entry.nativeName })) },
      { id: "answered", type: "boolean", label: t("filters.answered") },
    ],
    [t],
  );

  const columns = useMemo<ColumnDef<AdminQuestionRow, unknown>[]>(() => {
    const actionsFor = (question: AdminQuestionRow): RowAction[] => {
      const list: RowAction[] = [{ label: t("actions.open"), icon: MessageSquareText, onSelect: () => openDrawer(question) }];
      if (canModerate && question.state !== "approved") list.push({ label: t("actions.approve"), icon: Check, onSelect: () => moderateOne(question, "approve") });
      if (canModerate && question.state !== "hidden") list.push({ label: t("actions.hide"), icon: EyeOff, onSelect: () => moderateOne(question, "hide") });
      list.push({ label: t("actions.answer"), icon: MessageSquareReply, onSelect: () => openDrawer(question, true) });
      list.push({ label: t("actions.editProduct"), icon: Pencil, href: `/admin/products/${question.product.id}` });
      if (canModerate) {
        list.push({
          label: t("actions.delete"),
          icon: Trash2,
          destructive: true,
          confirm: { title: t("confirm.deleteTitle"), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true },
          onSelect: () => deleteOne(question),
        });
      }
      return list;
    };

    return [
      {
        id: "product",
        header: t("columns.product"),
        cell: ({ row }) => <ProductCell product={row.original.product} untitled={t("untitledProduct", { id: row.original.product.id })} />,
        meta: { rowHeader: true, cellClassName: "min-w-52 max-w-64" },
      },
      {
        id: "question",
        header: t("columns.question"),
        cell: ({ row }) => {
          const question = row.original;
          return (
            <button
              type="button"
              onClick={() => openDrawer(question)}
              className="block w-full min-w-56 max-w-md rounded-xs text-start hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <span lang={question.locale} className="line-clamp-2 text-sm wrap-break-word">
                {question.text}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="font-medium">{question.locale}</span>
                <span>{t("answersCount", { count: question.answers.length })}</span>
              </span>
            </button>
          );
        },
      },
      {
        id: "author",
        header: t("columns.author"),
        cell: ({ row }) => (
          <div className="min-w-32 max-w-48">
            <p className="truncate text-sm">{authorOf(row.original)}</p>
            {row.original.author.email && <p className="truncate text-xs text-muted-foreground">{row.original.author.email}</p>}
          </div>
        ),
      },
      {
        id: "createdAt",
        header: t("columns.date"),
        cell: ({ row }) => <span className="whitespace-nowrap">{format.dateTime(new Date(row.original.createdAt), { dateStyle: "medium" })}</span>,
        meta: { sortable: true, sortDescFirst: true },
      },
      {
        id: "answers",
        header: t("columns.answers"),
        cell: ({ row }) => {
          const official = row.original.answers.some((answer) => answer.isOfficial);
          return official ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap text-brand-800">
              <BadgeCheck aria-hidden="true" className="size-3.5 shrink-0" />
              {t("storeAnswered")}
            </span>
          ) : (
            <StatusBadge tone={row.original.unanswered ? "warning" : "neutral"} dot={false}>
              {t("notAnswered")}
            </StatusBadge>
          );
        },
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <StateBadge state={row.original.state} label={t(`state.${row.original.state}`)} />,
      },
      actionsColumn<AdminQuestionRow>(actionsFor, { getRowLabel: rowLabel }),
    ];
  }, [t, format, canModerate, openDrawer, moderateOne, deleteOne, authorOf, rowLabel]);

  const bulkActions = useMemo<BulkAction[]>(() => {
    if (!canModerate) return [];
    const ids = (list: string[]) => ({ ids: list.map(Number) });
    return [
      {
        id: "approve",
        label: t("actions.approve"),
        icon: Check,
        onRun: async (list) => {
          const result = await approveQuestions(ids(list));
          return result.ok ? { ok: true, message: t("bulk.approved", { count: result.updated }) } : { ok: false, error: result.error };
        },
      },
      {
        id: "hide",
        label: t("actions.hide"),
        icon: EyeOff,
        onRun: async (list) => {
          const result = await hideQuestions(ids(list));
          return result.ok ? { ok: true, message: t("bulk.hidden", { count: result.updated }) } : { ok: false, error: result.error };
        },
      },
      {
        id: "delete",
        label: t("actions.delete"),
        icon: Trash2,
        destructive: true,
        confirm: { description: t("confirm.deleteText") },
        onRun: async (list) => {
          const result = await deleteQuestionsAction(ids(list));
          return result.ok ? { ok: true, message: t("bulk.deleted", { count: result.deleted }) } : { ok: false, error: result.error };
        },
      },
    ];
  }, [canModerate, t]);

  return (
    <>
      <DataTable
        config={QUESTIONS_TABLE}
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => String(row.id)}
        getRowLabel={rowLabel}
        filters={filters}
        searchPlaceholder={t("searchPlaceholder")}
        bulkActions={bulkActions}
        emptyState={emptyState}
        caption={t("caption")}
      />
      {drawer && (
        <QuestionDrawer
          key={`${drawer.question.id}:${drawer.focusAnswer ? "answer" : "view"}`}
          question={drawer.question}
          canModerate={canModerate}
          focusAnswer={drawer.focusAnswer}
          onClose={closeDrawer}
          onChange={(question) => {
            setDrawer((current) => (current && current.question.id === question.id ? { ...current, question } : current));
            refresh();
          }}
          onDeleted={() => {
            closeDrawer();
            refresh();
          }}
        />
      )}
    </>
  );
}
