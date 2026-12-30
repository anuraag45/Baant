import type { Metadata } from 'next';
import { JoinScreen } from '@/components/JoinScreen';

export const metadata: Metadata = { title: 'Join your household', robots: { index: false } };

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <JoinScreen token={token} />;
}
