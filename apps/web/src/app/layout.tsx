import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { RecoveryCodeDialog } from '@/components/NameGate';
import { ToastProvider } from '@/components/ui/toast';
import { IdentityProvider } from '@/lib/identity';
import './globals.css';

const sans = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: 'PokerRoom',
  description: 'Private Texas Hold’em with friends. Open a link, take a seat.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0b0c0e',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${sans.variable} ${mono.variable}`}>
      <body className="min-h-dvh font-sans">
        <IdentityProvider>
          <ToastProvider>
            {children}
            <RecoveryCodeDialog />
          </ToastProvider>
        </IdentityProvider>
      </body>
    </html>
  );
}
