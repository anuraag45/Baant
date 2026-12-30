export function ScreenSkeleton() {
  return (
    <div role="status" aria-label="Loading your ledger" className="space-y-4">
      <div className="skeleton h-5 w-1/3" />
      <div className="skeleton h-44 w-full !rounded-card" />
      <div className="skeleton h-16 w-full" />
      <div className="skeleton h-16 w-full" />
      <div className="skeleton h-16 w-full" />
      <span className="sr-only">Loading</span>
    </div>
  );
}
