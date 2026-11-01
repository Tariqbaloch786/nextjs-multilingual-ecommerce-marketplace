import { UserRound } from "lucide-react";

/** Round initials avatar (decorative: the name is always shown next to it). Server- and client-safe. */
export function AccountAvatar({ initials, className = "" }: { initials: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-12 shrink-0 items-center justify-center rounded-full bg-brand-100 text-base font-semibold text-brand-800 ${className}`}
    >
      {initials ?? <UserRound className="size-6" />}
    </span>
  );
}
