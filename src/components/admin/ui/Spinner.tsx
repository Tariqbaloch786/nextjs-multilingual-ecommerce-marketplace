import { Loader2 } from "lucide-react";

/** Decorative spinner (pair it with text or aria-busy on the busy element). */
export function Spinner({ className = "size-4" }: { className?: string }) {
  return <Loader2 aria-hidden="true" className={`${className} animate-spin motion-reduce:animate-none`} />;
}
