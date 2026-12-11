import type { Metadata } from 'next';
import './globals.css';
import { Web3Provider } from './web3-provider';

export const metadata: Metadata = {
  title: 'Контур — документы под контролем',
  description: 'Прототип системы проверки целостности документов 1С',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ru"><body><Web3Provider>{children}</Web3Provider></body></html>;
}
