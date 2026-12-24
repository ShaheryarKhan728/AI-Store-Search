# AI Store Search product site

The landing page for AI Store Search: what it does, a "Try it" box, how to add it to a store, and a form to ask for API keys. It also has `reel.html`, a 1080×1920 page made for screen-recording Instagram reels.

It is plain HTML, CSS and JavaScript. There is no build step and no server code. Every library and font is in this folder, so the page makes no calls to other sites.

## Run it on your computer

```
cd site
python3 -m http.server 8765
```

Then open http://localhost:8765. Any static file server works. Opening `index.html` straight from disk does not, because browsers block the modules and the catalogue file there.

## What the "Try it" box searches

With no settings, it searches `data/catalog.csv`, 48 sample fashion products, right in the visitor's browser. `src/engine.js` is a JavaScript copy of the service's own steps:

- the rules reader from `storesearch/filters.py` (colours in English, Roman Urdu and Urdu, budgets like "5000 se kam", categories)
- keyword search shaped like the Postgres full-text search (same field weights)
- meaning search with the built-in offline embedder, exported from Python (`data/demo-index.json` and `data/demo-svd.bin`), so the vectors match the Python ones
- the same merge and colour and category boosts as the service defaults

It does not run the bge-m3 model or the reranker, so a live service will rank a little better than this demo.

To rebuild the sample index after you change `data/catalog.csv`, run this from the repository root with the service installed (`pip install -e .` and scikit-learn):

```
python site/tools/build_demo_index.py
```

### Use a live service instead

Set `apiBase` and `publicKey` in `config.js`. The box then calls `/v1/search` on your service with that public key, and hides the 3D view (the live API does not return vectors). The service must allow the site's address in `STORESEARCH_CORS_ORIGINS`.

## The key request form

`config.js` picks where requests go with `formMode`:

- `"preview"` (the default): nothing is sent, and the visitor is told so.
- `"netlify"`: Netlify Forms collects requests. This works only when the site is hosted on Netlify. Requests show in the Netlify dashboard, and Netlify can email you each one if you turn that on there.
- `"endpoint"`: the form posts JSON to `requestEndpoint`, for example a Formspree form address or your own API.

The form has a hidden honeypot field (`company_url`) to catch simple bots. `contactNote` adds a line under the form, such as a WhatsApp number or email.

## Hosting

Upload the `site` folder as it is.

- **Netlify:** drag the folder onto app.netlify.com/drop, or connect the repository and set the publish directory to `site`. Needed for `formMode: "netlify"`.
- **GitHub Pages:** publish from a branch with the `site` folder, or copy it to `docs/`.
- **Vercel or Cloudflare Pages:** set the output directory to `site`, with no build command.

## Recording reels

Open `reel.html` in a browser window sized 1080×1920 (or any tall window; the stage scales to fit) and screen-record it. It plays these beats and loops: an intro line, "kala lawn suit 5000 se kam", "سفید کرتا", "something warm for a winter wedding", "eid kurta for men under 10k", and an end card with the script tag. Add `#once` to the address to stop after one round.

## Photos

The product tiles are block-print patterns drawn in code (`src/pattern.js`), one motif per kind of garment. No photos are used yet. If photos are added, keep each one's source and licence next to it.

## Rebuilding the libraries and fonts

`vendor/` and `fonts/` are copied from npm packages. To refresh them:

```
cd site
npm install
npm run vendor
```

## Files

- `index.html`, `src/styles.css`, `src/main.js`: the landing page
- `reel.html`, `src/reel.css`, `src/reel.js`: the reel page
- `src/engine.js`: the in-browser search
- `src/field.js`: the 3D "meaning space" (Three.js)
- `src/pattern.js`: the block-print tiles
- `config.js`: settings
- `data/`: sample catalogue and its search index
- `tools/`: scripts that rebuild `data/` and `vendor/`

## Licences

- Three.js: MIT
- GSAP and ScrollTrigger: free to use under the GSAP standard licence (gsap.com/standard-license)
- stemmer: MIT
- Fonts, all SIL Open Font License 1.1: Shrikhand, Schibsted Grotesk, Sometype Mono, Gulzar
- The sample catalogue is made up for this demo.
