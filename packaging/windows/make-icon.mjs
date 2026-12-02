// Gera src/trackport/assets/trackport.ico (ícone do programa, da janela e do instalador) a partir
// de web/public/icon.svg; até 24 px usa assets/brand/trackport-icon-mini.svg, o desenho sem o play.
// Rode de novo só se o ícone mudar: node packaging/windows/make-icon.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const sharp = require("sharp"); // vem com o gerador de ícones do PWA (web/node_modules)

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const full = file("../../web/public/icon.svg");
const mini = file("../../assets/brand/trackport-icon-mini.svg");
const out = new URL("../../src/trackport/assets/trackport.ico", import.meta.url);
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const miniUpTo = 24; // abaixo disso o play e os detalhes do plugue viram borrão

const pngs = await Promise.all(
  sizes.map((s) => sharp(s <= miniUpTo ? mini : full, { density: 384 }).resize(s, s).png().toBuffer()),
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
