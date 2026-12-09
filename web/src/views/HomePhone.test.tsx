import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Favorites } from "../components/Favorites";
import { PasteForm } from "../components/PasteForm";
import { renderPhone } from "../components/phoneTest";
import { Shelf, type ShelfItem } from "../components/Shelf";

const update = { busy: null, error: "", clearError: () => {}, dialog: null, openList: () => {}, run: async () => {} } as never;
const field = { current: null };

const SONG: ShelfItem = { key: "s1", title: "Pra Sempre", sub: "Banda", covers: ["url(a)"], kind: "recent" };

it("estante de músicas: cartão de 120 px, com um rótulo próprio", () => {
  const html = renderToStaticMarkup(<Shelf items={[SONG]} onPick={() => {}} size="song" label="Baixadas há pouco" />);
  expect(html).toContain("shelf-song");
  expect(html).toContain('aria-label="Baixadas há pouco"');
  expect(html).toContain("shelf-one");
});

it("estante sem tamanho: igual à da Biblioteca", () => {
  const html = renderToStaticMarkup(<Shelf items={[SONG]} onPick={() => {}} />);
  expect(html).not.toContain("shelf-song");
  expect(html).toContain('aria-label="Playlists"');
});

it("campo no celular: botão Colar dentro do campo", () => {
  const html = renderPhone(<PasteForm update={update} fieldRef={field} />);
  expect(html).toMatch(/<button[^>]*class="[^"]*paste-btn[^"]*"[^>]*>[^<]*(<[^>]*>)*[^<]*Colar/);
});

it("campo no desktop: sem o botão Colar", () => {
  expect(renderToStaticMarkup(<PasteForm update={update} fieldRef={field} />)).not.toContain("Colar");
});

it("opções no celular: lista com uma linha por opção e seta", () => {
  const html = renderPhone(<Favorites update={update} onFocusLink={() => {}} />);
  expect(html).toContain("choices-list");
  expect(html.match(/choice-chevron/g)).toHaveLength(3);
});

it("opções no desktop: sem a lista do celular", () => {
  expect(renderToStaticMarkup(<Favorites update={update} onFocusLink={() => {}} />)).not.toContain("choices-list");
});
