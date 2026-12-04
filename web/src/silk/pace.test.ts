import { describe, expect, it } from "vitest";
import { due, IDLE_AFTER_MS, silkFps, silkTime } from "./pace";

const base = { reduced: false, focused: true, idleMs: 0, reacting: false, touch: false };

describe("quadros por segundo da seda", () => {
  it("no computador: 30 enquanto a pessoa mexe e 15 depois de 5 s parada", () => {
    expect(silkFps(base)).toBe(30);
    expect(silkFps({ ...base, idleMs: IDLE_AFTER_MS - 1 })).toBe(30);
    expect(silkFps({ ...base, idleMs: IDLE_AFTER_MS })).toBe(15);
  });

  it("no celular: 20 enquanto a pessoa toca e 15 parada", () => {
    expect(silkFps({ ...base, touch: true })).toBe(20);
    expect(silkFps({ ...base, touch: true, idleMs: IDLE_AFTER_MS })).toBe(15);
  });

  it("reagindo à música que toca, fica no máximo mesmo parada", () => {
    expect(silkFps({ ...base, reacting: true, idleMs: 60_000 })).toBe(30);
    expect(silkFps({ ...base, reacting: true, touch: true, idleMs: 60_000 })).toBe(20);
  });

  it("congela sem foco e com movimento reduzido", () => {
    expect(silkFps({ ...base, focused: false })).toBe(0);
    expect(silkFps({ ...base, focused: false, reacting: true })).toBe(0);
    expect(silkFps({ ...base, reduced: true })).toBe(0);
  });
});

describe("hora do próximo quadro", () => {
  it("a 30 qps, desenha a cada 2 quadros de uma tela de 60 Hz e a cada 4 de uma de 120 Hz", () => {
    expect(due(16.7, 0, 30)).toBe(false); // 60 Hz: 1 quadro
    expect(due(33.3, 0, 30)).toBe(true); // 60 Hz: 2 quadros, ou 120 Hz: 4
    expect(due(25, 0, 30)).toBe(false); // 120 Hz: 3 quadros
  });

  it("a 15 qps, a cada 4 quadros de 60 Hz, mesmo com o quadro chegando um pouco adiantado", () => {
    expect(due(50, 0, 15)).toBe(false);
    expect(due(66.0, 0, 15)).toBe(true);
  });

  it("parada (0 qps) nunca avança", () => {
    expect(due(10_000, 0, 0)).toBe(false);
  });
});

// Rolar e trocar de capa redesenham só o vidro: a seda (o campo) fica como está até o próximo compasso.
describe("tempo da seda", () => {
  it("o tempo da seda só anda no compasso dela; com movimento reduzido fica em 45", () => {
    expect(silkTime({ tick: true, still: false, clock: 12.3, time: 12 })).toBe(12.3);
    expect(silkTime({ tick: false, still: false, clock: 12.3, time: 12 })).toBe(12);
    expect(silkTime({ tick: false, still: true, clock: 12.3, time: 12 })).toBe(45);
  });
});
