import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BoneAI — Simap AI Auto-Reply Dashboard',
  description: 'Điều khiển bot AI Gemini trả lời tin nhắn tự động trên Simap (mmlabs.online)',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
