// Test double for next/cache outside the Next.js runtime (vitest.config.mts aliases it).
// unstable_cache is a pass-through; revalidations are recorded so tests can assert them.
export const revalidations: string[] = [];

export function revalidatePath(path: string, type?: string): void {
  revalidations.push(`${path}:${type ?? ""}`);
}

export function revalidateTag(tag: string): void {
  revalidations.push(`tag:${tag}`);
}

export function unstable_cache<T extends (...args: never[]) => unknown>(fn: T): T {
  return fn;
}

export function unstable_noStore(): void {}
