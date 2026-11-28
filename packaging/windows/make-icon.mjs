// Gera src/trackport/assets/trackport.ico a partir de web/public/icon.svg (ícone do programa,
// da janela e do instalador). Rode de novo só se o ícone mudar: node packaging/windows/make-icon.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const sharp = require("sharp"); // vem com o gerador de ícones do PWA (web/node_modules)

const svg = new URL("../../web/public/icon.svg", import.meta.url);
const out = new URL("../../src/trackport/assets/trackport.ico", import.meta.url);
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

const pngs = await Promise.all(
  sizes.map((s) => sharp(svg.pathname.replace(/^\/([A-Za-z]:)/, "$1"), { density: 384 }).resize(s, s).png().toBuffer()),
);
// ICO com as imagens em PNG (Windows Vista em diante): cabeçalho, diretório e os PNGs
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = 6 + 16 * sizes.length;
const entries = sizes.map((s, i) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s >= 256 ? 0 : s, 0);
  e.writeUInt8(s >= 256 ? 0 : s, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  return e;
});
writeFileSync(out, Buffer.concat([header, ...entries, ...pngs]));
console.log(`ícone com ${sizes.length} tamanhos: ${offset} bytes`);
