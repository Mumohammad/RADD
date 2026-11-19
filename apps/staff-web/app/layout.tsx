import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'رضا — مهام الفريق',
  description: 'تطبيق الويب للفنيين: المهام، قائمة التحقق، وحالة التنفيذ',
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
