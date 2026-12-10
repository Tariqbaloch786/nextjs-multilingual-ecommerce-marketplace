"use client";

import { ErrorBoundaryView } from "@/components/errors/ErrorBoundaryView";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** Error boundary for storefront pages: rendered inside the shop chrome (header, footer, tab bar). */
export default function ShopError({ error, reset }: Props) {
  return <ErrorBoundaryView error={error} reset={reset} />;
}
