/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  images: {
    unoptimized: true,
  },
  // The Telugu font used to print non-Latin text on duty passports (read at runtime by src/lib/pdf-unicode-text.ts).
  outputFileTracingIncludes: {
    '/api/deployment/instructions/**': ['./fonts/**/*'],
  },
};

module.exports = nextConfig;
