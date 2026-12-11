import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['pino'],
  webpack: config => {
    config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false };
    // Native mobile storage is optional; this app uses the injected browser wallet.
    config.resolve.alias = { ...config.resolve.alias, '@react-native-async-storage/async-storage': false };
    config.externals.push('pino-pretty', 'lokijs', 'encoding');
    return config;
  },
};
export default config;
