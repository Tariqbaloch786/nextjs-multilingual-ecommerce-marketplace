"use client";

import { BadgeCheck, LoaderCircle } from "lucide-react";
import { getSession } from "next-auth/react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";
import { submitQuestion } from "@/actions/reviews";
import { useStoreName } from "@/components/settings/StoreNameProvider";
import type { LocaleCode } from "@/config/site";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import type { QuestionDto } from "@/lib/i18n-db";
import { useToastStore } from "@/stores/toast";

/** Must match QUESTION_TEXT_MIN / MAX in src/lib/review-writes.ts. */
const QUESTION_TEXT_MIN = 5;
const QUESTION_TEXT_MAX = 1000;

/**
 * Q&A list plus an "ask a question" form (stored for moderation). Asking
 * requires login: a guest's question is sent right after logging in.
 */
export function QuestionsSection({ productId, questions }: { productId: number; questions: QuestionDto[] }) {
  const t = useTranslations("questions");
  const tAuth = useTranslations("auth");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  const storeName = useStoreName();
  const showToast = useToastStore((state) => state.show);
  const requireAuth = useRequireAuth();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const inputId = useId();
  const errorId = useId();

  async function send(value: string) {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const result = await submitQuestion({ productId, text: value, locale });
      if (result.ok) {
        // Keep anything typed meanwhile; clear only the text that was sent.
        setText((current) => (current.trim() === value ? "" : current));
        showToast(t("sentForModeration"));
        return;
      }
      if (result.error === "auth_required") {
        showToast(tAuth("sync.sessionExpired"));
        void getSession().catch(() => null);
      } else {
        setError(result.error === "rate_limited" ? t("rateLimited") : tErrors("generic"));
      }
    } catch {
      setError(tErrors("network"));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (value.length < QUESTION_TEXT_MIN || sendingRef.current) return;
    if (!requireAuth({ reason: "question", onSuccess: () => void send(value) })) return;
    void send(value);
  }

  return (
    <section id="questions" aria-labelledby="questions-title" className="scroll-mt-20 md:scroll-mt-28">
      <h2 id="questions-title" className="text-xl font-bold md:text-2xl">
        {t("title")}
      </h2>

      <form onSubmit={handleSubmit} noValidate className="mt-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="sr-only" htmlFor={inputId}>
            {t("ask")}
          </label>
          <input
            id={inputId}
            type="text"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              if (error) setError(null);
            }}
            placeholder={t("placeholder")}
            minLength={QUESTION_TEXT_MIN}
            maxLength={QUESTION_TEXT_MAX}
            required
            aria-invalid={error !== null || undefined}
            aria-describedby={errorId}
            className="h-11 min-w-0 flex-1 rounded-sm border border-border px-3 text-base focus-visible:outline-2 focus-visible:outline-brand-700 sm:text-sm"
          />
          <button
            type="submit"
            disabled={sending || text.trim().length < QUESTION_TEXT_MIN}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-sm bg-brand-700 px-4 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {sending && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {t("submit")}
          </button>
        </div>
        <p id={errorId} role="alert" className={error ? "mt-2 text-sm text-danger wrap-break-word" : "sr-only"}>
          {error}
        </p>
      </form>

      {questions.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {questions.map((question) => (
            <li key={question.id} className="py-4">
              <article>
                <p lang={question.locale} className="text-sm font-semibold wrap-break-word">{question.text}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {question.author.name} · {format.dateTime(new Date(question.createdAt), { dateStyle: "medium" })}
                </p>
                {question.answers.length === 0 ? (
                  <p className="mt-2 text-sm text-muted-foreground">{t("noAnswer")}</p>
                ) : (
                  question.answers.map((answer) => (
                    <div key={answer.id} className={`mt-2 rounded-md p-3 text-sm ${answer.isOfficial ? "border-s-4 border-brand-300 bg-surface-muted" : "bg-surface-muted"}`}>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted-foreground">
                        <span>
                          {t("answerFrom", { name: answer.author?.name ?? storeName })} · {format.dateTime(new Date(answer.createdAt), { dateStyle: "medium" })}
                        </span>
                        {answer.isOfficial && t.has("officialAnswer") && (
                          <span className="inline-flex items-center gap-1 rounded-sm bg-brand-50 px-1.5 py-0.5 font-semibold text-brand-800">
                            <BadgeCheck aria-hidden="true" className="size-3.5 shrink-0" />
                            {t("officialAnswer")}
                          </span>
                        )}
                      </p>
                      <p lang={question.locale} className="mt-1 whitespace-pre-line wrap-break-word">{answer.text}</p>
                    </div>
                  ))
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
