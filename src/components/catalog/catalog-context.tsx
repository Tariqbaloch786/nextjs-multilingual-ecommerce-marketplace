"use client";

import { useQueryStates } from "nuqs";
import { createContext, useCallback, useContext, useMemo, useTransition, type ReactNode, type TransitionStartFunction } from "react";
import type { LocaleCode } from "@/config/site";
import { catalogParsers, clearedFilters, type CatalogParams } from "@/lib/catalog-params";
import type { CatalogFacets } from "@/lib/i18n-db";

export interface CatalogContextValue {
  locale: LocaleCode;
  /** Facets of the scope; `price` bounds are USD (show them with useMoney / price-scale.ts). */
  facets: CatalogFacets;
  /** Whether the page is a search (enables "relevance" sorting). */
  hasQuery: boolean;
  isPending: boolean;
  startTransition: TransitionStartFunction;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);

export function CatalogProvider({
  value,
  children,
}: {
  value: Omit<CatalogContextValue, "isPending" | "startTransition">;
  children: ReactNode;
}) {
  const [isPending, startTransition] = useTransition();
  const merged = useMemo(() => ({ ...value, isPending, startTransition }), [value, isPending]);
  return <CatalogContext.Provider value={merged}>{children}</CatalogContext.Provider>;
}

export function useCatalog(): CatalogContextValue {
  const context = useContext(CatalogContext);
  if (!context) throw new Error("useCatalog must be used inside CatalogProvider");
  return context;
}

/**
 * URL-backed filter/sort state (nuqs). Updates are non-shallow so the server
 * re-renders the listing, wrapped in the shared transition for pending UI.
 */
export function useCatalogParams() {
  const { startTransition } = useCatalog();
  const [params, setParams] = useQueryStates(catalogParsers, {
    shallow: false,
    history: "push",
    clearOnDefault: true,
    scroll: false,
    startTransition,
  });

  /** Changes filters and resets the page. */
  const update = useCallback(
    (partial: Partial<CatalogParams>) => {
      void setParams({ ...partial, page: 1 });
    },
    [setParams],
  );

  const resetFilters = useCallback(() => {
    void setParams(clearedFilters());
  }, [setParams]);

  return { params, update, resetFilters, setParams };
}
