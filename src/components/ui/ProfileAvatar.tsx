import { cn } from "@/utils/cn";

type ProfileAvatarProps = {
  name: string;
  avatarUrl?: string | null;
  size?: "sm" | "md" | "lg" | "xl";
  ring?: boolean;
  className?: string;
};

const sizes = {
  sm: "h-9 w-9 text-xs",
  md: "h-11 w-11 text-sm",
  lg: "h-16 w-16 text-xl",
  xl: "h-28 w-28 text-4xl",
};

export function ProfileAvatar({ name, avatarUrl, size = "md", ring = false, className }: ProfileAvatarProps) {
  const initial = name.trim().charAt(0).toUpperCase() || "U";
  return (
    <span className={cn("grid shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15 font-extrabold text-primary", sizes[size], ring && "bg-gradient-to-br from-primary via-secondary to-amber-400 p-[2px]", className)}>
      {avatarUrl ? (
        <img src={avatarUrl} alt={`${name} profile`} loading="lazy" decoding="async" className={cn("h-full w-full rounded-full object-cover", ring && "border-2 border-canvas")} />
      ) : (
        <span className={cn("grid h-full w-full place-items-center rounded-full", ring && "border-2 border-canvas bg-surface")}>{initial}</span>
      )}
    </span>
  );
}
