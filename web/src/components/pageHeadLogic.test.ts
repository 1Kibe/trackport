import { describe, expect, it } from "vitest";
import { type ChipRow, selectorView } from "./pageHeadLogic";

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
