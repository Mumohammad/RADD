import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'لوحة رضا | Buraidah Admin',
  description: 'لوحة تشغيل شركة رضا لخدمات المنازل في بريدة',
};

export const viewport: Viewport = {
  themeColor: '#0C3B2C',
  colorScheme: 'light',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
