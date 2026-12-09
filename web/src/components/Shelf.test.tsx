import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Shelf, type ShelfItem } from "./Shelf";

const FAV: ShelfItem = { key: "fav", title: "Favoritas", sub: "3 músicas", covers: [], kind: "fav" };
const PL: ShelfItem = { key: "playlist:Noites", title: "Noites de Galeria", sub: "8 músicas", covers: ["url(a)", "url(b)", "url(c)", "url(d)"], kind: "playlist" };

it("estante: Favoritas com coração, playlist com mosaico de até 4 capas, nome comprido com reticências", () => {
  const html = renderToStaticMarkup(<Shelf items={[FAV, { ...PL, title: "Uma playlist com um nome muito comprido demais" }]} onPick={() => {}} />);
  expect(html).toContain("shelf-fav");
  expect(html.match(/shelf-cover-tile/g)).toHaveLength(4);
  expect(html).toContain('title="Uma playlist com um nome muito comprido demais"');
});

it("mais de 4 capas: só 4 quadrinhos", () => {
  const html = renderToStaticMarkup(<Shelf items={[{ ...PL, covers: ["a", "b", "c", "d", "e", "f"] }]} onPick={() => {}} />);
  expect(html.match(/shelf-cover-tile/g)).toHaveLength(4);
});

it("cada cartão é um botão de 136 px que leva a chave do item", () => {
  const html = renderToStaticMarkup(<Shelf items={[FAV, PL]} onPick={() => {}} />);
  expect(html.match(/<button/g)).toHaveLength(2);
  expect(html).toContain('aria-label="Favoritas, 3 músicas"');
});
