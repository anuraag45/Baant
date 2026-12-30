'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col justify-center px-6">
      <h1 className="font-display text-3xl font-semibold">That did not load</h1>
      <p className="mt-2 text-muted">
        Your data is safe on this phone. Try again, and if it keeps happening, reload the app.
      </p>
      <button type="button" className="btn-primary mt-6 self-start" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
