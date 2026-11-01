"use client";

import { SessionProvider } from "next-auth/react";
import type { ReactNode } from "react";

/**
 * Client session context (next-auth `SessionProvider`). No session is passed
 * from the server on purpose: the root layout must not call `auth()`, so it
 * and the homepage stay static (ISR). The provider fetches
 * /api/auth/session after mount; until then `useSession().status` is "loading".
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  return <SessionProvider refetchOnWindowFocus>{children}</SessionProvider>;
}
