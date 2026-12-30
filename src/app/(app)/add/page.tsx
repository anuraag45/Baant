'use client';

import { useRouter } from 'next/navigation';
import { ExpenseComposer } from '@/components/ExpenseComposer';
import { PageHeader } from '@/components/PageHeader';

export default function AddPage() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="Add expense" back="/" />
      <ExpenseComposer onDone={() => router.push('/')} />
    </>
  );
}
