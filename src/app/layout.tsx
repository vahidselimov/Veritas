import type { Metadata } from 'next';
import 'driver.js/dist/driver.css';
import './globals.css';
import { LanguageProvider } from '@/lib/i18n';

export const metadata: Metadata = {
  title: 'VERITAS: answers from your documents, with sources',
  description:
    'Upload PDFs and text files, ask questions, and open the exact passage behind every answer.',
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    shortcut: '/icon.svg',
    apple: '/icon.svg',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="bg-obsidian text-textPrimary font-sans antialiased h-screen overflow-hidden flex flex-col">
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
