import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FlagGuard — Guarded Rollouts for Self-Hosted Flagsmith',
  description:
    'Open-source progressive delivery, telemetry correlation, and automatic rollback engine for self-hosted Flagsmith.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="light">
      <body className="min-h-screen bg-white text-[#1d1d1f] antialiased selection:bg-[#0071e3]/15 selection:text-[#1d1d1f]">
        {children}
      </body>
    </html>
  );
}
