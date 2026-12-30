'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ExpenseComposer } from '@/components/ExpenseComposer';
import { PageHeader } from '@/components/PageHeader';

export default function AddPage() {
  const router = useRouter();
  return (
    <>
      <PageHeader
        title="Add expense"
        back="/"
        actions={
          <Link href="/import" className="btn-text">
            Import statement
          </Link>
        }
      />
      <ExpenseComposer onDone={() => router.push('/')} />
    </>
  );
}
