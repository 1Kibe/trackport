import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LibrarySong } from "../types";
import { MiniRow } from "./MiniRow";
import { MobileDock } from "./MobileDock";
import { renderPhone } from "./phoneTest";

const SONG: LibrarySong = {
  id: "abcd1234abcd1234",
  file: "Artista - Titulo.mp3",
  title: "Titulo",
  artist: "Artista",
  album: "",
  duration: 200,
  size: 1000,
  added: 0,
  has_cover: false,
};

describe("barra de baixo do celular", () => {
  it("um vidro só, abas só com ícone e a ativa com nome", () => {
    const html = renderToStaticMarkup(<MobileDock view="biblioteca" onNavigate={() => {}} activeCount={1} setDock={() => {}} />);
    expect(html.match(/\bpane\b/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*>[^]*Biblioteca/);
    expect(html).toContain('aria-label="Início"');
    expect(html).toContain("dock-dot");
  });
  it("o nav (com nome) é só o das abas; o dock é um div", () => {
    const html = renderToStaticMarkup(<MobileDock view="inicio" onNavigate={() => {}} activeCount={0} setDock={() => {}} />);
    expect(html).toMatch(/^<div class="mobile-dock glass pane"/);
    expect(html.match(/<nav/g)).toHaveLength(1);
    expect(html).toMatch(/<nav class="dock-tabs" aria-label="Navegação"/);
  });
  it("a aba Downloads leva no nome o ponto e o aviso de pendências", () => {
    const dot = renderToStaticMarkup(<MobileDock view="inicio" onNavigate={() => {}} activeCount={2} setDock={() => {}} />);
    expect(dot).toContain('aria-label="Downloads, 2 downloads ativos"');
    const both = renderToStaticMarkup(<MobileDock view="inicio" onNavigate={() => {}} activeCount={1} waiting={3} setDock={() => {}} />);
    expect(both).toMatch(/aria-label="Downloads, 1 download ativo, [^"]+"/);
    const plain = renderToStaticMarkup(<MobileDock view="inicio" onNavigate={() => {}} activeCount={0} setDock={() => {}} />);
    expect(plain).toContain('aria-label="Downloads"');
  });
  it("sem download, sem ponto; na aba Downloads também não", () => {
    const none = renderToStaticMarkup(<MobileDock view="inicio" onNavigate={() => {}} activeCount={0} setDock={() => {}} />);
    expect(none).not.toContain("dock-dot");
    const own = renderToStaticMarkup(<MobileDock view="downloads" onNavigate={() => {}} activeCount={2} setDock={() => {}} />);
    expect(own).not.toContain("dock-dot");
  });
  it("MiniRow: capa, título, coração e play", () => {
    const html = renderPhone(<MiniRow song={SONG} playing={false} favorite={false} progress={0.3} onOpen={() => {}} onToggle={() => {}} onFavorite={() => {}} />);
    expect(html).toContain("mini-cover");
    expect(html).toContain('aria-label="Adicionar às favoritas"');
    expect(html).toContain('aria-label="Tocar"');
    expect(html).toContain('style="transform:scaleX(0.3)"');
  });
});
