// One-off generator of test/fixtures/lista-borrosa.png (a degraded scan).
// Run from packages/ingestion: node test/support/gen-lowconf.mjs
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';

const c = createCanvas(700, 160);
const ctx = c.getContext('2d');
ctx.fillStyle = '#d8d8d8';
ctx.fillRect(0, 0, c.width, c.height);
ctx.fillStyle = '#8a8a8a';
ctx.font = '15px Arial';
ctx.fillText('Guantes de nitrilo talla M - 3 cajas', 20, 50);
ctx.fillText('Resina compuesta A2 jeringa - 2 un', 20, 100);
// Deterministic speckle noise.
let seed = 12345;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
for (let i = 0; i < 2500; i += 1) {
  ctx.fillStyle = rand() > 0.5 ? '#6a6a6a' : '#f0f0f0';
  ctx.fillRect(rand() * c.width, rand() * c.height, 2, 2);
}
writeFileSync(
  new URL('../fixtures/lista-borrosa.png', import.meta.url),
  c.toBuffer('image/png'),
);
