"use client";

import { useRef, type ComponentProps } from "react";
import { Link, useRouter } from "@/i18n/navigation";

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string };

/**
 * A Link that is on screen on every page (logo, header actions, mobile tab bar).
 * Viewport prefetching would fetch those pages' payloads during every page load,
 * competing with the page's own main image; this one prefetches on the first
 * hover, touch or keyboard focus instead, which still comes before the click.
 */
export function IntentLink({ href, onPointerEnter, onTouchStart, onFocus, ...props }: Props) {
  const router = useRouter();
  const prefetched = useRef(false);
  const prefetch = () => {
    if (prefetched.current) return;
    prefetched.current = true;
    router.prefetch(href);
  };

  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onPointerEnter={(event) => {
        prefetch();
        onPointerEnter?.(event);
      }}
      onTouchStart={(event) => {
        prefetch();
        onTouchStart?.(event);
      }}
      onFocus={(event) => {
        prefetch();
        onFocus?.(event);
      }}
    />
  );
}
