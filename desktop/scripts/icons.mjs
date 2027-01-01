// Redraws every icon from build/logo.svg. Run after changing the logo.
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import toIco from 'png-to-ico';
const mark = readFileSync('build/logo.svg', 'utf8').replace(/<\/?svg[^>]*>/g, '');
const tile = (pad) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 100 100"><defs><radialGradient id="b" cx=".5" cy="1" r="1"><stop offset="0" stop-color="#2a1458"/><stop offset=".75" stop-color="#08060d"/></radialGradient></defs><rect width="100" height="100" rx="23" fill="url(#b)"/><g transform="translate(${pad} ${pad}) scale(${1 - pad / 50})">${mark}</g></svg>`);
const png = (svg, n) => sharp(svg).resize(n, n).png().toBuffer();
const small = tile(12), big = tile(20);
writeFileSync('build/assets/icon.png', await png(big, 512)); writeFileSync('build/icon.png', await png(big, 512));
const ico = await toIco(await Promise.all([16, 20, 24, 32, 40, 48, 64, 128, 256].map((n) => png(n <= 48 ? small : big, n))));
writeFileSync('build/assets/icon.ico', ico); writeFileSync('build/icon.ico', ico);
writeFileSync('build/assets/tray.png', await png(small, 32));
for (const k of [1, 2, 3, 4, 5, 6, 7, 8, 9, 'plus']) writeFileSync(`build/assets/badge-${k}.png`, await png(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#e5484d"/><text x="16" y="23" font-family="Segoe UI,Arial,sans-serif" font-size="${k === 'plus' ? 17 : 21}" font-weight="700" fill="#fff" text-anchor="middle">${k === 'plus' ? '9+' : k}</text></svg>`), 32));
// Installer artwork. NSIS only reads plain 24-bit BMP files.
const bmp = async (svg, w, h, file) => {
  const d = await sharp(Buffer.from(svg)).resize(w, h).flatten({ background: '#000' }).removeAlpha().raw().toBuffer(), row = (w * 3 + 3) & ~3, b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((h - 1 - y) * w + x) * 3, t = 54 + y * row + x * 3; b[t] = d[s + 2]; b[t + 1] = d[s + 1]; b[t + 2] = d[s]; }
  writeFileSync(file, b);
};
await bmp(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 164 314"><defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset=".3" stop-color="#000"/><stop offset="1" stop-color="#2a1458"/></linearGradient></defs><rect width="164" height="314" fill="url(#k)"/><g transform="translate(38 96) scale(.88)">${mark}</g></svg>`, 164, 314, 'build/installerSidebar.bmp');
writeFileSync('public/logo.svg', readFileSync('build/logo.svg'));
