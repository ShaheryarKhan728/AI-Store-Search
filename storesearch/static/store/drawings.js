// Room Tone: a line drawing for every product.
//
// WANDS has no product photos, so each product gets a two-colour drawing in the style of a
// risograph print: a flat colour block printed slightly off register under blue line work.
// The family (sofa, bed, jar, tile...) comes from the product's class, category and title;
// proportions come from its listed width and height; small details (legs, arms, patterns)
// come from a hash of its id, so the same product always gets the same drawing.

const W = 240, H = 180, FLOOR = 152;

const SWATCH = {
  black: "#2b2b2e", white: "#f4f1ea", grey: "#a7a9ac", silver: "#c3c6cb", gold: "#e2b24a", red: "#e4483b",
  maroon: "#8c2f39", pink: "#f4a6b8", orange: "#ff6a2b", yellow: "#f6cf3f", green: "#4fa36b", teal: "#2f9c95",
  turquoise: "#3fc1c0", blue: "#3d6fd6", navy: "#25356e", purple: "#8a6bc4", brown: "#9a6a43", beige: "#d9c4a0",
  cream: "#efe3c6", peach: "#f7b98f", multicolor: "#ff6a2b", copper: "#c9733f", bronze: "#a5793d", natural: "#d6b98c",
};
const HOUSE = ["#ff6a2b", "#f4a6b8", "#8fd3b6", "#f6cf3f", "#a9c1ff"];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(seed) {
  let a = seed || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const f = (n) => Math.round(n * 10) / 10;

function rr(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  return `M${f(x + r)} ${f(y)}H${f(x + w - r)}Q${f(x + w)} ${f(y)} ${f(x + w)} ${f(y + r)}V${f(y + h - r)}Q${f(x + w)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)}H${f(x + r)}Q${f(x)} ${f(y + h)} ${f(x)} ${f(y + h - r)}V${f(y + r)}Q${f(x)} ${f(y)} ${f(x + r)} ${f(y)}Z`;
}
const line = (x1, y1, x2, y2) => `M${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}`;
const ell = (cx, cy, rx, ry) => `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
const poly = (pts) => "M" + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join("L") + "Z";

/** Which drawing a product gets. Order matters: the first match wins. */
const FAMILIES = [
  ["outdoorset", /conversation set|patio set|dining set|bistro set|seating group|lounge set|sectional set/],
  ["mattress", /mattress|topper/],
  ["bedding", /bedding|duvet|comforter|quilt|sheet set|bedspread|coverlet|blanket|throw\b/],
  ["sofa", /sofa|sectional|loveseat|futon|settee|couch|chaise|sleeper/],
  ["pillow", /pillow|cushion cover/],
  ["bed", /\bbeds?\b|headboard|daybed|bunk|platform|crib|canopy/],
  ["ottoman", /ottoman|pouf|footstool|hassock/],
  ["bench", /bench/],
  ["chair", /chair|recliner|rocker|stool|seat\b|glider/],
  ["mirror", /mirror/],
  ["storage", /sideboard|buffet|cabinet|chest|dresser|console|credenza|bookcase|hutch|nightstand|vanity|armoire|server|tv stand|media/],
  ["table", /table|desk/],
  ["jar", /canister|jar|container|storage set|crock/],
  ["planter", /planter|pot\b|pots\b|vase|plant stand/],
  ["tile", /tile|backsplash|mosaic/],
  ["pull", /pull|knob|handle|hook/],
  ["light", /chandelier|pendant|lamp|light|sconce|lantern/],
  ["rug", /\brug|runner|mat\b/],
  ["art", /wall art|print|canvas|painting|wall décor|wall decor|sign\b/],
  ["cover", /cover/],
];

export function familyOf(p) {
  // The product's own class and title decide first; the category path (which has broad words
  // such as "Décor & Pillows") only when they say nothing.
  for (const hay of [`${p.k || ""} | ${p.t || ""}`, p.c || ""]) {
    const h = hay.toLowerCase();
    for (const [name, re] of FAMILIES) if (re.test(h)) return name;
  }
  return "crate";
}

function aspect(p, fallback) {
  const d = p.dim || {};
  return d.w && d.h ? clamp(d.w / d.h, 0.25, 6) : fallback;
}

// ---- families: each returns { fill: [d...], ink: [d...] } ----

function sofa(p, r, small = 1, cx = 120) {
  const a = aspect(p, 2.3);
  let bw = clamp(64 * a, 110, 206) * small;
  const bh = clamp(bw / a, 52, 90 * small);
  const legH = [0, 5, 9][Math.floor(r() * 3)] * small;
  const x0 = cx - bw / 2, base = FLOOR - legH, top = base - bh;
  const seat = base - bh * 0.46, aw = bw * (0.08 + r() * 0.05), armTop = seat - bh * (0.12 + r() * 0.12);
  const sectional = /sectional|chaise/.test((p.k + p.t).toLowerCase());
  const fill = [rr(x0, top, bw, base - top, 8 * small)], ink = [];
  ink.push(rr(x0 + aw, top, bw - 2 * aw, seat - top + 4, 9 * small));
  ink.push(rr(x0, armTop, aw + 2, base - armTop, 6 * small), rr(x0 + bw - aw - 2, armTop, aw + 2, base - armTop, 6 * small));
  ink.push(rr(x0 + aw, seat, bw - 2 * aw, base - seat, 4 * small));
  const n = bw > 150 ? 3 : 2;
  for (let i = 1; i < n; i++) {
    const x = x0 + aw + ((bw - 2 * aw) * i) / n;
    ink.push(line(x, top + 8, x, seat - 2), line(x, seat + 3, x, base - 4));
  }
  if (sectional) {
    const cw = bw * 0.34, cx0 = x0 + bw - aw - cw;
    ink.push(poly([[cx0, base], [cx0 + 14, base + 9 * small], [cx0 + cw + 14, base + 9 * small], [cx0 + cw, base]]));
    fill.push(poly([[cx0, base], [cx0 + 14, base + 9 * small], [cx0 + cw + 14, base + 9 * small], [cx0 + cw, base]]));
  }
  if (legH) for (const x of [x0 + aw * 0.6, x0 + bw - aw * 0.6]) ink.push(line(x - 2, base, x, FLOOR), line(x + 2, base, x, FLOOR));
  return { fill, ink };
}

function chair(p, r, small = 1, cx = 120) {
  const k = (p.k + " " + p.t).toLowerCase();
  const office = /office|desk chair|task|gaming|game/.test(k);
  const kids = /kid|child|toddler/.test(k) ? 0.75 : 1;
  const s = small * kids;
  const cw = (office ? 66 : 74 + r() * 22) * s, seatY = FLOOR - (office ? 52 : 44) * s, legH = FLOOR - seatY - 12 * s;
  const x0 = cx - cw / 2, backTop = seatY - (52 + r() * 34) * s;
  const arms = office || /accent|arm|club|recliner|barrel|lounge/.test(k) ? r() > 0.25 : r() > 0.7;
  const fill = [rr(x0 + 6 * s, backTop, cw - 12 * s, seatY - backTop + 14 * s, 14 * s)];
  const ink = [rr(x0 + 6 * s, backTop, cw - 12 * s, seatY - backTop + 6 * s, r() > 0.5 ? 22 * s : 8 * s)];
  ink.push(rr(x0, seatY, cw, 14 * s, 6 * s));
  if (arms) ink.push(rr(x0 - 6 * s, seatY - 20 * s, 12 * s, 22 * s, 5 * s), rr(x0 + cw - 6 * s, seatY - 20 * s, 12 * s, 22 * s, 5 * s));
  const bottom = seatY + 14 * s;
  if (office) {
    ink.push(line(cx, bottom, cx, FLOOR - 10 * s));
    ink.push(line(cx, FLOOR - 10 * s, cx - 30 * s, FLOOR - 2), line(cx, FLOOR - 10 * s, cx + 30 * s, FLOOR - 2), line(cx, FLOOR - 10 * s, cx, FLOOR - 1));
    for (const x of [cx - 30 * s, cx + 30 * s, cx]) ink.push(ell(x, FLOOR - 1, 3 * s, 2.5 * s));
  } else {
    const splay = r() * 6 * s;
    ink.push(line(x0 + 8 * s, bottom, x0 + 8 * s - splay, FLOOR), line(x0 + cw - 8 * s, bottom, x0 + cw - 8 * s + splay, FLOOR));
    if (r() > 0.5) ink.push(line(x0 + 8 * s - splay / 2, bottom + legH * 0.6, x0 + cw - 8 * s + splay / 2, bottom + legH * 0.6));
  }
  if (r() > 0.6) for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++)
    ink.push(ell(x0 + cw * (0.3 + i * 0.2), backTop + 18 * s + j * 16 * s, 1.2, 1.2));
  return { fill, ink };
}

function ottoman(p, r) {
  const round = /round|pouf|drum/.test((p.k + p.t).toLowerCase()) || r() > 0.6;
  const a = aspect(p, 1.6), w = clamp(70 * a, 80, 170), h = clamp(w / a, 34, 70);
  const legH = round ? 0 : r() > 0.5 ? 8 : 0, base = FLOOR - legH, x0 = 120 - w / 2;
  const fill = [], ink = [];
  if (round) {
    fill.push(rr(x0, base - h, w, h, 14));
    ink.push(ell(120, base - h, w / 2, 10), line(x0, base - h, x0, base - 6), line(x0 + w, base - h, x0 + w, base - 6));
    ink.push(`M${f(x0)} ${f(base - 6)}Q120 ${f(base + 6)} ${f(x0 + w)} ${f(base - 6)}`);
  } else {
    fill.push(rr(x0, base - h, w, h, 8));
    ink.push(rr(x0, base - h, w, h, 8), line(x0 + 4, base - h + 12, x0 + w - 4, base - h + 12));
    if (r() > 0.4) for (let i = 1; i < 5; i++) ink.push(ell(x0 + (w * i) / 5, base - h + 6, 1.3, 1.3));
    if (legH) for (const x of [x0 + 8, x0 + w - 8]) ink.push(line(x, base, x + (x < 120 ? -2 : 2), FLOOR));
  }
  return { fill, ink };
}

function bench(p, r) {
  const w = 180, top = FLOOR - 46, x0 = 30;
  const ink = [rr(x0, top, w, 12, 4), line(x0 + 12, top + 12, x0 + 8, FLOOR), line(x0 + w - 12, top + 12, x0 + w - 8, FLOOR)];
  if (r() > 0.5) ink.push(line(x0 + 14, FLOOR - 14, x0 + w - 14, FLOOR - 14));
  if (r() > 0.5) ink.push(rr(x0 + 6, top - 40, w - 12, 30, 6));
  return { fill: [rr(x0, top - (ink.length > 4 ? 40 : 0), w, 16 + (ink.length > 4 ? 40 : 0), 6)], ink };
}

function bed(p, r) {
  const kids = /kid|toddler|teen|bunk|twin/.test((p.k + p.t).toLowerCase());
  const w = kids ? 150 : 196, x0 = 120 - w / 2, legH = r() > 0.4 ? 8 : 2, rail = FLOOR - legH;
  const mattTop = rail - 34, hbTop = mattTop - (40 + r() * 34);
  const shape = Math.floor(r() * 3);
  const hb = shape === 0 ? rr(x0, hbTop, w, rail - hbTop, 6)
    : shape === 1 ? `M${f(x0)} ${f(rail)}V${f(hbTop + 24)}Q120 ${f(hbTop - 22)} ${f(x0 + w)} ${f(hbTop + 24)}V${f(rail)}Z`
      : rr(x0, hbTop, w, rail - hbTop, 28);
  const ink = [hb, rr(x0 + 8, mattTop, w - 16, 20, 5), rr(x0 + 4, mattTop + 20, w - 8, rail - mattTop - 20, 3)];
  ink.push(rr(x0 + 22, mattTop - 14, w * 0.3, 16, 8), rr(x0 + w - 22 - w * 0.3, mattTop - 14, w * 0.3, 16, 8));
  if (r() > 0.5) for (let i = 1; i < 5; i++) ink.push(line(x0 + (w * i) / 5, hbTop + 16, x0 + (w * i) / 5, mattTop - 18));
  for (const x of [x0 + 6, x0 + w - 6]) ink.push(line(x, rail, x, FLOOR));
  return { fill: [hb, rr(x0 + 8, mattTop + 4, w - 16, 26, 4)], ink };
}

function mattress(p, r) {
  const x0 = 34, w = 150, top = FLOOR - 40, depth = 34, skew = 30;
  const topFace = poly([[x0 + skew, top - depth], [x0 + w + skew, top - depth], [x0 + w, top], [x0, top]]);
  const ink = [topFace, rr(x0, top, w, 40, 3), line(x0 + w, top, x0 + w + skew, top - depth), line(x0 + w + skew, top - depth, x0 + w + skew, top + 40 - depth), line(x0 + w, top + 40, x0 + w + skew, top + 40 - depth)];
  const layers = 1 + Math.floor(r() * 3);
  for (let i = 1; i <= layers; i++) ink.push(line(x0, top + (40 * i) / (layers + 1), x0 + w, top + (40 * i) / (layers + 1)));
  for (let i = 1; i < 6; i++) for (let j = 1; j < 3; j++) ink.push(ell(x0 + (w * i) / 6 + (skew * j) / 3, top - (depth * j) / 3, 1.4, 1));
  return { fill: [topFace, rr(x0, top, w, 40, 3)], ink };
}

function textile(x, y, w, h, r, pat) {
  const ink = [rr(x, y, w, h, h / 2.6)];
  if (pat === 0) for (let i = 1; i < 5; i++) ink.push(line(x + (w * i) / 5, y + 3, x + (w * i) / 5, y + h - 3));
  if (pat === 1) ink.push(`M${f(x + 6)} ${f(y + h / 2)}` + Array.from({ length: 6 }, (_, i) => `Q${f(x + 6 + (w - 12) * (i + 0.5) / 6)} ${f(y + h / 2 + (i % 2 ? 5 : -5))} ${f(x + 6 + (w - 12) * (i + 1) / 6)} ${f(y + h / 2)}`).join(""));
  if (pat === 2) for (let i = 1; i < 8; i++) ink.push(ell(x + (w * i) / 8, y + h / 2, 1.5, 1.5));
  return ink;
}

function bedding(p, r) {
  const pat = Math.floor(r() * 3), fill = [], ink = [];
  const n = 3 + Math.floor(r() * 2);
  for (let i = 0; i < n; i++) {
    const w = 170 - i * 14 + r() * 8, h = 20, x = 120 - w / 2 + (r() - 0.5) * 8, y = FLOOR - (i + 1) * h - i;
    if (i % 2 === 0) fill.push(rr(x, y, w, h, 8));
    ink.push(...textile(x, y, w, h, r, (pat + i) % 3));
  }
  return { fill, ink };
}

function pillow(p, r) {
  const x0 = 62, y0 = 56, w = 116, h = 86;
  const shape = `M${x0} ${y0}Q120 ${y0 + 10} ${x0 + w} ${y0}Q${x0 + w - 10} ${y0 + h / 2} ${x0 + w} ${y0 + h}Q120 ${y0 + h - 10} ${x0} ${y0 + h}Q${x0 + 10} ${y0 + h / 2} ${x0} ${y0}Z`;
  const ink = [shape];
  if (r() > 0.5) ink.push(ell(120, y0 + h / 2, 18, 18));
  else for (let i = 1; i < 4; i++) ink.push(line(x0 + 14, y0 + (h * i) / 4, x0 + w - 14, y0 + (h * i) / 4));
  return { fill: [shape], ink };
}

function table(p, r, small = 1, cx = 120) {
  const k = (p.k + " " + p.t).toLowerCase();
  const coffee = /coffee|cocktail|end|side|accent/.test(k);
  const a = aspect(p, coffee ? 2.6 : 1.8);
  const w = clamp(60 * a, 90, 200) * small, h = clamp(w / a, 28, 80) * small, x0 = cx - w / 2, top = FLOOR - h;
  const ink = [rr(x0, top, w, 8 * small, 3)];
  const pedestal = r() > 0.75;
  if (pedestal) ink.push(line(cx - 4, top + 8 * small, cx - 4, FLOOR - 4), line(cx + 4, top + 8 * small, cx + 4, FLOOR - 4), rr(cx - 26 * small, FLOOR - 4, 52 * small, 4, 2));
  else {
    const inset = 8 * small;
    ink.push(line(x0 + inset, top + 8 * small, x0 + inset - 3, FLOOR), line(x0 + w - inset, top + 8 * small, x0 + w - inset + 3, FLOOR));
    if (coffee && r() > 0.4) ink.push(rr(x0 + inset, FLOOR - h * 0.35, w - 2 * inset, 5, 2));
  }
  return { fill: [rr(x0 - 3, top - 2, w + 6, 12 * small, 3)], ink };
}

function storage(p, r) {
  const k = (p.k + " " + p.t).toLowerCase();
  const tall = /china|hutch|bookcase|armoire|cabinet|curio/.test(k) && !/sideboard|buffet/.test(k);
  const a = aspect(p, tall ? 0.6 : 2);
  let h = tall ? 122 : clamp(150 / a, 50, 92), w = clamp(h * a, 60, 196);
  const legH = r() > 0.4 ? 10 : 2, x0 = 120 - w / 2, base = FLOOR - legH, top = base - h;
  const ink = [rr(x0, top, w, h, 3), line(x0 - 3, top, x0 + w + 3, top)];
  const cols = w > 150 ? 3 + Math.floor(r() * 2) : w > 90 ? 2 : 1;
  for (let i = 1; i < cols; i++) ink.push(line(x0 + (w * i) / cols, top + 4, x0 + (w * i) / cols, base - 4));
  const drawerRow = !tall && r() > 0.4;
  if (drawerRow) ink.push(line(x0 + 4, top + h * 0.3, x0 + w - 4, top + h * 0.3));
  for (let i = 0; i < cols; i++) {
    const cxk = x0 + (w * (i + 0.5)) / cols;
    ink.push(ell(cxk + (i % 2 ? -6 : 6), top + h * (drawerRow ? 0.6 : 0.5), 1.8, 1.8));
    if (drawerRow) ink.push(line(cxk - 7, top + h * 0.15, cxk + 7, top + h * 0.15));
    if (tall) for (let j = 1; j < 3; j++) ink.push(line(x0 + (w * i) / cols + 6, top + h * 0.12 * j * 2, x0 + (w * (i + 1)) / cols - 6, top + h * 0.12 * j * 2));
  }
  if (legH > 2) for (const x of [x0 + 6, x0 + w - 6]) ink.push(line(x, base, x + (x < 120 ? 2 : -2), FLOOR));
  return { fill: [rr(x0, top, w, h, 3)], ink };
}

function mirror(p, r) {
  const a = aspect(p, 0.5), round = a > 0.85 && a < 1.2;
  const fill = [], ink = [];
  if (round) {
    fill.push(ell(120, 82, 56, 56));
    ink.push(ell(120, 82, 56, 56), ell(120, 82, 48, 48), line(92, 70, 118, 44), line(98, 86, 134, 50));
    ink.push(line(120, 26, 120, 8));
  } else {
    const h = 132, w = clamp(h * a, 40, 120), x0 = 120 - w / 2, top = FLOOR - h - (r() > 0.5 ? 0 : 12);
    const arch = r() > 0.5;
    const frame = arch ? `M${f(x0)} ${f(top + h)}V${f(top + w / 2)}A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(x0 + w)} ${f(top + w / 2)}V${f(top + h)}Z` : rr(x0, top, w, h, 4);
    fill.push(frame);
    ink.push(frame, line(x0 + w * 0.25, top + h * 0.5, x0 + w * 0.6, top + h * 0.3), line(x0 + w * 0.3, top + h * 0.66, x0 + w * 0.75, top + h * 0.4));
    ink.push(rr(x0 + 6, top + (arch ? w / 2 : 6), w - 12, h - (arch ? w / 2 : 6) - 6, 2));
  }
  return { fill, ink };
}

function jar(p, r) {
  const n = /set|3|three|piece|trio/.test(p.t.toLowerCase()) ? 3 : 1 + Math.floor(r() * 2);
  const fill = [], ink = [];
  for (let i = 0; i < n; i++) {
    const w = n === 1 ? 70 : 46, h = (n === 1 ? 90 : 52 + i * 20), gap = n === 1 ? 0 : 54;
    const cx = 120 + (i - (n - 1) / 2) * gap, x0 = cx - w / 2, top = FLOOR - h;
    const body = rr(x0, top, w, h, 10);
    if (i !== 1) fill.push(body);
    ink.push(body, rr(x0 - 2, top - 8, w + 4, 9, 3), rr(cx - 6, top - 15, 12, 7, 3));
    if (r() > 0.4) ink.push(line(x0 + 6, top + h * 0.4, x0 + w - 6, top + h * 0.4));
  }
  return { fill, ink };
}

function planter(p, r) {
  const n = /set|2|two|3|three/.test(p.t.toLowerCase()) ? 2 : 1;
  const fill = [], ink = [];
  for (let i = 0; i < n; i++) {
    const s = n === 1 ? 1 : 0.8 - i * 0.12, cx = n === 1 ? 120 : 92 + i * 64;
    const w = 72 * s, h = 64 * s, top = FLOOR - h;
    const pot = poly([[cx - w / 2, top], [cx + w / 2, top], [cx + w / 2.8, FLOOR], [cx - w / 2.8, FLOOR]]);
    fill.push(pot);
    ink.push(pot, line(cx - w / 2 - 3, top, cx + w / 2 + 3, top));
    const leaves = 4 + Math.floor(r() * 4);
    for (let j = 0; j < leaves; j++) {
      const ang = -Math.PI / 2 + (j - (leaves - 1) / 2) * 0.34, len = (40 + r() * 34) * s;
      const ex = cx + Math.cos(ang) * len, ey = top + Math.sin(ang) * len;
      ink.push(`M${f(cx)} ${f(top)}Q${f(cx + Math.cos(ang - 0.4) * len * 0.6)} ${f(top + Math.sin(ang - 0.4) * len * 0.6)} ${f(ex)} ${f(ey)}`);
    }
  }
  return { fill, ink };
}

function tile(p, r) {
  const t = p.t.toLowerCase(), x0 = 60, y0 = 34, s = 118;
  const fill = [rr(x0, y0, s, s, 2)], ink = [rr(x0, y0, s, s, 2)];
  if (/penny|round|dot/.test(t)) {
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) ink.push(ell(x0 + 9 + i * 16.6 + (j % 2) * 8, y0 + 9 + j * 16.6, 6.5, 6.5));
  } else if (/hex/.test(t)) {
    for (let j = 0; j < 6; j++) for (let i = 0; i < 5; i++) {
      const cx = x0 + 14 + i * 24 + (j % 2) * 12, cy = y0 + 12 + j * 20;
      ink.push(poly([0, 1, 2, 3, 4, 5].map((k) => [cx + 10 * Math.cos((Math.PI / 3) * k + Math.PI / 6), cy + 10 * Math.sin((Math.PI / 3) * k + Math.PI / 6)])));
    }
  } else if (/herringbone|chevron/.test(t)) {
    for (let j = 0; j < 7; j++) for (let i = 0; i < 6; i++) {
      const x = x0 + 6 + i * 20, y = y0 + 6 + j * 16;
      ink.push(line(x, y + 12, x + 10, y), line(x + 10, y, x + 20, y + 12));
    }
  } else {
    for (let j = 1; j < 8; j++) ink.push(line(x0, y0 + (s * j) / 8, x0 + s, y0 + (s * j) / 8));
    for (let j = 0; j < 8; j++) for (let i = 1; i < 4; i++) {
      const x = x0 + (s * i) / 4 + (j % 2 ? s / 8 : 0);
      if (x < x0 + s) ink.push(line(x, y0 + (s * j) / 8, x, y0 + (s * (j + 1)) / 8));
    }
  }
  return { fill, ink };
}

function pull(p, r) {
  const knob = /knob/.test(p.t.toLowerCase()) || r() > 0.7;
  const plate = rr(40, 40, 160, 100, 4);
  const ink = [plate];
  if (knob) ink.push(ell(120, 90, 18, 18), ell(120, 90, 8, 8));
  else ink.push(`M70 96V82Q70 76 76 76H164Q170 76 170 82V96`, line(70, 96, 70, 104), line(170, 96, 170, 104));
  return { fill: [rr(48, 48, 144, 84, 4)], ink };
}

function light(p, r) {
  const chand = /chandelier/.test((p.k + p.t).toLowerCase());
  const fill = [], ink = [];
  if (chand) {
    ink.push(line(120, 0, 120, 52), ell(120, 60, 9, 9));
    const arms = 5;
    for (let i = 0; i < arms; i++) {
      const x = 120 + (i - 2) * 30;
      ink.push(`M120 64Q${x} 96 ${x} 78`, rr(x - 4, 60, 8, 18, 2), line(x, 60, x, 52));
      fill.push(ell(x, 46, 6, 9));
    }
  } else {
    const shade = poly([[88, 46], [152, 46], [168, 92], [72, 92]]);
    fill.push(shade);
    ink.push(shade, line(120, 92, 120, FLOOR - 8), rr(98, FLOOR - 8, 44, 8, 3));
  }
  return { fill, ink };
}

function rug(p, r) {
  const shape = poly([[56, 92], [214, 92], [188, FLOOR], [26, FLOOR]]);
  const inner = poly([[66, 98], [202, 98], [180, FLOOR - 7], [38, FLOOR - 7]]);
  const ink = [shape, inner, line(84, 110, 164, 110), line(76, 128, 172, 128)];
  return { fill: [shape], ink };
}

function art(p, r) {
  const frame = rr(56, 26, 128, 104, 2), ink = [frame, rr(66, 36, 108, 84, 1)];
  ink.push(ell(100, 70, 16, 16), `M70 112Q110 70 168 104`);
  return { fill: [rr(72, 48, 60, 60, 30)], ink };
}

function outdoorset(p, r) {
  const a = sofa({ ...p, dim: { w: 70, h: 30 }, k: "sofa", t: "sofa" }, r, 0.62, 120);
  const b = chair({ ...p, k: "chair", t: "chair" }, r, 0.6, 40);
  const c = chair({ ...p, k: "chair", t: "chair" }, r, 0.6, 200);
  return { fill: [...a.fill, ...b.fill, ...c.fill], ink: [...a.ink, ...b.ink, ...c.ink, rr(92, FLOOR - 18, 56, 5, 2), line(98, FLOOR - 13, 98, FLOOR), line(142, FLOOR - 13, 142, FLOOR)] };
}

function cover(p, r) {
  const d = `M50 ${FLOOR}V86Q50 60 80 60H160Q190 60 190 86V${FLOOR}`;
  return { fill: [d + "Z"], ink: [d, `M64 ${FLOOR}Q70 120 66 90`, `M176 ${FLOOR}Q170 120 174 90`, line(84, 74, 156, 74)] };
}

function crate(p, r) {
  const box = rr(64, 62, 112, 90, 3);
  return { fill: [box], ink: [box, line(64, 62, 176, 152), line(176, 62, 64, 152), rr(58, 52, 124, 12, 2)] };
}

const DRAW = { sofa, chair, ottoman, bench, bed, mattress, bedding, pillow, table, storage, mirror, jar, planter, tile, pull, light, rug, art, outdoorset, cover, crate };

export function colorOf(p) {
  for (const c of p.col || []) if (SWATCH[c]) return SWATCH[c];
  return HOUSE[hash(p.id) % HOUSE.length];
}

/** SVG markup for a product. Lines carry pathLength=1 so CSS can draw them in. */
export function plate(p) {
  const fam = familyOf(p);
  const r = rng(hash(p.id + fam));
  const { fill, ink } = DRAW[fam](p, r);
  const color = colorOf(p);
  const dx = 3 + Math.round(r() * 4), dy = 2 + Math.round(r() * 3);
  const paths = ink.map((d, i) => `<path d="${d}" pathLength="1" style="--i:${i}"/>`).join("");
  return `<svg class="plate" viewBox="0 0 ${W} ${H}" aria-hidden="true" data-family="${fam}">
<g class="fill" style="--dx:${dx}px;--dy:${dy}px" fill="${color}">${fill.map((d) => `<path d="${d}"/>`).join("")}</g>
<path class="floor" d="M8 ${FLOOR + 0.5}H232" pathLength="1"/>
<g class="ink">${paths}</g></svg>`;
}
