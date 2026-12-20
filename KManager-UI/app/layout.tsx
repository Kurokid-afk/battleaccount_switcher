import type {Metadata} from 'next';
import './globals.css';
import './windows.css';
import './launcher.css';
export const metadata: Metadata = {
  title: 'KManager',
  description: '你的高级极简战网账号管理器',
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body suppressHydrationWarning className="antialiased overflow-hidden">
        {children}
      </body>
    </html>
  );
}
