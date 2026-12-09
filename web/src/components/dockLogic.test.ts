import { describe, expect, it } from "vitest";
import { dockRow, downloadsDot } from "./dockLogic";

describe("dockRow", () => {
  it("download na aba Downloads: linha de controle", () => expect(dockRow({ view: "downloads", controls: true, playing: true })).toBe("control"));
  it("download em outra aba: mini player", () => expect(dockRow({ view: "biblioteca", controls: true, playing: true })).toBe("mini"));
  it("nada tocando e sem download: só abas", () => expect(dockRow({ view: "biblioteca", controls: false, playing: false })).toBe("none"));
});

describe("downloadsDot", () => {
  it("ponto fora da aba Downloads", () => expect(downloadsDot("inicio", 2)).toBe(true));
  it("sem ponto na própria aba", () => expect(downloadsDot("downloads", 2)).toBe(false));
  it("sem download, sem ponto", () => expect(downloadsDot("inicio", 0)).toBe(false));
});
