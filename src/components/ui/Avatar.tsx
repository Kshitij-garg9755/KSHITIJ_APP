import { cn } from "@/utils/cn";

type AvatarProps = {
  src: string;
  alt: string;
  size?: "sm" | "md" | "lg" | "xl";
  ring?: boolean;
  online?: boolean;
  className?: string;
  imageClassName?: string;
};

const sizes = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-16 w-16",
  xl: "h-32 w-32",
};

export function Avatar({ src, alt, size = "md", ring, online, className, imageClassName }: AvatarProps) {
  return (
    <div className={cn("relative shrink-0", className)}>
      <div className={cn("overflow-hidden rounded-full p-[2px]", ring && "bg-gradient-to-br from-primary via-secondary to-amber-400")}>
        <img src={src} alt={alt} loading="lazy" decoding="async" className={cn("rounded-full object-cover", sizes[size], ring && "border-2 border-canvas", imageClassName)} />
      </div>
      {online && (
        <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-[2px] border-canvas bg-emerald-400" aria-label="Online" />
      )}
    </div>
  );
}
