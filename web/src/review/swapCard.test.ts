import { describe, expect, it } from "vitest";
import type { ReviewItem } from "../types";
import { cardRows, cardTotals, noticeSummary, stateLabel, totalsLine, totalsText, trimmedNotice } from "./swapCard";

const base: ReviewItem = {
  type: "swap",
  id: "a",
  title: "Música",
  artist: "Artista",
  album: "",
  duration: 200,
  cover_url: "",
  origin: null,
  playlists: [],
  options: [],
  state: "queued",
  progress: 0,
  error: "",
};
const make = (id: string, over: Partial<ReviewItem> = {}): ReviewItem => ({ ...base, id, ...over });

describe("situação de cada música", () => {
  it("usa um rótulo por estado", () => {
    expect(stateLabel(make("a", { state: "queued" }))).toBe("Na fila");
    expect(stateLabel(make("a", { state: "pending" }))).toBe("Na fila");
    expect(stateLabel(make("a", { state: "done" }))).toBe("Concluída");
    expect(stateLabel(make("a", { state: "cancelled" }))).toBe("Cancelada");
  });

  it("mostra o progresso de quem está baixando", () => {
    expect(stateLabel(make("a", { state: "downloading", progress: 0.456 }))).toBe("Baixando 46%");
    expect(stateLabel(make("a", { state: "downloading", progress: 0 }))).toBe("Baixando");
  });

  it("no erro, mostra o motivo", () => {
    expect(stateLabel(make("a", { state: "error", error: "Sem espaço" }))).toBe("Erro: Sem espaço");
    expect(stateLabel(make("a", { state: "error", error: "" }))).toBe("Erro");
  });
});

describe("o que entra no cartão", () => {
  it("só trocas e escolhas já enviadas, não as pendências que esperam", () => {
    const rows = cardRows([
      make("a", { type: "swap", state: "done" }),
      make("b", { type: "review", state: "pending" }),
      make("c", { type: "review", state: "queued" }),
      make("d", { type: "review", state: "error" }),
      make("e", { type: "swap", state: "cancelled" }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["a", "c", "d", "e"]);
  });
});

describe("totais", () => {
  it("usam os totais do servidor quando vieram (certos mesmo com corte)", () => {
    const totals = { queued: 1, downloading: 2, done: 600, cancelled: 3, error: 4 };
    expect(cardTotals([make("a")], totals)).toEqual(totals);
  });

  it("sem totais do servidor, contam a lista", () => {
    const list = [
      make("a", { state: "queued" }),
      make("b", { state: "done" }),
      make("c", { state: "done" }),
      make("d", { state: "error" }),
      make("e", { type: "review", state: "pending" }),
    ];
    expect(cardTotals(list, null)).toEqual({ queued: 1, downloading: 0, done: 2, cancelled: 0, error: 1 });
  });

  it("o texto dos totais omite o que é zero", () => {
    expect(totalsText({ queued: 3, downloading: 1, done: 5, cancelled: 0, error: 2 })).toBe("3 na fila · 1 baixando · 5 concluídas · 2 com erro");
    expect(totalsText({ queued: 1, downloading: 0, done: 1, cancelled: 1, error: 1 })).toBe("1 na fila · 1 concluída · 1 cancelada · 1 com erro");
    expect(totalsText({ queued: 0, downloading: 0, done: 0, cancelled: 0, error: 0 })).toBe("");
  });
});

describe("aviso de corte", () => {
  it("só aparece quando alguma concluída saiu da lista", () => {
    expect(trimmedNotice(0)).toBe("");
    expect(trimmedNotice(1)).toContain("1 concluída");
    expect(trimmedNotice(30)).toContain("30 concluídas");
    expect(trimmedNotice(30)).toMatch(/mais antigas/);
  });
});

describe("aviso solto de várias trocas", () => {
  it("vira um resumo só, sem uma linha por música", () => {
    expect(noticeSummary(["done", "done", "downloading", "error"])).toBe(
      "4 trocas de áudio: 1 em andamento, 2 concluídas, 1 com erro",
    );
    expect(noticeSummary(["queued", "downloading"])).toBe("2 trocas de áudio: 2 em andamento");
    expect(noticeSummary(["done", "done", "done"])).toBe("3 trocas de áudio: 3 concluídas");
  });
});

describe("linha de totais do celular", () => {
  it("totais numa linha, sem os zeros nem as canceladas", () => {
    expect(totalsLine({ queued: 2, downloading: 1, done: 6, cancelled: 0, error: 1 })).toBe("2 na fila · 1 baixando · 6 concluídas · 1 com erro");
    expect(totalsLine({ queued: 0, downloading: 0, done: 1, cancelled: 0, error: 0 })).toBe("1 concluída");
    expect(totalsLine({ queued: 1, downloading: 0, done: 0, cancelled: 3, error: 0 })).toBe("1 na fila");
    expect(totalsLine({ queued: 0, downloading: 0, done: 0, cancelled: 0, error: 0 })).toBe("");
  });
});
