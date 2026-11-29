# Logos

- `source/`: the original logo files, kept as the master copies (not served to browsers).
- `crest-print.png`, `ap-police-print.png`: print-size copies embedded in duty passport PDFs (`src/lib/duty-passport-pdf.ts`).
  These are lossless; the crest is resized to 300 px tall, which is more than enough for its 20 mm height at print quality.
- `public/logos/*.v1.webp`: screen copies (lossless WebP) used by the header and the passport preview. They are cached by
  browsers for a year (`next.config.js`), so when a logo changes, give the file a new version number (`v2`) and update
  the references.

To regenerate from `source/` (run from `web/`):

```
node -e "const s=require('sharp'),d='assets/logos/source/';(async()=>{
await s(d+'tirupati-district-police-crest.png').resize({height:300}).png({compressionLevel:9,adaptiveFiltering:true}).toFile('assets/logos/crest-print.png');
await s(d+'ap-police-logo.png').png({compressionLevel:9,adaptiveFiltering:true}).toFile('assets/logos/ap-police-print.png');
await s(d+'tirupati-district-police-crest.png').resize({height:228}).webp({lossless:true,effort:6}).toFile('public/logos/tirupati-crest.v1.webp');
await s(d+'ap-police-logo.png').webp({lossless:true,effort:6}).toFile('public/logos/ap-police.v1.webp');})()"
```
