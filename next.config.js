const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    outputFileTracingIncludes: {
      '/api/v1/*/bills/{read,scan}': [
        './node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz',
        // The OCR thread loads modules outside Next's server bundle.
        './node_modules/tesseract.js/src/**/*',
        './node_modules/tesseract.js-core/*',
        './node_modules/{bmp-js,is-electron,is-url,node-fetch,regenerator-runtime,wasm-feature-detect,whatwg-url,tr46,webidl-conversions}/**/*',
      ],
    },
  },
  images: {
    imageSizes: [16, 32, 48, 64, 96, 128, 192, 256, 320, 384, 480, 576],
    remotePatterns: [
      { protocol: 'https', hostname: 'pondfish-cdn.sprojectxx.workers.dev', pathname: '/**' },
      {
        protocol: 'https',
        hostname: '*.supabase.co',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: '*.workers.dev',
        pathname: '/**',
      },
    ],
  },
};

module.exports = (phase) => ({
  ...nextConfig,
  // A production build must not replace the chunks used by a running dev server.
  ...(phase === PHASE_DEVELOPMENT_SERVER ? { distDir: '.next-dev' } : {}),
});
