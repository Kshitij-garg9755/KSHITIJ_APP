import { cn } from "@/utils/cn";

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)} aria-label="KSHITIJ">
      <img src="/kshitij-mark.png" alt="" className="h-9 w-9 shrink-0 rounded-[12px] object-cover soft-shadow" />
      {!compact && <span className="text-[15px] font-extrabold tracking-[0.16em]">KSHITIJ</span>}
    </div>
  );
}
