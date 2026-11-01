import { SessionContext } from "next-auth/react";
import { useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "@/i18n/navigation";

/**
 * Re-reads the session after a server action changed the user (the action
 * already re-issued the JWT with `unstable_update`), so client components
 * that show the name / email (header menu) update, then refreshes the server
 * components of the current page. Works without a SessionProvider too.
 */
export function useRefreshSession(): () => Promise<void> {
  const session = useContext(SessionContext);
  const router = useRouter();
  return useCallback(async () => {
    try {
      await session?.update();
    } catch (error) {
      console.error("[account] session refresh failed", error);
    }
    router.refresh();
  }, [session, router]);
}

/** Whole seconds left until `deadline` (epoch ms), ticking once a second; 0 when null or passed. */
export function useSecondsLeft(deadline: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= deadline) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadline]);

  return deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000));
}
