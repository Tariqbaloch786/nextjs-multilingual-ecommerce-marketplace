"use client";

import dynamic from "next/dynamic";
import { useOpenedOnce } from "@/hooks/useOpenedOnce";
import { useAuthModalStore } from "@/stores/auth-modal";

const LoginModal = dynamic(() => import("@/components/auth/LoginModal").then((module) => module.LoginModal), { ssr: false });

/** The login dialog (and its form, code input and validation) is downloaded the first time it opens, not on every page. */
export function LazyLoginModal() {
  const open = useAuthModalStore((state) => state.isOpen);
  return useOpenedOnce(open) ? <LoginModal /> : null;
}
