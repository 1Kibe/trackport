import { describe, expect, it } from "vitest";
import librarySource from "../views/Library.tsx?raw";
import { requestLibraryTab, subscribeLibraryTab, takeLibraryTab } from "./libraryFilter";

describe("filtro pedido à Biblioteca", () => {
  it("sem pedido, não devolve nada", () => expect(takeLibraryTab()).toBeNull());

  it("o pedido é entregue uma vez só", () => {
    requestLibraryTab("recentes");
    expect(takeLibraryTab()).toBe("recentes");
    expect(takeLibraryTab()).toBeNull();
  });

  it("quem assina é avisado até cancelar", () => {
    const seen: (string | null)[] = [];
    const stop = subscribeLibraryTab(() => seen.push(takeLibraryTab()));
    requestLibraryTab("mais");
    stop();
    requestLibraryTab("todas");
    expect(seen).toEqual(["mais"]);
    expect(takeLibraryTab()).toBe("todas"); // sem ninguém ouvindo, o pedido fica guardado
  });

  it("a Biblioteca pega o pedido ao montar e quando é avisada", () => {
    expect(librarySource).toContain("takeLibraryTab()");
    expect(librarySource).toContain("subscribeLibraryTab(");
  });
});
