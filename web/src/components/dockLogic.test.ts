import { describe, expect, it } from "vitest";
import type { JobStatus, Summary } from "../types";
import { downloadProgress, downloadsDot, showControlRow } from "./dockLogic";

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

describe("downloadProgress", () => {
  const job = (status: JobStatus, done: number, total: number) => ({ status, summary: { done, total } as Summary });
  it("soma os downloads ativos (inclusive pausados) e ignora os terminados", () => {
    expect(downloadProgress([job("running", 10, 30), job("paused", 2, 10), job("done", 8, 8), job("cancelled", 1, 5)])).toEqual({ done: 12, total: 40 });
  });
  it("sem total (nada ativo, ou a lista ainda sendo lida), não há o que mostrar", () => {
    expect(downloadProgress([])).toBeNull();
    expect(downloadProgress([job("resolving", 0, 0), job("done", 3, 3)])).toBeNull();
  });
});
