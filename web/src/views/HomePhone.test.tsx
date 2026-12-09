import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { Favorites } from "../components/Favorites";
import { PasteForm } from "../components/PasteForm";
import { renderPhone } from "../components/phoneTest";
import { Shelf, type ShelfItem } from "../components/Shelf";
import type { LibrarySong } from "../types";
import { Home } from "./Home";

const fake = vi.hoisted(() => ({
  songs: [] as unknown[],
  update: { busy: null, error: "", clearError: () => {}, dialog: null, openList: () => {}, run: async () => {} },
}));
// a tela inteira precisa da biblioteca, do player e do fluxo de importação; o resto dos casos é só marcação
vi.mock("../library", () => ({ useLibrary: () => ({ data: { songs: fake.songs }, setOpen: () => {} }) }));
vi.mock("../player", () => ({ usePlayer: () => ({ playList: () => {} }) }));
vi.mock("../components/PlaylistUpdate", () => ({ usePlaylistUpdate: () => fake.update }));

const update = fake.update as never;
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

it("campo no desktop: Colar dentro do campo, com a dica Ctrl V", () => {
  const html = renderToStaticMarkup(<PasteForm update={update} fieldRef={field} />);
  const button = html.match(/<button[^>]*class="[^"]*paste-btn[^"]*"[^>]*>.*?<\/button>/)?.[0] ?? "";
  expect(button).toContain(">Colar<");
  expect(button).toMatch(/<kbd class="kbd">Ctrl V<\/kbd>/);
  // o nome não muda quando o rótulo e a dica somem por falta de largura
  expect(button).toContain('aria-label="Colar"');
});

it("campo no celular: o Colar sem a dica de teclado", () => {
  expect(renderPhone(<PasteForm update={update} fieldRef={field} />)).not.toContain("<kbd");
});

const NOTE = "Playlists do Spotify por link trazem até 100 músicas. Também dá para arrastar o link para a janela.";

it("nota do campo: no desktop fala de arrastar o link; no celular, a de sempre", () => {
  expect(renderToStaticMarkup(<PasteForm update={update} fieldRef={field} />)).toContain(NOTE);
  const phone = renderPhone(<PasteForm update={update} fieldRef={field} />);
  expect(phone).toContain("Spotify, Deezer ou YouTube Music. Links de playlist do Spotify trazem até 100 músicas.");
  expect(phone).not.toContain("arrastar");
});

it("opções no celular: lista com uma linha por opção e seta", () => {
  const html = renderPhone(<Favorites update={update} onFocusLink={() => {}} />);
  expect(html).toContain("choices-list");
  expect(html.match(/choice-chevron/g)).toHaveLength(3);
});

it("opções no celular: título curto, um ícone por linha no lugar da bolinha e sem lista com marcadores", () => {
  const html = renderPhone(<Favorites update={update} onFocusLink={() => {}} />);
  expect(html).toContain(">Não tem um link?<");
  expect(html).not.toContain("O que você quer baixar?");
  expect(html.match(/class="choice-icon"/g)).toHaveLength(3);
  expect(html).not.toContain('class="dot"');
  expect(html).not.toContain("<ul");
});

it("opções no desktop: a mesma lista do celular, com ícone e seta em cada linha", () => {
  const html = renderToStaticMarkup(<Favorites update={update} onFocusLink={() => {}} />);
  expect(html).toContain(">Não tem um link?<");
  expect(html).toContain("choices-list");
  expect(html.match(/class="choice-icon"/g)).toHaveLength(3);
  expect(html.match(/choice-chevron/g)).toHaveLength(3);
  expect(html).not.toContain('class="dot"');
});

const song = (id: string, added: number): LibrarySong => ({ id, file: `${id}.mp3`, title: `Faixa ${id}`, artist: "Kaio", album: "", duration: 60, size: 1, added, has_cover: false });
const home = <Home jobs={[]} onCreated={() => {}} onOpen={() => {}} onLibrary={() => {}} />;
beforeEach(() => {
  fake.songs = [song("a", 1), song("b", 2)];
});

it("Início no desktop: baixadas há pouco, com Ver tudo, entre o campo e as opções", () => {
  const html = renderToStaticMarkup(home);
  expect(html).toMatch(/<button[^>]*class="sec-link"[^>]*>Ver tudo/);
  // cartões do tamanho da Biblioteca (os de 120 px são do celular), as mais novas primeiro
  expect(html).not.toContain("shelf-song");
  expect(html.indexOf("Faixa b")).toBeLessThan(html.indexOf("Faixa a"));
  const at = ["paste-form", ">Baixadas há pouco</h2>", "Não tem um link?"].map((m) => html.indexOf(m));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((x, y) => x - y));
});

it("Início sem músicas: sem estante nem Ver tudo", () => {
  fake.songs = [];
  const html = renderToStaticMarkup(home);
  expect(html).not.toContain("Baixadas há pouco");
  expect(html).not.toContain("Ver tudo");
});

it("Início no celular: a estante de sempre, sem Ver tudo", () => {
  const html = renderPhone(home);
  expect(html).toContain("shelf-song");
  expect(html).toContain('class="home-sec"');
  expect(html).not.toContain("Ver tudo");
});
