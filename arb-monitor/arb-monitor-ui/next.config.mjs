import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  output: 'standalone',
  // The UI imports shared types from ../shared-types/src (outside this folder).
  experimental: { externalDir: true },
  // Trace from this folder so the standalone bundle is flat (server.js at its top level), which is the
  // layout the server's pm2 config expects. Shared types are compiled into the bundle (externalDir),
  // not required at runtime, so nothing outside this folder needs tracing.
  outputFileTracingRoot: here,
  images: { unoptimized: true },
  // next/image is not used, so keep the platform-specific sharp binaries out of the bundle.
  outputFileTracingExcludes: {
    '*': ['**/node_modules/sharp/**', '**/node_modules/@img/**'],
  },
  eslint: { ignoreDuringBuilds: true },
  async redirects() {
    return [
      { source: '/dashboard/quotes', destination: '/market', permanent: true },
      { source: '/system/settings', destination: '/settings', permanent: true },
    ];
  },
};
