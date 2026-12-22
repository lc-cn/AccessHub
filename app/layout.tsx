import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { WorkspaceDataProvider } from '@/components/access-hub/workspace-data'
import { themeScript } from '@/components/shell/theme'
import './globals.css'

export const metadata: Metadata = {
  title: 'AccessHub · API 权限控制台',
  description: '管理 GitHub 用户身份、API 访问策略与兑换权益',
  icons: {
    icon: [
      {
        url: '/icon-light-32x32.png',
        media: '(prefers-color-scheme: light)',
      },
      {
        url: '/icon-dark-32x32.png',
        media: '(prefers-color-scheme: dark)',
      },
      {
        url: '/icon.svg',
        type: 'image/svg+xml',
      },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2f6f3' },
    { media: '(prefers-color-scheme: dark)', color: '#0c1512' },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="antialiased">
        <script dangerouslySetInnerHTML={{ __html: themeScript }}/>
        <WorkspaceDataProvider>{children}</WorkspaceDataProvider>
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
