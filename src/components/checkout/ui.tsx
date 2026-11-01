import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Shared checkout building blocks (no hooks, no directive: usable from the
 * client checkout and from the server-rendered success page).
 */

export const inputClass = (invalid: boolean): string =>
  `block h-11 w-full min-w-0 rounded-sm border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-muted-foreground sm:text-sm ${
    invalid ? "border-danger" : "border-border hover:border-brand-300"
  }`;

export const primaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md bg-brand-700 px-4 py-2.5 text-center text-sm leading-tight font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 aria-busy:cursor-progress data-inactive:cursor-not-allowed data-inactive:bg-brand-500 data-inactive:hover:bg-brand-500";

export const secondaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-center text-sm leading-tight font-semibold text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/** Radio "card" (label wrapping a native radio); the checked one gets the brand border. */
export const optionCardClass =
  "flex min-h-11 min-w-0 cursor-pointer items-start gap-3 rounded-md border border-border bg-surface p-3 hover:border-brand-300 has-[:checked]:border-brand-700 has-[:checked]:bg-brand-50/60 has-[:checked]:ring-1 has-[:checked]:ring-brand-700 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-700 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

export const radioClass = "mt-0.5 size-4 shrink-0 accent-brand-700 focus-visible:outline-none";

/** Inline field error with the alert icon (pair it with aria-describedby). */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="mt-1 flex items-start gap-1 text-sm text-danger">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 wrap-break-word">{children}</span>
    </p>
  );
}

/** One numbered checkout section ("1 Delivery method"); `id` is the stepper's anchor. */
export function CheckoutSection({
  id,
  index,
  title,
  aside,
  children,
}: {
  id: string;
  index: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const headingId = `${id}-title`;
  return (
    <section id={id} aria-labelledby={headingId} className="min-w-0 scroll-mt-28 rounded-md border border-border bg-surface p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-brand-foreground">
          {index}
        </span>
        <h2 id={headingId} className="min-w-0 flex-1 text-lg leading-tight font-bold wrap-break-word">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const NOTICE_TONES = {
  warning: { box: "border-yellow-300 bg-yellow-50 text-yellow-900", Icon: TriangleAlert },
  danger: { box: "border-danger/40 bg-red-50 text-red-800", Icon: CircleAlert },
  info: { box: "border-brand-200 bg-brand-50 text-brand-900", Icon: Info },
} as const;

/** Underlined text link inside a CheckoutNotice (inherits the notice colour, 40 px tap height). */
export const noticeLinkClass =
  "inline-flex min-h-10 items-center font-semibold underline hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

/**
 * Notice box with a title, optional description paragraphs, an optional
 * bullet list and an optional action (link/button).
 */
export function CheckoutNotice({
  tone,
  title,
  description,
  items,
  action,
  role = "status",
}: {
  tone: keyof typeof NOTICE_TONES;
  title: string;
  /** One paragraph, or several (each its own sentence, never concatenated). */
  description?: string | readonly string[];
  items?: readonly string[];
  action?: ReactNode;
  role?: "status" | "alert";
}) {
  const { box, Icon } = NOTICE_TONES[tone];
  const paragraphs = (description === undefined ? [] : typeof description === "string" ? [description] : description).filter((text) => text !== "");
  return (
    <div role={role} className={`flex min-w-0 gap-3 rounded-md border p-3 text-sm ${box}`}>
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold wrap-break-word">{title}</p>
        {paragraphs.map((paragraph, index) => (
          <p key={`${index}-${paragraph}`} className="mt-1 wrap-break-word">
            {paragraph}
          </p>
        ))}
        {items && items.length > 0 && (
          <ul className="mt-1 list-disc space-y-0.5 ps-5">
            {items.map((item, index) => (
              <li key={`${index}-${item}`} className="wrap-break-word">
                {item}
              </li>
            ))}
          </ul>
        )}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}
