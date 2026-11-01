import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";

type Props = {
  id: string;
  title: string;
  seeAllHref?: string;
  seeAllLabel?: string;
};

export function SectionHeader({ id, title, seeAllHref, seeAllLabel }: Props) {
  return (
    <div className="mb-4 flex items-baseline justify-between gap-4">
      <h2 id={id} className="text-xl font-bold tracking-tight md:text-2xl">
        {title}
      </h2>
      {seeAllHref && seeAllLabel && (
        <Link
          href={seeAllHref}
          className="inline-flex shrink-0 items-center gap-0.5 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {seeAllLabel}
          <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
        </Link>
      )}
    </div>
  );
}
