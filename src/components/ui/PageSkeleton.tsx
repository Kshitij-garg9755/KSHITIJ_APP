export function PageSkeleton() {
  return (
    <main className="mx-auto min-h-screen max-w-[960px] animate-pulse px-4 py-8 md:px-8" aria-label="Loading page" role="status">
      <div className="mb-7 h-8 w-40 rounded-lg bg-elevated" />
      <div className="mb-5 h-12 rounded-2xl bg-surface" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => <div key={index} className="aspect-square rounded-[20px] bg-surface" />)}
      </div>
      <span className="sr-only">Loading KSHITIJ page…</span>
    </main>
  );
}
