import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SHEET_CLOSE, SheetPanel, SheetVeil } from "./Sheet";
import { releaseDecision } from "./gesture";
import { renderPhone } from "./phoneTest";
import { SongMenuList, songMenuItems } from "./SongMenu";
import type { LibrarySong } from "../types";

const song = { id: "abcd1234", title: "Mesa Para Dois", artist: "Os Lampiões", has_cover: false } as LibrarySong;
const noop = () => {};

describe("Sheet", () => {
  it("folha alta com subtítulo e X", () => {
    const html = renderPhone(
      <SheetPanel tall title="Trocar áudio" sub="Noite Sem Fim" onClose={() => {}}>
        <p>opções</p>
        <div className="modal-actions"><button>Trocar</button></div>
      </SheetPanel>,
    );
    expect(html).toContain("sheet-tall");
    expect(html).toContain("Noite Sem Fim");
    expect(html).toContain('aria-label="Fechar"');
  });

  it("sem onClose não há X, e sem tall não há a classe alta", () => {
    const html = renderPhone(<SheetPanel title="Menu">x</SheetPanel>);
    expect(html).not.toContain('aria-label="Fechar"');
    expect(html).not.toContain("sheet-tall");
  });

  it("SheetPanel: alça, capa e nome no topo, vidro de CSS, sem o do shader", () => {
    const html = renderToStaticMarkup(
      <SheetPanel title="Manhã Vermelha" art={<img alt="" />}>
        <button>Tocar a seguir</button>
      </SheetPanel>,
    );
    expect(html).toMatch(/class="sheet glass/);
    expect(html).not.toMatch(/\bpane\b/);
    expect(html).toContain("sheet-handle");
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain("Manhã Vermelha");
  });

  it("o título da folha leva o nome inteiro no title (a linha corta com reticências)", () => {
    const html = renderToStaticMarkup(<SheetPanel title="Manhã Vermelha (Versão Estendida)">x</SheetPanel>);
    expect(html).toContain('class="sheet-title" title="Manhã Vermelha (Versão Estendida)"');
  });

  it("toque no véu chama onClose", () => {
    const onClose = vi.fn();
    const veil = SheetVeil({ on: true, onClose });
    expect(veil.props.className).toContain("sheet-veil");
    veil.props.onClick();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("menu da música no celular lista as ações de hoje", () => {
    const items = songMenuItems({
      song,
      fav: false,
      canSwap: true,
      playNext: noop,
      addToQueue: noop,
      toggleFavorite: noop,
      openPlaylists: noop,
      openSwap: noop,
      openDetails: noop,
    });
    expect(items.map((i) => i.label)).toEqual(["Tocar a seguir", "Adicionar à fila", "Adicionar às favoritas", "Adicionar a uma playlist", "Trocar áudio", "Detalhes"]);
    const html = renderToStaticMarkup(<SongMenuList items={items} onPick={noop} />);
    for (const i of items) expect(html).toContain(i.label);
    expect(html).toContain("sheet-op");
  });

  it("sem trocar de áudio a ação some e favorita vira tirar", () => {
    const items = songMenuItems({ song, fav: true, canSwap: false, playNext: noop, addToQueue: noop, toggleFavorite: noop, openPlaylists: noop, openSwap: noop, openDetails: noop });
    expect(items.map((i) => i.label)).toEqual(["Tocar a seguir", "Adicionar à fila", "Tirar das favoritas", "Adicionar a uma playlist", "Detalhes"]);
  });
});

describe("Sheet: atributos repassados", () => {
  it("panelProps chega à folha (a janela de áudio marca a dela com data-audio-dialog)", () => {
    const html = renderPhone(
      <SheetPanel tall title="Trocar áudio" panelProps={{ "data-audio-dialog": "" }}>
        x
      </SheetPanel>,
    );
    expect(html).toMatch(/<section[^>]*data-audio-dialog=""/);
  });
  it("sem panelProps, nada a mais", () => {
    expect(renderPhone(<SheetPanel title="Menu">x</SheetPanel>)).not.toContain("data-audio-dialog");
  });
});

describe("arraste da folha", () => {
  it("SHEET_CLOSE: 90 px ou 0,5 px/ms para baixo", () => {
    expect(SHEET_CLOSE).toEqual({ axis: "y", distance: 90, velocity: 0.5 });
  });
  it("passa de 90 px fecha; 90 px ou menos, devagar, volta", () => {
    const r = (dy: number, vy = 0) => ({ axis: "y" as const, dx: 0, dy, vx: 0, vy });
    expect(releaseDecision(r(91), SHEET_CLOSE)).toBe("commit");
    expect(releaseDecision(r(90), SHEET_CLOSE)).toBe("cancel");
    expect(releaseDecision(r(30, 0.6), SHEET_CLOSE)).toBe("commit");
    expect(releaseDecision(r(-120), SHEET_CLOSE)).toBe("cancel");
  });
});
