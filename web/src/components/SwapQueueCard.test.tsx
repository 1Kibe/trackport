import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewContext, type ReviewCtx } from "../review/context";
import type { ReviewItem } from "../types";
import { renderPhone } from "./phoneTest";
import { SwapQueueCard } from "./SwapQueueCard";

const item = (id: string, over: Partial<ReviewItem>): ReviewItem => ({
  type: "swap",
  id,
  title: `Música ${id}`,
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
  ...over,
});

function render(items: ReviewItem[], over: Partial<ReviewCtx> = {}) {
  const value = { items, totals: null, trimmed: 0, local: true, ...over } as unknown as ReviewCtx;
  return renderToStaticMarkup(
    <ReviewContext.Provider value={value}>
      <SwapQueueCard />
    </ReviewContext.Provider>,
  );
}

describe("cartão Escolhas e trocas de áudio", () => {
  it("não aparece sem escolhas nem trocas", () => {
    expect(render([])).toBe("");
    expect(render([item("a", { type: "review", state: "pending" })])).toBe("");
  });

  it("mostra a situação de cada música, os totais e o motivo do erro", () => {
    const html = render([
      item("a", { state: "downloading", progress: 0.5 }),
      item("b", { state: "queued" }),
      item("c", { state: "error", error: "Sem espaço" }),
      item("d", { state: "done" }),
      item("e", { state: "cancelled" }),
    ]);
    expect(html).toContain("Baixando 50%");
    expect(html).toContain("Na fila");
    expect(html).toContain("Erro: Sem espaço");
    expect(html).toContain("Concluída");
    expect(html).toContain("Cancelada");
    expect(html).toContain("1 na fila · 1 baixando · 1 concluída · 1 cancelada · 1 com erro");
  });

  it("neste computador oferece as ações; nos outros aparelhos, só mostra", () => {
    const items = [item("a", { state: "queued" }), item("c", { state: "error", error: "x" })];
    const here = render(items);
    expect(here).toContain("Cancelar as da fila");
    expect(here).toContain("Limpar concluídas");
    expect(here).toContain("Tentar de novo");
    const away = render(items, { local: false });
    expect(away).not.toContain("Cancelar as da fila");
    expect(away).not.toContain("Limpar concluídas");
    expect(away).not.toContain("Tentar de novo");
    expect(away).toContain("Na fila");
  });

  it("usa os totais do servidor e avisa quando concluídas saíram da lista", () => {
    const html = render([item("a", { state: "done" })], { totals: { queued: 0, downloading: 0, done: 501, cancelled: 0, error: 0 }, trimmed: 1 });
    expect(html).toContain("501 concluídas");
    expect(html).toContain("1 concluída mais antiga saiu");
  });
});

describe("cartão de trocas no celular", () => {
  const value = (items: ReviewItem[]) =>
    ({ items, totals: null, trimmed: 0, local: true }) as unknown as ReviewCtx;
  const phone = (items: ReviewItem[]) =>
    renderPhone(
      <ReviewContext.Provider value={value(items)}>
        <SwapQueueCard />
      </ReviewContext.Provider>,
    );
  const items = [item("a", { state: "queued" }), item("b", { state: "error", error: "x" }), item("c", { state: "cancelled" })];
  it("é soft-card, sem pane nem glass", () => {
    const html = phone(items);
    expect(html).toContain("soft-card");
    expect(html).not.toMatch(/\bpane\b/);
    expect(html).not.toMatch(/\bglass\b/);
  });
  it("mostra a linha de totais (sem as canceladas) e as ações como chips", () => {
    const html = phone(items);
    expect(html).toContain("1 na fila · 1 com erro");
    expect(html).not.toContain("1 cancelada ·");
    expect(html).toMatch(/class="chip-btn[^"]*"[^>]*>Cancelar as da fila/);
    expect(html).toMatch(/class="chip-btn[^"]*"[^>]*>Limpar concluídas/);
    expect(html).toContain("Tentar de novo");
  });
  it("o desktop continua com o vidro do shader", () => {
    expect(render(items)).toContain("panel glass compact");
  });
});

describe("cartão de trocas no desktop", () => {
  it("linhas em tabela: capa, título sobre artista, situação e a ação na última coluna", () => {
    const html = render([item("a", { state: "queued" }), item("c", { state: "error", error: "x" })]);
    expect(html.match(/class="swap-row-cover"/g)).toHaveLength(2);
    expect(html).toMatch(/class="swap-row-act"><button[^>]*class="chip-btn"[^>]*>Tentar de novo/);
    expect(html).not.toContain(" · Artista");
  });
  it("as ações do cartão são chips", () => {
    const html = render([item("a", { state: "queued" })]);
    expect(html).toMatch(/class="chip-btn"[^>]*>Cancelar as da fila/);
    expect(html).toMatch(/class="chip-btn"[^>]*>Limpar concluídas/);
  });
  it("capa: a da faixa quando há; na troca sem ela, a da biblioteca", () => {
    expect(render([item("aa", { type: "swap" })])).toContain('src="/api/library/cover/aa"');
    const remote = render([item("b", { type: "review", state: "queued", cover_url: "https://exemplo.invalid/c.jpg" })]);
    expect(remote).toContain('src="https://exemplo.invalid/c.jpg"');
    expect(remote).toContain("no-referrer");
  });
});
