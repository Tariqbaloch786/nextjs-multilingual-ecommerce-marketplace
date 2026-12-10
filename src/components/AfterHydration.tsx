"use client";

import type { ReactNode } from "react";
import { useHydrated } from "@/hooks/useHydrated";

/**
 * Renders its children only after hydration (nothing in the server HTML). For images
 * below the first screen that the browser would otherwise start next to the page's main
 * image: lazy images inside the lazy-load distance (or in a horizontal scroller) are all
 * fetched at once.
 */
export function AfterHydration({ children }: { children: ReactNode }) {
  return useHydrated() ? children : null;
}
