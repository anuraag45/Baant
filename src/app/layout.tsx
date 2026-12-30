import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Baant',
  description: 'Shared money for flatmates and friend groups. Split, track and settle on UPI.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="mx-auto min-h-screen max-w-[480px] bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
