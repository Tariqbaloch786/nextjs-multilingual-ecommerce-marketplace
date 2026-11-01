import { Star } from "lucide-react";

type Props = {
  rating: number;
  size?: "sm" | "md" | "lg";
  className?: string;
};

const SIZES = { sm: "size-3.5", md: "size-4", lg: "size-6" } as const;

/** Five stars filled proportionally to `rating` (decorative; callers provide the accessible text). */
export function Stars({ rating, size = "md", className = "" }: Props) {
  return (
    <span aria-hidden="true" className={`inline-flex gap-0.5 ${className}`}>
      {[1, 2, 3, 4, 5].map((index) => {
        const fill = Math.max(0, Math.min(1, rating - (index - 1)));
        return (
          <span key={index} className={`relative ${SIZES[size]}`}>
            <Star className={`absolute inset-0 ${SIZES[size]} text-border`} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: `${fill * 100}%` }}>
              <Star className={`${SIZES[size]} fill-yellow-400 text-yellow-400`} />
            </span>
          </span>
        );
      })}
    </span>
  );
}
