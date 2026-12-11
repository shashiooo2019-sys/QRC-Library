import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'QRC Navigator',
  description:
    'Mobile-first aviation quick-reference card browser with local offline PDF and image viewing.',
  openGraph: {
    title: 'QRC Navigator',
    description:
      'Mobile-first aviation quick-reference card browser with local offline PDF and image viewing.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'QRC Navigator',
    description:
      'Mobile-first aviation quick-reference card browser with local offline PDF and image viewing.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#0B1E3D',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        suppressHydrationWarning
        className="font-sans bg-[#F7F8FA] text-slate-900 antialiased selection:bg-[#0B1E3D] selection:text-white"
      >
        {children}
      </body>
    </html>
  );
}
