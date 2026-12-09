import { describe, expect, it } from "vitest";
import { createBackStack, type HistoryLike } from "./backStack";

function fake() {
  const h = { pushes: 0, backs: 0, state: null as unknown, pushState: () => { h.pushes++; }, back: () => { h.backs++; } };
  return h satisfies HistoryLike & { pushes: number; backs: number };
}

describe("pilha do voltar", () => {
  it("voltar fecha a camada de cima", () => {
    const s = createBackStack(fake());
    const log: string[] = [];
    s.open("np", () => log.push("np"));
    s.open("sheet", () => log.push("sheet"));
    s.pop();
    expect(log).toEqual(["sheet"]);
  });

  it("fechar pelo X consome a entrada e o pop seguinte é ignorado", () => {
    const h = fake();
    const s = createBackStack(h);
    const log: string[] = [];
    s.open("np", () => log.push("np"));
    s.closed("np");
    expect(h.backs).toBe(1);
    s.pop();
    expect(log).toEqual([]);
  });

  it("pilha vazia: pop não faz nada", () => {
    const h = fake();
    const s = createBackStack(h);
    expect(() => s.pop()).not.toThrow();
    expect(h.backs).toBe(0);
  });

  it("reabrir a mesma camada não duplica entrada", () => {
    const h = fake();
    const s = createBackStack(h);
    s.open("np", () => {});
    s.open("np", () => {});
    expect(h.pushes).toBe(1);
  });

  it("voltar fecha e o closed seguinte não chama back", () => {
    const h = fake();
    const s = createBackStack(h);
    s.open("np", () => s.closed("np"));
    s.pop();
    expect(h.backs).toBe(0);
  });

  it("duas camadas fechadas pela interface ignoram dois pops", () => {
    const s = createBackStack(fake());
    const log: string[] = [];
    s.open("np", () => log.push("np"));
    s.open("sheet", () => log.push("sheet"));
    s.closed("sheet");
    s.closed("np");
    s.pop();
    s.pop();
    expect(log).toEqual([]);
  });

  it("fechar uma camada que não é a de cima tira a entrada dela e chama back uma vez", () => {
    const h = fake();
    const s = createBackStack(h);
    const log: string[] = [];
    s.open("np", () => log.push("np"));
    s.open("sheet", () => log.push("sheet"));
    s.closed("np");
    expect(h.backs).toBe(1);
    s.pop(); // o pop do back acima
    s.pop();
    expect(log).toEqual(["sheet"]);
  });

  it("entrada velha de camada ao abrir é pulada", () => {
    const h = fake();
    h.state = { layer: "x" };
    const s = createBackStack(h);
    expect(h.backs).toBe(1);
    h.state = null;
    s.pop();
    expect(h.backs).toBe(1);
  });

  it("duas entradas velhas seguidas são puladas", () => {
    const h = fake();
    h.state = { layer: "x" };
    const s = createBackStack(h);
    expect(h.backs).toBe(1);
    s.pop();
    expect(h.backs).toBe(2);
    h.state = null;
    s.pop();
    expect(h.backs).toBe(2);
  });
});
