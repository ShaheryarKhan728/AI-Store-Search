#!/bin/sh
# Rebuilds vendor/ and fonts/ from the packages in package.json. Run from site/ after `npm install`.
set -e
npx esbuild tools/vendor-three.js --bundle --format=esm --minify --legal-comments=eof --outfile=vendor/three.js
npx esbuild node_modules/stemmer/index.js --bundle --format=esm --minify --legal-comments=eof --outfile=vendor/stemmer.js
cp node_modules/gsap/dist/gsap.min.js node_modules/gsap/dist/ScrollTrigger.min.js vendor/
F=node_modules/@fontsource
cp $F/shrikhand/files/shrikhand-latin-400-normal.woff2 \
   $F/sometype-mono/files/sometype-mono-latin-400-normal.woff2 \
   $F/sometype-mono/files/sometype-mono-latin-500-normal.woff2 \
   $F/gulzar/files/gulzar-arabic-400-normal.woff2 \
   node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2 \
   node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-italic.woff2 fonts/
echo "vendor/ and fonts/ rebuilt"
