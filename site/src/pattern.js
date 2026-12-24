// Block-print artwork for each demo product, drawn in code.
// The demo catalogue has no photos yet, so every product gets a textile swatch in its own colour, with a motif
// from South Asian block printing chosen by its kind of product. Real product photos replace these in a live store.

export const DYES = {
  black: ["#1d1a1f", "#e9e1d6"], white: ["#f6f1ea", "#2a2530"], grey: ["#8d8a93", "#f1eef4"], silver: ["#c9c8d1", "#3a3542"],
  gold: ["#d5a536", "#4a2a10"], red: ["#c4252f", "#f6d9b8"], maroon: ["#6e1a2c", "#e7b86a"], pink: ["#ef8fb0", "#5a1030"],
  orange: ["#d8632a", "#fde4c8"], yellow: ["#e8b92f", "#2f3a7a"], green: ["#3f8f5a", "#f2f0d0"], teal: ["#1f7d7a", "#f4e3c2"],
  turquoise: ["#2fb7b0", "#173248"], blue: ["#2f5ea8", "#f2e6cf"], navy: ["#1c2a55", "#d9b25c"], purple: ["#8a6bc2", "#f8eef9"],
  brown: ["#7b4a2c", "#efd9b5"], beige: ["#d6bf98", "#4b3420"], cream: ["#efe3c9", "#7a3a2a"], peach: ["#f2b394", "#6a2c3a"],
  multicolor: ["#e2306e", "#ffe14d"], copper: ["#b0643a", "#fbe6d2"], bronze: ["#8c6a36", "#f7e8c8"], natural: ["#d9c7a6", "#3b2a1a"],
};

const MOTIF_FOR = {
  "Lawn Suits": "phool", "Kurtas": "ajrak", "Shawls": "jaali", "Bridal Wear": "buta", "Formal Wear": "buta",
  "Men Kurtas": "leheriya", "Men Shalwar Kameez": "stripe", "Waistcoats": "stripe", "Sherwanis": "buta", "Caps": "bandhani",
  "Kanduras": "jaali", "Abayas": "leheriya", "Kaftans": "phool", "Khussas": "bandhani", "Chappals": "stripe",
  "Sandals": "stripe", "Jewellery": "bandhani", "Bags": "ajrak", "Kids Wear": "phool", "Scarves": "jaali",
  "Dupattas": "bandhani", "Winter Suits": "ajrak", "Home": "jaali",
};

function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

const MOTIFS = {
  phool: (fg, s) => `<g fill="${fg}">${[0, 60, 120, 180, 240, 300].map((a) =>
    `<ellipse cx="0" cy="-${s * 0.26}" rx="${s * 0.11}" ry="${s * 0.2}" transform="rotate(${a})"/>`).join("")}
    <circle r="${s * 0.09}" fill="${fg}" opacity=".55"/></g>`,
  ajrak: (fg, s) => `<g fill="none" stroke="${fg}" stroke-width="${s * 0.05}">
    <rect x="${-s * 0.3}" y="${-s * 0.3}" width="${s * 0.6}" height="${s * 0.6}"/>
    <rect x="${-s * 0.3}" y="${-s * 0.3}" width="${s * 0.6}" height="${s * 0.6}" transform="rotate(45)"/></g>
    <circle r="${s * 0.08}" fill="${fg}"/>`,
  jaali: (fg, s) => `<g fill="none" stroke="${fg}" stroke-width="${s * 0.045}">
    <path d="M${-s / 2} 0 Q0 ${-s / 2} ${s / 2} 0 Q0 ${s / 2} ${-s / 2} 0Z"/><circle r="${s * 0.1}"/></g>`,
  buta: (fg, s) => `<path fill="${fg}" d="M0 ${s * 0.36} C ${-s * 0.34} ${s * 0.3} ${-s * 0.34} ${-s * 0.12} ${-s * 0.06} ${-s * 0.24}
    C ${s * 0.1} ${-s * 0.3} ${s * 0.22} ${-s * 0.42} ${s * 0.12} ${-s * 0.5} C ${s * 0.36} ${-s * 0.38} ${s * 0.34} ${s * 0.22} 0 ${s * 0.36}Z"/>
    <circle cx="${-s * 0.04}" cy="${s * 0.06}" r="${s * 0.08}" fill="none" stroke="${fg}" stroke-width="${s * 0.03}" opacity=".6"/>`,
  bandhani: (fg, s) => `<g fill="${fg}">${[[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]].map(([x, y]) =>
    `<circle cx="${x * s * 0.22}" cy="${y * s * 0.22}" r="${s * 0.07}"/>`).join("")}</g>`,
  leheriya: null,
  stripe: null,
};

// An SVG swatch (string) for a product: background in its dye, motif repeated on an offset grid.
export function swatchSVG(p, w = 300, h = 400) {
  const color = (p.colors && p.colors[0]) || "natural";
  const [bg, fg] = DYES[color] || DYES.natural;
  const motif = MOTIF_FOR[p.product_class] || "phool";
  const hv = hash(p.id);
  const cell = 52 + (hv % 4) * 10;
  const rot = (hv >> 3) % 2 ? 0 : 45;
  let body = "";
  if (motif === "leheriya") {
    for (let i = -h; i < w + h; i += cell / 2.2)
      body += `<path d="M${i} 0 q ${cell / 4} ${cell / 4} 0 ${cell / 2} t 0 ${cell / 2}" transform="skewX(-30)" fill="none" stroke="${fg}" stroke-width="${cell / 9}" opacity="${i % 2 ? 1 : 0.55}"/>`;
    body = `<g transform="translate(0,0)">${Array.from({ length: Math.ceil(h / cell) + 1 }, (_, r) =>
      `<g transform="translate(0,${r * cell})">${body}</g>`).join("")}</g>`;
  } else if (motif === "stripe") {
    for (let x = 0, k = 0; x < w + h; x += cell / 3, k++)
      body += `<rect x="${x}" y="${-h}" width="${k % 3 === 0 ? cell / 7 : cell / 18}" height="${h * 3}" fill="${fg}" opacity="${k % 3 === 0 ? 0.9 : 0.45}"/>`;
    body = `<g transform="rotate(${rot ? 0 : 12} ${w / 2} ${h / 2})">${body}</g>`;
  } else {
    const draw = MOTIFS[motif];
    for (let r = -1, y = 0; y < h + cell; r++, y = r * cell * 0.86)
      for (let x = (r % 2 ? cell / 2 : 0) - cell; x < w + cell; x += cell)
        body += `<g transform="translate(${x},${y}) rotate(${rot})">${draw(fg, cell * 0.9)}</g>`;
  }
  // border band, like the pallu of a dupatta
  const band = `<rect x="0" y="${h - 54}" width="${w}" height="54" fill="${fg}"/><rect x="0" y="${h - 46}" width="${w}" height="3" fill="${bg}"/>` +
    Array.from({ length: Math.ceil(w / 18) }, (_, i) => `<circle cx="${i * 18 + 9}" cy="${h - 22}" r="4" fill="${bg}"/>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${body}${band}</svg>`;
}

export function swatchURL(p, w, h) {
  return URL.createObjectURL(new Blob([swatchSVG(p, w, h)], { type: "image/svg+xml" }));
}

export function swatchImage(p, w = 300, h = 400) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = swatchURL(p, w, h);
  });
}
