'use client';

import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { injected } from '@wagmi/core';
import { hardhat } from 'wagmi/chains';
import { RainbowKitProvider, darkTheme } from '@rainbow-me/rainbowkit';
import '@rainbow-me/rainbowkit/styles.css';

const config = createConfig({ chains: [hardhat], connectors: [injected({ target: 'metaMask' })], transports: { [hardhat.id]: http('http://127.0.0.1:8545') }, ssr: true, multiInjectedProviderDiscovery: true });

export function Web3Provider({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  return <WagmiProvider config={config}><QueryClientProvider client={queryClient}><RainbowKitProvider locale="ru-RU" theme={darkTheme({ accentColor: '#ffe900', accentColorForeground: '#202109', borderRadius: 'medium' })}>{children}</RainbowKitProvider></QueryClientProvider></WagmiProvider>;
}
