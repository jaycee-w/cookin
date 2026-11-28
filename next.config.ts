import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';
import type { NextConfig } from 'next';

export default function config(phase: string): NextConfig {
  return {
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-local' : '.next',
    poweredByHeader: false,
    agentRules: false,
    devIndicators: false,
    webpack(config, { isServer }) {
      // Charts render in the browser using canvas. Vega's Node canvas package is optional.
      if (isServer) config.resolve.alias = { ...config.resolve.alias, canvas: false };
      return config;
    },
    serverExternalPackages: ['pg', 'jsdom', '@netlify/database', '@netlify/async-workloads'],
  };
}
