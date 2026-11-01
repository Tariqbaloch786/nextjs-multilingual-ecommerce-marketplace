"use client";

import { Camera, LoaderCircle, Star, Store, ThumbsUp, X } from "lucide-react";
import Image from "next/image";
import { getSession, useSession } from "next-auth/react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { getMyReviewVotes, loadReviews, submitReview, voteHelpful, type SubmitReviewResult } from "@/actions/reviews";
import { Stars } from "@/components/product/Stars";
import { useStoreName } from "@/components/settings/StoreNameProvider";
import type { LocaleCode } from "@/config/site";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import type { ReviewDto, ReviewList, ReviewSort, ReviewSummary } from "@/lib/i18n-db";
import { useToastStore } from "@/stores/toast";

/** Must match REVIEW_TEXT_MIN / MAX in src/lib/review-writes.ts. */
const REVIEW_TEXT_MIN = 10;
const REVIEW_TEXT_MAX = 2000;
/** Must match MAX_VOTE_LOOKUP in src/lib/review-writes.ts. */
const VOTE_LOOKUP_BATCH = 100;

type Props = {
  productId: number;
  summary: ReviewSummary;
  initial: ReviewList;
};

/**
 * Reviews: summary with distribution bars, star / photo filters, sort, list,
 * helpful votes (one per signed-in user, toggleable) and the write-a-review
 * dialog. Writing and voting require login (the login dialog opens and the
 * action continues afterwards).
 */
export function ReviewsSection({ productId, summary, initial }: Props) {
  const t = useTranslations("reviews");
  const tQuestions = useTranslations("questions");
  const tAuth = useTranslations("auth");
  const tErrors = useTranslations("errors");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  const showToast = useToastStore((state) => state.show);
  const requireAuth = useRequireAuth();
  const { data: session } = useSession();
  const storeName = useStoreName();
  // "Reply from {store}"; until a locale has the new key, the existing "Answer from {name}" reads the same.
  const storeReplyHeading = t.has("storeReply") ? t("storeReply", { storeName }) : tQuestions("answerFrom", { name: storeName });
  const userId = session?.user?.id ?? null;

  const [stars, setStars] = useState<number | null>(null);
  const [withPhotos, setWithPhotos] = useState(false);
  const [sort, setSort] = useState<ReviewSort>("newest");
  const [list, setList] = useState<ReviewList>(initial);
  const [loading, setLoading] = useState(false);
  const [voted, setVoted] = useState<number[]>([]);
  const [writeOpen, setWriteOpen] = useState(false);
  const firstLoad = useRef(true);
  const voting = useRef(new Set<number>());
  /**
   * Helpful-vote lookups for the signed-in user: `ids` were asked for (or are
   * on their way), `touched` were voted on here since (a lookup answer must not
   * override them). Replaced by a new object when the user changes, which is
   * also how a late answer for the previous user is recognised and dropped.
   */
  const voteLookup = useRef<{ userId: string | null; ids: Set<number>; touched: Set<number> }>({
    userId: null,
    ids: new Set(),
    touched: new Set(),
  });
  const itemIds = list.items.map((item) => item.id).join(",");

  // Reload the first page whenever filters or sort change (skip the initial render).
  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false;
      return;
    }
    let active = true;
    setLoading(true);
    loadReviews({ productId, stars: stars ?? undefined, withPhotos, sort, page: 1 })
      .then((next) => active && setList(next))
      .catch(() => undefined)
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [productId, stars, withPhotos, sort]);

  // Which of the listed reviews the signed-in user already found helpful (only ids not asked before).
  // An answer is applied even when this effect re-ran meanwhile (more reviews loaded, a filter
  // changed, StrictMode): the ids are marked as asked, so dropping it would leave them unpressed.
  // Only a change of user makes an answer stale.
  useEffect(() => {
    if (voteLookup.current.userId !== userId) {
      voteLookup.current = { userId, ids: new Set(), touched: new Set() };
      setVoted([]);
    }
    if (!userId || !itemIds) return;
    const lookup = voteLookup.current;
    const pending = itemIds
      .split(",")
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0 && !lookup.ids.has(id));
    for (let start = 0; start < pending.length; start += VOTE_LOOKUP_BATCH) {
      const batch = pending.slice(start, start + VOTE_LOOKUP_BATCH);
      for (const id of batch) lookup.ids.add(id);
      const retryLater = () => {
        if (voteLookup.current !== lookup) return;
        for (const id of batch) lookup.ids.delete(id);
      };
      getMyReviewVotes({ reviewIds: batch })
        .then((result) => {
          if (voteLookup.current !== lookup) return;
          if (!result.ok) {
            retryLater();
            return;
          }
          const found = result.ids.filter((id) => !lookup.touched.has(id));
          if (found.length > 0) setVoted((current) => [...new Set([...current, ...found])]);
        })
        .catch(retryLater);
    }
  }, [userId, itemIds]);

  async function loadMore() {
    if (loading || list.page >= list.pageCount) return;
    setLoading(true);
    try {
      const next = await loadReviews({ productId, stars: stars ?? undefined, withPhotos, sort, page: list.page + 1 });
      setList((current) => ({ ...next, items: [...current.items, ...next.items.filter((item) => !current.items.some((old) => old.id === item.id))] }));
    } catch {
      showToast(tErrors("generic"));
    } finally {
      setLoading(false);
    }
  }

  /** The server says the session is gone although the client still shows it: refresh it and tell the user. */
  function sessionExpired() {
    showToast(tAuth("sync.sessionExpired"));
    void getSession().catch(() => null);
  }

  async function sendVote(reviewId: number, helpful: boolean) {
    if (voting.current.has(reviewId)) return;
    voting.current.add(reviewId);
    // From now on this review's state comes from the vote answers, not from a pending lookup.
    voteLookup.current.touched.add(reviewId);
    const setVote = (on: boolean) =>
      setVoted((current) => (on ? (current.includes(reviewId) ? current : [...current, reviewId]) : current.filter((id) => id !== reviewId)));
    const before = voted.includes(reviewId);
    setVote(helpful);
    try {
      const result = await voteHelpful({ reviewId, helpful });
      if (result.ok) {
        setVote(result.voted);
        setList((current) => ({
          ...current,
          items: current.items.map((item) => (item.id === reviewId ? { ...item, helpfulCount: result.helpfulCount } : item)),
        }));
        return;
      }
      setVote(before);
      if (result.error === "auth_required") sessionExpired();
      else showToast(result.error === "own_review" ? t("ownReview") : tErrors("generic"));
    } catch {
      setVote(before);
      showToast(tErrors("network"));
    } finally {
      voting.current.delete(reviewId);
    }
  }

  function handleVote(review: ReviewDto) {
    // After logging in, the vote is cast (never withdrawn: the user may have voted before).
    if (!requireAuth({ reason: "vote", onSuccess: () => void sendVote(review.id, true) })) return;
    void sendVote(review.id, !voted.includes(review.id));
  }

  function handleWrite() {
    if (requireAuth({ reason: "review", onSuccess: () => setWriteOpen(true) })) setWriteOpen(true);
  }

  const max = Math.max(1, ...summary.distribution);

  return (
    <section id="reviews" aria-labelledby="reviews-title" className="scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="reviews-title" className="text-xl font-bold md:text-2xl">
          {t("title")}
        </h2>
        <button
          type="button"
          onClick={handleWrite}
          aria-haspopup="dialog"
          className="min-h-10 rounded-sm border-2 border-brand-700 px-4 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("write")}
        </button>
      </div>

      <div className="mt-4 grid gap-6 md:grid-cols-[14rem_1fr]">
        <div className="rounded-md border border-border bg-surface p-4">
          <p className="text-4xl font-extrabold">{format.number(summary.average, { maximumFractionDigits: 1 })}</p>
          <Stars rating={summary.average} size="md" className="mt-1" />
          <p className="sr-only">{t("outOf", { rating: format.number(summary.average, { maximumFractionDigits: 1 }) })}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t("basedOn", { count: summary.total })}</p>
          <ul className="mt-3 space-y-1" aria-label={t("distribution")}>
            {[5, 4, 3, 2, 1].map((star) => {
              const count = summary.distribution[star - 1] ?? 0;
              const active = stars === star;
              return (
                <li key={star}>
                  <button
                    type="button"
                    onClick={() => setStars(active ? null : star)}
                    aria-pressed={active}
                    aria-label={`${t("stars", { count: star })}: ${format.number(count)}`}
                    className={`flex w-full items-center gap-2 rounded-sm px-1 py-0.5 text-xs hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700 ${active ? "bg-brand-50" : ""}`}
                  >
                    <span className="w-3 text-end">{star}</span>
                    <Star aria-hidden="true" className="size-3 fill-yellow-400 text-yellow-400" />
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                      <span className="block h-full rounded-full bg-yellow-400" style={{ width: `${(count / max) * 100}%` }} />
                    </span>
                    <span className="w-6 text-end text-muted-foreground">{format.number(count)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setStars(null);
                setWithPhotos(false);
              }}
              aria-pressed={stars === null && !withPhotos}
              className={`rounded-full border px-3 py-1 text-sm ${stars === null && !withPhotos ? "border-brand-700 bg-brand-50 text-brand-700" : "border-border hover:border-brand-300"}`}
            >
              {t("filterAll")}
            </button>
            <button
              type="button"
              onClick={() => setWithPhotos((value) => !value)}
              aria-pressed={withPhotos}
              className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm ${withPhotos ? "border-brand-700 bg-brand-50 text-brand-700" : "border-border hover:border-brand-300"}`}
            >
              <Camera aria-hidden="true" className="size-4" />
              {t("withPhotos")} ({format.number(summary.withPhotos)})
            </button>
            <label className="ms-auto flex items-center gap-2 text-sm text-muted-foreground">
              <span>{t("sortBy")}</span>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as ReviewSort)}
                className="h-8 rounded-sm border border-border bg-surface px-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <option value="newest">{t("sortNewest")}</option>
                <option value="helpful">{t("sortHelpful")}</option>
              </select>
            </label>
          </div>

          <ul className="mt-4 divide-y divide-border" aria-busy={loading}>
            {list.items.map((review) => {
              const isVoted = voted.includes(review.id);
              return (
                <li key={review.id} className="py-4">
                  <article aria-label={t("reviewBy", { name: review.author.name })}>
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-100 text-sm font-bold text-brand-800">
                        {review.author.initials}
                      </span>
                      <div className="min-w-0">
                        <p lang={review.locale} className="truncate text-sm font-semibold">{review.author.name}</p>
                        <p className="text-xs text-muted-foreground">{format.dateTime(new Date(review.createdAt), { dateStyle: "medium" })}</p>
                      </div>
                      <div className="ms-auto">
                        <Stars rating={review.rating} size="sm" />
                        <span className="sr-only">{t("stars", { count: review.rating })}</span>
                      </div>
                    </div>
                    {review.text && <p lang={review.locale} className="mt-2 text-sm leading-relaxed wrap-break-word">{review.text}</p>}
                    {review.photos.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {review.photos.map((photo, index) => (
                          <li key={photo} className="relative aspect-[3/4] w-16 overflow-hidden rounded-sm bg-surface-muted">
                            <Image src={photo} alt={t("photo", { index: index + 1 })} fill sizes="64px" className="object-cover" />
                          </li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => handleVote(review)}
                      aria-pressed={isVoted}
                      className={`mt-2 inline-flex min-h-8 items-center gap-1 rounded-sm border px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-brand-700 ${
                        isVoted
                          ? "border-brand-300 bg-brand-50 text-brand-700"
                          : "border-border text-muted-foreground hover:border-brand-300 hover:text-brand-700"
                      }`}
                    >
                      <ThumbsUp aria-hidden="true" className={`size-3.5 ${isVoted ? "fill-current" : ""}`} />
                      {t("helpfulCount", { count: review.helpfulCount })}
                    </button>
                    {review.storeReply && (
                      <div className="mt-3 rounded-sm border-s-4 border-brand-300 bg-surface-muted px-3 py-2 text-sm">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <Store aria-hidden="true" className="size-3.5 shrink-0 text-brand-700" />
                          <span className="font-semibold text-foreground">{storeReplyHeading}</span>
                          {review.storeReply.createdAt && (
                            <span className="text-muted-foreground">{format.dateTime(new Date(review.storeReply.createdAt), { dateStyle: "medium" })}</span>
                          )}
                        </p>
                        <p lang={review.locale} className="mt-1 leading-relaxed whitespace-pre-line wrap-break-word">
                          {review.storeReply.text}
                        </p>
                      </div>
                    )}
                  </article>
                </li>
              );
            })}
          </ul>

          {!loading && list.items.length === 0 && (
            <p className="mt-4 text-sm text-muted-foreground">{summary.total === 0 ? t("empty") : t("noMatches")}</p>
          )}
          <div className="mt-4 flex justify-center" aria-live="polite">
            {loading ? (
              <LoaderCircle aria-hidden="true" className="size-5 animate-spin text-muted-foreground" />
            ) : (
              list.page < list.pageCount && (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  className="rounded-sm border border-border px-4 py-2 text-sm hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-700"
                >
                  {t("loadMore")}
                </button>
              )
            )}
          </div>
        </div>
      </div>

      {writeOpen && (
        <WriteReviewModal
          productId={productId}
          locale={locale}
          onClose={() => setWriteOpen(false)}
          onSent={() => {
            setWriteOpen(false);
            showToast(t("sentForModeration"));
          }}
          onSessionExpired={() => {
            setWriteOpen(false);
            sessionExpired();
          }}
        />
      )}
    </section>
  );
}

const FOCUSABLE = "button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), a[href]";

function WriteReviewModal({
  productId,
  locale,
  onClose,
  onSent,
  onSessionExpired,
}: {
  productId: number;
  locale: LocaleCode;
  onClose: () => void;
  onSent: () => void;
  onSessionExpired: () => void;
}) {
  const t = useTranslations("reviews");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const [rating, setRating] = useState(5);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const textId = useId();
  const hintId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLFormElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const sendingRef = useRef(false);

  useEffect(() => {
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    firstRef.current?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !sendingRef.current) onCloseRef.current();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (returnTo?.isConnected) returnTo.focus();
    };
  }, []);

  /** Keeps Tab / Shift+Tab inside the dialog. */
  function trapFocus(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Tab" || !dialogRef.current) return;
    const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  const tooShort = text.trim().length < REVIEW_TEXT_MIN;

  function errorMessage(result: Exclude<SubmitReviewResult, { ok: true }>): string {
    switch (result.error) {
      case "already_reviewed":
        return t("alreadyReviewed");
      case "rate_limited":
        return t("rateLimited");
      case "invalid_input":
        return t("textTooShort", { min: REVIEW_TEXT_MIN });
      default:
        return tErrors("generic");
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (tooShort || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    try {
      const result = await submitReview({ productId, rating, text: text.trim(), locale });
      if (result.ok) {
        onSent();
        return;
      }
      if (result.error === "auth_required") {
        onSessionExpired();
        return;
      }
      setError(errorMessage(result));
    } catch {
      setError(tErrors("network"));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-3 py-4 sm:items-center sm:p-6"
      onPointerDown={(event) => event.target === event.currentTarget && !sendingRef.current && onClose()}
    >
      <form
        ref={dialogRef}
        onSubmit={handleSubmit}
        onKeyDown={trapFocus}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        noValidate
        className="w-full max-w-lg min-w-0 rounded-lg border border-border bg-surface p-5 shadow-lg"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="min-w-0 text-lg font-bold wrap-break-word">
            {t("write")}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            aria-label={tCommon("close")}
            className="flex size-10 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <fieldset className="mt-4">
          <legend className="text-sm font-medium">{t("yourRating")}</legend>
          <div className="mt-1 flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((value) => (
              <button
                key={value}
                ref={value === 1 ? firstRef : undefined}
                type="button"
                onClick={() => setRating(value)}
                aria-pressed={value === rating}
                aria-label={t("stars", { count: value })}
                className="flex size-10 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <Star aria-hidden="true" className={`size-7 ${value <= rating ? "fill-yellow-400 text-yellow-400" : "text-border"}`} />
              </button>
            ))}
          </div>
        </fieldset>
        <label htmlFor={textId} className="mt-4 block text-sm font-medium">
          {t("yourReview")}
        </label>
        <textarea
          id={textId}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            if (error) setError(null);
          }}
          placeholder={t("textPlaceholder")}
          required
          minLength={REVIEW_TEXT_MIN}
          maxLength={REVIEW_TEXT_MAX}
          rows={5}
          aria-describedby={`${hintId} ${errorId}`}
          aria-invalid={error !== null || undefined}
          className="mt-1 w-full rounded-sm border border-border p-2 text-base font-normal focus-visible:outline-2 focus-visible:outline-brand-700 sm:text-sm"
        />
        <p id={hintId} className={tooShort ? "mt-1 text-xs text-muted-foreground" : "sr-only"}>
          {tooShort ? t("textTooShort", { min: REVIEW_TEXT_MIN }) : null}
        </p>
        <p id={errorId} role="alert" className={error ? "mt-2 text-sm text-danger wrap-break-word" : "sr-only"}>
          {error}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={sending}
            className="min-h-10 rounded-sm border border-border px-4 py-2 text-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            {tCommon("cancel")}
          </button>
          <button
            type="submit"
            disabled={sending || tooShort}
            className="inline-flex min-h-10 items-center gap-2 rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {sending && <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />}
            {t("submit")}
          </button>
        </div>
      </form>
    </div>
  );
}
