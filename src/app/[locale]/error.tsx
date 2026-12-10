"use client";

import { ErrorBoundaryView } from "@/components/errors/ErrorBoundaryView";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

/**
 * Error boundary for everything under the root layout whose own layout failed
 * (the shop or admin layout itself), so it renders without site chrome. Pages
 * inside the storefront use (shop)/error.tsx, admin pages admin/error.tsx.
 */
export default function LocaleError({ error, reset }: Props) {
  return (
    <main>
      <ErrorBoundaryView error={error} reset={reset} variant="page" />
    </main>
  );
}
