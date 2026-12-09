import { describe, expect, it } from "vitest";
import { downloadsDot, showControlRow } from "./dockLogic";

describe("showControlRow", () => {
  it("linha de controle só na aba Downloads com job", () => {
    expect(showControlRow("downloads", true)).toBe(true);
    expect(showControlRow("biblioteca", true)).toBe(false);
    expect(showControlRow("downloads", false)).toBe(false);
  });
});

describe("downloadsDot", () => {
  it("ponto fora da aba Downloads", () => expect(downloadsDot("inicio", 2)).toBe(true));
  it("sem ponto na própria aba", () => expect(downloadsDot("downloads", 2)).toBe(false));
  it("sem download, sem ponto", () => expect(downloadsDot("inicio", 0)).toBe(false));
});
