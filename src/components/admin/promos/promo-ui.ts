/**
 * Presentation helpers shared by the promo codes table and editor (client-safe).
 */
import type { PromoStatus } from "@/components/admin/promos/promo-schema";
import type { BadgeTone } from "@/components/admin/ui/StatusBadge";

/** Badge colour per computed status (the label carries the meaning). */
export const PROMO_STATUS_TONE: Record<PromoStatus, BadgeTone> = {
  active: "success",
  scheduled: "info",
  expired: "neutral",
  exhausted: "warning",
  inactive: "neutral",
};
