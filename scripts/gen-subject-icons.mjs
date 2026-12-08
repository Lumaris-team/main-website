// Generates the subject icon library: account-assets/subject-icons/NNN.svg
// Each icon = colored rounded square + white line glyph. ~42 glyphs × 6
// palettes ≈ 250 icons. Run: node scripts/gen-subject-icons.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src/frontend/account-assets/subject-icons");
mkdirSync(OUT, { recursive: true });

const PALETTES = [
  ["#2563eb", "#1e3a8a"], // blue
  ["#059669", "#064e3b"], // green
  ["#7c3aed", "#4c1d95"], // purple
  ["#ea580c", "#7c2d12"], // orange
  ["#dc2626", "#7f1d1d"], // red
  ["#0891b2", "#164e63"], // teal
];

// Stroke-based glyphs, drawn in a 64×64 viewBox, white, ~3px strokes.
const G = (inner) => inner;
const GLYPHS = [
  // sciences
  G(`<circle cx="32" cy="32" r="4" fill="#fff" stroke="none"/><ellipse cx="32" cy="32" rx="26" ry="10"/><ellipse cx="32" cy="32" rx="26" ry="10" transform="rotate(60 32 32)"/><ellipse cx="32" cy="32" rx="26" ry="10" transform="rotate(120 32 32)"/>`),
  G(`<path d="M22 14h20l-3 8v22a4 4 0 0 1-4 4H29a4 4 0 0 1-4-4V22z"/><path d="M19 30h26"/><path d="M26 14c0-4 12-4 12 0"/>`),
  G(`<path d="M14 30a10 10 0 0 1 10-10h6l8-8v36l-8-8h-6a10 10 0 0 1-10-10z"/><path d="M40 22v20"/>`),
  G(`<path d="M22 12c8 6 8 34 0 40M42 12c-8 6-8 34 0 40"/><path d="M22 22h20M22 32h20M22 42h20"/>`),
  G(`<path d="M32 10v44M22 16c-5 0-8 3-8 7v22c0 5 4 8 9 8h18c5 0 9-3 9-8V23c0-4-3-7-8-7"/><path d="M22 32h20"/>`),
  G(`<rect x="14" y="20" width="36" height="30" rx="4"/><path d="M22 20l4-8h12l4 8"/><path d="M24 30h16M24 38h10"/>`),
  G(`<rect x="12" y="24" width="40" height="16" rx="3"/><path d="M20 24v16M28 24v16M36 24v16M44 24v16M52 24v16"/><path d="M18 20l4-6M30 20l4-6M42 20l4-6"/>`),
  G(`<rect x="16" y="10" width="32" height="44" rx="5"/><path d="M23 18h18M23 26h18M23 34h18"/><path d="M26 42h12M30 46h4"/>`),
  G(`<circle cx="32" cy="32" r="22"/><path d="M32 14a18 18 0 0 1 0 36 14 14 0 0 1 0-28 10 10 0 0 1 0 20 6 6 0 0 1 0-12"/>`),
  G(`<circle cx="32" cy="32" r="20"/><path d="M12 32h40M32 12c-8 6-8 36 0 40M32 12c8 6 8 36 0 40"/>`),
  G(`<circle cx="32" cy="32" r="20"/><path d="M32 12v40M12 32h40M32 12c-10 4-16 10-16 20s6 16 16 20c10-4 16-10 16-20S42 16 32 12z"/>`),
  G(`<circle cx="32" cy="34" r="18"/><path d="M32 16v-6M32 52v-6M14 34H8M56 34h-6M19 21l-4-4M49 21l4-4M19 47l-4 4M49 47l4 4"/><path d="M26 34h12"/>`),
  G(`<path d="M18 50c0-14 6-24 14-24s14 10 14 24"/><path d="M32 26c-4-6-10-8-14-6 2 5 7 8 14 6zM32 26c4-6 10-8 14-6-2 5-7 8-14 6z"/><path d="M24 40c3 4 5 6 8 6s5-2 8-6"/>`),
  G(`<path d="M32 50C18 38 14 28 18 20c3-6 10-8 14-4 4-4 11-2 14 4 4 8 0 18-14 30z"/><path d="M24 30c3-4 6-6 8-6"/>`),
  G(`<path d="M20 44V24l6-8 6 8v20"/><ellipse cx="32" cy="44" rx="12" ry="4"/><path d="M38 40V28l8-4v14c0 3-4 6-8 6z"/>`),
  G(`<circle cx="32" cy="32" r="20"/><circle cx="32" cy="32" r="9"/><path d="M32 12v9M32 43v9M12 32h9M43 32h9"/>`),
  G(`<rect x="10" y="14" width="44" height="30" rx="4"/><circle cx="24" cy="29" r="6"/><path d="M38 22l8-6v30l-8-6"/><circle cx="46" cy="29" r="3"/>`),
  G(`<rect x="14" y="14" width="36" height="36" rx="6"/><rect x="22" y="22" width="8" height="8" rx="1"/><rect x="34" y="22" width="8" height="8" rx="1"/><rect x="22" y="34" width="8" height="8" rx="1"/><path d="M42 40v-6h-6"/>`),
  G(`<path d="M32 12c-8 0-14 6-14 14 0 10 8 18 14 26 6-8 14-16 14-26 0-8-6-14-14-14z"/><path d="M24 30c3-4 6-6 8-6"/>`),
  G(`<circle cx="32" cy="32" r="14"/><path d="M32 8v8M32 48v8M8 32h8M48 32h8M14 14l6 6M44 44l6 6M50 14l-6 6M20 44l-6 6"/><path d="M32 22v10l7 5"/>`),
  G(`<path d="M32 10l6 13 14 2-10 10 2 14-12-7-12 7 2-14-10-10 14-2z"/>`),
  G(`<ellipse cx="32" cy="36" rx="16" ry="12"/><path d="M48 36l6-8M54 28l4-2"/><path d="M16 36l-6-4M10 32l-4-1"/><path d="M26 26l-2-8M38 26l2-8"/>`),
  G(`<rect x="10" y="18" width="44" height="30" rx="8"/><path d="M18 30v8M24 26v16M30 28v12M36 24v20M42 28v12M48 30v8"/>`),
  G(`<path d="M16 44V28a8 8 0 0 1 8-8h16a8 8 0 0 1 8 8v16"/><path d="M16 38h32"/><circle cx="32" cy="24" r="4"/><path d="M20 48l4-4M32 48v-4M44 48l-4-4"/>`),
  G(`<path d="M32 12l20 12v16L32 52 12 40V24z"/><path d="M12 24l20 12 20-12M32 36v16"/>`),
  G(`<path d="M18 46V30l14-14 14 14v16"/><path d="M14 46h36"/><path d="M26 46v-8h12v8"/><circle cx="32" cy="24" r="3"/>`),
  G(`<path d="M14 22c6-6 12-6 18 0s12 6 18 0M14 34c6-6 12-6 18 0s12 6 18 0M14 46c6-6 12-6 18 0s12 6 18 0"/>`),
  G(`<path d="M32 10c10 0 18 8 18 18a18 18 0 0 1-36 0c0-10 8-18 18-18z"/><path d="M32 24c4 0 8 4 8 10a8 8 0 0 1-16 0c0-6 4-10 8-10z"/>`),
  G(`<path d="M32 12c6 0 10 4 10 10l-10 30L22 22c0-6 4-10 10-10z"/><path d="M32 12v30M22 22h20"/>`),
  G(`<rect x="14" y="12" width="36" height="40" rx="5"/><circle cx="32" cy="32" r="10"/><path d="M32 22v-4M32 46v-4M12 32h-4M56 32h-4M18 18l-3-3M46 46l-3-3M46 18l3-3M18 46l-3-3"/>`),
  G(`<path d="M32 12a4 4 0 0 1 4 4v24a8 8 0 0 1-16 0V20l8-4z"/><path d="M32 12V8M28 8h8"/><path d="M24 36h16"/>`),
  G(`<path d="M14 44V24l8-6v26"/><path d="M30 12v32"/><path d="M30 12l14 8v24l-14 8"/><path d="M22 20h8M22 32h8"/>`),
  G(`<path d="M18 14h28v36H18z"/><path d="M18 22h28"/><path d="M24 30h10M24 36h14M24 42h8"/>`),
  G(`<rect x="14" y="18" width="36" height="28" rx="4"/><path d="M14 26h36M22 18v-6h20v6"/><circle cx="32" cy="40" r="4"/>`),
  G(`<path d="M14 32a18 12 0 0 1 36 0"/><rect x="12" y="30" width="6" height="10" rx="3"/><rect x="46" y="30" width="6" height="10" rx="3"/><path d="M32 32v10"/>`),
  G(`<circle cx="32" cy="32" r="20"/><path d="M32 22v20M22 32h20"/><circle cx="32" cy="32" r="4" fill="#fff" stroke="none"/>`),
  G(`<path d="M12 40l10-22 8 14 6-8 16 16z"/><circle cx="44" cy="16" r="4"/>`),
  G(`<path d="M32 12l4 10h10l-8 6 3 10-9-6-9 6 3-10-8-6h10z"/><circle cx="32" cy="32" r="4" fill="#fff" stroke="none"/>`),
  G(`<path d="M16 20c4-6 12-6 16 0s12 6 16 0M16 32c4-6 12-6 16 0s12 6 16 0M16 44c4-6 12-6 16 0s12 6 16 0"/>`),
  G(`<path d="M18 46L34 14l16 32"/><path d="M24 34h20"/><path d="M22 42h24"/>`),
  G(`<path d="M32 12v8M32 44v8M12 32h8M44 32h8"/><path d="M20 20l6 6M44 20l-6 6M20 44l6-6M44 44l-6-6"/><rect x="24" y="24" width="16" height="16" rx="3"/>`),
  G(`<circle cx="32" cy="20" r="6"/><path d="M22 44c0-10 4-16 10-16s10 6 10 16"/><path d="M28 30l-4 8M36 30l4 8"/>`),
  G(`<path d="M14 30c0-8 8-14 18-14s18 6 18 14-8 14-18 14-18-6-18-14z"/><path d="M14 30h36"/><path d="M22 22v16M32 20v20M42 22v16"/>`),
  G(`<rect x="16" y="14" width="32" height="36" rx="4"/><path d="M22 14v-4h20v4"/><path d="M24 24h16M24 32h16M24 40h10"/>`),
  G(`<path d="M14 46c8-2 14-8 16-16 2 8 8 14 16 16-8 2-14 8-16 16-2-8-8-14-16-16z"/>`),
  G(`<circle cx="32" cy="32" r="18"/><path d="M32 14v-4M32 54v-4M14 32H10M54 32h-4"/><path d="M32 24l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#fff" stroke="none"/>`),
  G(`<path d="M32 10c8 0 14 6 14 14l-14 30L18 24c0-8 6-14 14-14z"/><path d="M32 10v30"/>`),
  G(`<path d="M20 44V28a6 6 0 0 1 6-6h12a6 6 0 0 1 6 6v16"/><path d="M20 38h24"/><path d="M32 22v-6"/><circle cx="32" cy="12" r="3"/>`),
  G(`<path d="M16 30a16 10 0 0 1 32 0v14H16z"/><rect x="12" y="30" width="7" height="12" rx="3.5"/><rect x="45" y="30" width="7" height="12" rx="3.5"/><path d="M32 30v12"/>`),
  G(`<circle cx="32" cy="32" r="18"/><path d="M32 20l4 8 9 1-6 6 2 9-9-5-9 5 2-9-6-6 9-1z"/>`),
  G(`<path d="M32 10c-8 0-14 6-14 14 0 8 6 14 14 20 8-6 14-12 14-20 0-8-6-14-14-14z"/><path d="M26 30h12M32 24v12"/>`),
  G(`<path d="M32 12c-10 0-18 8-18 18a18 18 0 0 0 36 0c0-10-8-18-18-18z"/><path d="M32 22a10 10 0 0 1 10 10"/><circle cx="32" cy="32" r="3" fill="#fff" stroke="none"/>`),
  G(`<path d="M14 40l8-20 6 12 4-8 8 16z"/><circle cx="46" cy="16" r="4"/>`),
  G(`<path d="M32 12l20 12v16L32 52 12 40V24z"/><path d="M12 24l20 12 20-12"/><path d="M32 36v16"/>`),
  G(`<rect x="14" y="14" width="36" height="36" rx="6"/><path d="M14 24h36M24 14v36M40 14v36"/>`),
  G(`<circle cx="32" cy="32" r="20"/><path d="M22 32l7 7 14-16"/>`),
  G(`<path d="M32 12c-8 0-14 5-14 12 0 10 8 18 14 26 6-8 14-16 14-26 0-7-6-12-14-12z"/><path d="M26 28h12"/>`),
  G(`<path d="M14 44c6-10 12-10 18 0s12 10 18 0"/><path d="M20 34c4-6 8-6 12 0s8 6 12 0"/><path d="M32 18v-4M32 50v-4"/>`),
];

const wrap = (c1, c2, glyph) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
  </linearGradient></defs>
  <rect width="64" height="64" rx="14" fill="url(#g)"/>
  <g fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${glyph}</g>
</svg>`;

let n = 0;
for (const [c1, c2] of PALETTES) {
  for (const glyph of GLYPHS) {
    n += 1;
    const id = String(n).padStart(3, "0");
    writeFileSync(join(OUT, `${id}.svg`), wrap(c1, c2, glyph));
  }
}
console.log(`${n} icons → ${OUT}`);
