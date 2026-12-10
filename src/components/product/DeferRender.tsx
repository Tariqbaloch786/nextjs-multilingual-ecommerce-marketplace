import type { ReactNode } from "react";

/**
 * Placeholder heights while a block is skipped (`contain-intrinsic-size: auto <h>`: once the
 * block has rendered, the browser remembers its real height instead).
 */
const ESTIMATES = {
  section: "[contain-intrinsic-size:auto_1000px]",
  grid: "[contain-intrinsic-size:auto_1400px]",
} as const;

/**
 * Below-the-fold content: `content-visibility: auto` lets the browser skip style, layout
 * and paint of the block — and fetching its lazy images and the fonts of its text — until
 * it comes near the viewport. The content stays in the DOM (find in page, screen readers,
 * fragment links render it on demand). Paint containment clips at the box, so the inner
 * box reaches 4px beyond its content (`-m-1 p-1`, net zero) for the focus rings
 * (2px outline + 2px offset); content that bleeds further (`-mx-4` strips) must not be
 * wrapped. The outer box (`flow-root`: the inner margins neither collapse through it nor
 * replace the parent's `space-y-*` margins) keeps the surrounding spacing exactly as
 * without the wrapper. Do not wrap content that can be empty (the placeholder height would
 * show as a gap) or anything above the fold.
 */
export function DeferRender({ children, estimate = "section" }: { children: ReactNode; estimate?: keyof typeof ESTIMATES }) {
  return (
    <div className="flow-root">
      <div className={`-m-1 p-1 [content-visibility:auto] ${ESTIMATES[estimate]}`}>{children}</div>
    </div>
  );
}
