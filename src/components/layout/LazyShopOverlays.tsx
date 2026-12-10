"use client";

import dynamic from "next/dynamic";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";
import { useCityStore } from "@/stores/city";
import { useUiStore } from "@/stores/ui";

const CityModal = dynamic(() => import("@/components/layout/CityModal").then((module) => module.CityModal), { ssr: false });
const MiniCartDrawer = dynamic(() => import("@/components/layout/MiniCartDrawer").then((module) => module.MiniCartDrawer), { ssr: false });

/** The city picker is downloaded the first time it opens, not on every page. */
export function LazyCityModal() {
  const open = useCityStore((state) => state.modalOpen);
  return useOpenedOnce(open) ? <CityModal /> : null;
}

/** The mini-cart drawer is downloaded the first time it opens, not on every page. */
export function LazyMiniCartDrawer() {
  const open = useUiStore((state) => state.miniCartOpen);
  return useOpenedOnce(open) ? <MiniCartDrawer /> : null;
}
