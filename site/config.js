// Settings for the product site. Edit these when you host it; nothing else needs a build.
window.AISS_CONFIG = {
  // "Try it" box. Leave apiBase empty to search the sample catalogue in the visitor's browser.
  // Set both to run searches on a live AI Store Search service instead, e.g.
  //   apiBase: "https://search.example.com", publicKey: "pk_..."
  // (the service must allow this site's address in STORESEARCH_CORS_ORIGINS).
  apiBase: "",
  publicKey: "",
  currency: "PKR",

  // Where "Ask for API keys" requests go:
  //   "preview"  nothing is sent; the visitor is told so (default, safe for previews)
  //   "netlify"  Netlify Forms collects them (works when the site is hosted on Netlify)
  //   "endpoint" POST as JSON to requestEndpoint (e.g. a Formspree form or your own API)
  formMode: "preview",
  requestEndpoint: "",

  // Shown under the form so visitors can reach you another way. Leave empty to show nothing.
  contactNote: "",
};
