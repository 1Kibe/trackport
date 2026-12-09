import { describe, expect, it } from "vitest";
import { type ChipRow, menuKeyAction, selectorAria, selectorView } from "./pageHeadLogic";

const row = (selected: string): ChipRow => ({
  selected,
  fixed: [
    { id: "todas", label: "Todas · 84" },
    { id: "playlist:Caminhar", label: "Caminhar" },
  ],
  menu: [
    { id: "todas", label: "Todas · 84" },
    null,
    { id: "playlists", label: "Playlists · 3" },
    { id: "favoritas", label: "Favoritas" },
  ],
  label: "Filtrar",
});

describe("selectorView", () => {
  it("mostra o rótulo do seletor quando o escolhido já está à vista", () => {
    expect(selectorView(row("todas"))).toEqual({ text: "Filtrar", on: false });
  });

  it("mostra o item escolhido, em destaque, quando ele só existe no menu", () => {
    expect(selectorView(row("favoritas"))).toMatchObject({ text: "Favoritas", on: true });
  });

  it("ignora um escolhido que não está em lugar nenhum", () => {
    expect(selectorView(row("sumiu"))).toEqual({ text: "Filtrar", on: false });
  });

  it("leva o ícone e o giro do item escondido", () => {
    const r = row("job");
    r.menu.push({ id: "job", label: "Lista longa", icon: "loader", spin: true });
    expect(selectorView(r)).toEqual({ text: "Lista longa", on: true, icon: "loader", spin: true });
  });
});

describe("menuKeyAction (teclado do menu do seletor)", () => {
  it("setas e Home/End movem o foco em volta e não deixam a tecla chegar ao player", () => {
    expect(menuKeyAction("ArrowDown", 0, 4)).toEqual({ focus: 1, stop: true });
    expect(menuKeyAction("ArrowDown", 3, 4)).toEqual({ focus: 0, stop: true });
    expect(menuKeyAction("ArrowUp", 0, 4)).toEqual({ focus: 3, stop: true });
    expect(menuKeyAction("Home", 2, 4)).toEqual({ focus: 0, stop: true });
    expect(menuKeyAction("End", 1, 4)).toEqual({ focus: 3, stop: true });
  });

  it("esquerda e direita também ficam no menu (não pulam a música)", () => {
    expect(menuKeyAction("ArrowLeft", 1, 4)).toEqual({ stop: true });
    expect(menuKeyAction("ArrowRight", 1, 4)).toEqual({ stop: true });
  });

  it("Esc fecha e devolve o foco ao seletor", () => {
    expect(menuKeyAction("Escape", 1, 4)).toEqual({ close: "refocus", stop: true });
  });

  it("Tab fecha sem tirar o foco do lugar em que ele vai", () => {
    expect(menuKeyAction("Tab", 1, 4)).toEqual({ close: "keep", stop: false });
  });

  it("letras não viram atalho do player (o m silenciava) e as teclas sem função passam", () => {
    expect(menuKeyAction("m", 1, 4)).toEqual({ stop: true });
    expect(menuKeyAction("F5", 1, 4)).toEqual({ stop: false });
    expect(menuKeyAction(" ", 1, 4)).toEqual({ stop: false }); // o espaço aciona o item em foco
  });
});

describe("contagem no chip", () => {
  it("o seletor leva a contagem do item escolhido que mora no menu", () => {
    const r: ChipRow = { selected: "playlists", fixed: [{ id: "todas", label: "Todas", count: 84 }], menu: [{ id: "todas", label: "Todas", count: 84 }, { id: "playlists", label: "Playlists", count: 3 }], label: "Filtrar" };
    expect(selectorView(r)).toMatchObject({ text: "Playlists", on: true, count: 3 });
  });
  it("o nome acessível do seletor diz a contagem", () => {
    expect(selectorAria("Filtrar a biblioteca", { text: "Playlists", on: true, count: 3 })).toBe("Filtrar a biblioteca: Playlists 3");
  });
});

describe("selectorAria", () => {
  it("só o rótulo quando nada do menu está escolhido", () => {
    expect(selectorAria("Filtrar a biblioteca", { text: "Filtrar", on: false })).toBe("Filtrar a biblioteca");
  });
  it("rótulo e escolhido quando o escolhido mora no menu", () => {
    expect(selectorAria("Filtrar a biblioteca", { text: "Favoritas", on: true })).toBe("Filtrar a biblioteca: Favoritas");
  });
});
