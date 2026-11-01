/**
 * Auth.js endpoints under /api/auth/* (session, csrf, providers, signin,
 * callback/otp, callback/google, signout). Outside the middleware matcher, so
 * next-intl never touches them.
 */
import { handlers } from "@/auth";

export const { GET, POST } = handlers;
