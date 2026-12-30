import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[480px] flex-col justify-center px-6">
      <h1 className="font-display text-3xl font-semibold">Nothing here</h1>
      <p className="mt-2 text-muted">That page does not exist. Home is where the balances are.</p>
      <Link href="/" className="btn-primary mt-6 self-start">
        Go home
      </Link>
    </main>
  );
}
