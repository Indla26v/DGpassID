/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  images: {
    unoptimized: true,
  },
  // pdf.js reads uploaded scheme PDFs (src/lib/scheme-import/document-rows.ts); it runs from node_modules unbundled.
  serverExternalPackages: ['pdfjs-dist'],
  // The Telugu font used to print non-Latin text on duty passports (read at runtime by src/lib/pdf-unicode-text.ts).
  // The duty passport logos are read the same way (src/lib/duty-passport-pdf.ts).
  outputFileTracingIncludes: {
    '/api/deployment/instructions/**': ['./fonts/**/*', './assets/logos/*.png'],
    // pdf.js runs unbundled from node_modules: its package.json is needed to resolve it at run time.
    '/api/projects/**': ['./node_modules/pdfjs-dist/package.json', './node_modules/pdfjs-dist/legacy/build/pdf.mjs', './node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs'],
  },
  // Logo files carry a version in their name (…v1.webp); a changed logo gets a new name, so browsers may keep them.
  async headers() {
    return [{
      source: '/logos/:file*',
      headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
    }];
  },
};

module.exports = nextConfig;
