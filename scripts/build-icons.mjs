// Draws the app icons (no text, no font) into web/public/icons. Run: node scripts/build-icons.mjs
import { chromium } from '@playwright/test';
const out = new URL('../web/public/icons/', import.meta.url).pathname;
const b = await chromium.launch();
const p = await b.newPage({ deviceScaleFactor: 1 });
// Simple mark: dark ink square, cream rising sun + rule lines (morning paper). No text, so no font dependency.
const svg = (size, pad) => {
  const s = size, c = s / 2, r = (s - 2 * pad) * 0.2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <rect width="${s}" height="${s}" fill="#201f1c"/>
  <g transform="translate(${pad} ${pad}) scale(${(s - 2 * pad) / 100})">
    <path d="M28 52 a22 22 0 0 1 44 0 z" fill="#e8b04a"/>
    <rect x="18" y="56" width="64" height="4" rx="2" fill="#faf8f1"/>
    <rect x="24" y="66" width="52" height="3.5" rx="1.75" fill="#faf8f1" opacity=".75"/>
    <rect x="30" y="75" width="40" height="3.5" rx="1.75" fill="#faf8f1" opacity=".5"/>
  </g></svg>`;
};
for (const [name, size, pad] of [['icon-192.png',192,12],['icon-512.png',512,32],['icon-maskable-512.png',512,96],['apple-touch-icon.png',180,14]]) {
  await p.setViewportSize({ width: size, height: size });
  await p.setContent(`<html><body style="margin:0">${svg(size,pad)}</body></html>`);
  await p.screenshot({ path: `${out}/${name}`, clip: { x:0,y:0,width:size,height:size } });
}
await b.close();
