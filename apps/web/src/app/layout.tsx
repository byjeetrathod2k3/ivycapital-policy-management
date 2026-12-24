import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import './globals.css';
import { AppProviders } from './providers';

const inter = Inter({ subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  title: 'Ivy Capital — Insurance Business Operating System',
  description:
    'Enterprise Insurance CRM, ERP, Telecalling, Policy Administration, Renewal Automation, Claims & Financial Operations for Ivy Capital.',
  icons: {
    icon: '/brand/logo.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={`${inter.className} pb-[env(safe-area-inset-bottom)]`}>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
