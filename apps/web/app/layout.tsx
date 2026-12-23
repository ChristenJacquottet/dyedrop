import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { title: 'Dyedrop', description: 'Film it once. Drop it in every color.' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: 'system-ui, sans-serif',
          margin: '3rem',
          color: '#202124',
          background: '#f7f7f6',
        }}
      >
        {children}
      </body>
    </html>
  );
}
