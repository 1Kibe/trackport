import { describe, expect, it } from "vitest";
import { pickTab, readStoredTab, tabIndexFor, tabKeyAction } from "./tabsLogic";

const IDS = ["geral", "cores", "player"] as const;

describe("abas: teclado", () => {
  it("setas dão a volta", () => {
    expect(tabKeyAction("ArrowRight", 0, 3)).toBe(1);
    expect(tabKeyAction("ArrowRight", 2, 3)).toBe(0);
    expect(tabKeyAction("ArrowLeft", 0, 3)).toBe(2);
    expect(tabKeyAction("ArrowLeft", 2, 3)).toBe(1);
  });

  it("Home e End vão às pontas", () => {
    expect(tabKeyAction("Home", 2, 3)).toBe(0);
    expect(tabKeyAction("End", 0, 3)).toBe(2);
  });

  it("outras teclas e lista vazia não fazem nada", () => {
    expect(tabKeyAction("a", 0, 3)).toBeNull();
    expect(tabKeyAction("ArrowDown", 0, 3)).toBeNull();
    expect(tabKeyAction("Home", 0, 0)).toBeNull();
  });

  it("só a aba escolhida entra no Tab", () => {
    expect(tabIndexFor("geral", "geral")).toBe(0);
    expect(tabIndexFor("cores", "geral")).toBe(-1);
  });
});

describe("abas: aba guardada", () => {
  it("usa a guardada se existir, senão a primeira", () => {
    expect(pickTab("player", IDS)).toBe("player");
    expect(pickTab("spotify", IDS)).toBe("geral");
    expect(pickTab(null, IDS)).toBe("geral");
  });

  it("se o armazenamento der erro, abre a primeira", () => {
    expect(
      readStoredTab(IDS, () => {
        throw new Error("bloqueado");
      }),
    ).toBe("geral");
    expect(readStoredTab(IDS, () => "cores")).toBe("cores");
  });
});
