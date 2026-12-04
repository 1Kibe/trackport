import { describe, expect, it } from "vitest";
import type { Cover } from "../background/cover";
import { createBackdrop, FADE_MS, type Look, VEIL_STEP, veilAt } from "./backdrop";

const look = (): Look => ({ cover: {} as Cover });

describe("troca suave do fundo", () => {
  it("começa parado, sem capa", () => {
    const b = createBackdrop();
    expect(b.sample(0)).toMatchObject({ t: 1, fading: false });
    expect(b.current().cover).toBeNull();
  });

  it("a troca leva FADE_MS (0,8 s), suavizada, e termina parada", () => {
    expect(FADE_MS).toBe(800);
    const b = createBackdrop();
    const a = look();
    b.go(a, 1000, false);
    expect(b.sample(1000)).toMatchObject({ t: 0, fading: true });
    expect(b.sample(1000 + FADE_MS / 2).t).toBeCloseTo(0.5, 5);
    expect(b.sample(1000 + FADE_MS / 4).t).toBeLessThan(0.25);
    const end = b.sample(1000 + FADE_MS);
    expect(end).toMatchObject({ t: 1, fading: false });
    expect(end.to).toBe(a);
    expect(end.from.cover).toBeNull();
  });

  it("instantâneo (movimento reduzido ou primeiro desenho): já chega pronto", () => {
    const b = createBackdrop();
    const a = look();
    b.go(a, 500, true);
    expect(b.sample(500)).toMatchObject({ t: 1, fading: false });
    expect(b.current()).toBe(a);
  });

  it("repetir a mesma capa não reinicia a troca", () => {
    const b = createBackdrop();
    const a = look();
    b.go(a, 0, false);
    expect(b.go({ cover: a.cover }, 400, false)).toBe(false);
    expect(b.sample(400).t).toBeCloseTo(0.5, 5);
  });

  it("trocar no meio: a mais nova vence e parte da capa anterior", () => {
    const b = createBackdrop();
    const first = look();
    const second = look();
    b.go(first, 0, false);
    b.go(second, 300, false);
    const s = b.sample(300);
    expect(s.t).toBe(0);
    expect(s.from).toBe(first);
    expect(s.to).toBe(second);
    expect(b.sample(300 + FADE_MS)).toMatchObject({ t: 1, fading: false });
  });

  it("t fica sempre entre 0 e 1, mesmo com o relógio antes do começo", () => {
    const b = createBackdrop();
    b.go(look(), 1000, false);
    for (const now of [-5000, 0, 999, 1000, 1400, 1800, 99999]) {
      const { t } = b.sample(now);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1);
    }
  });

  it("voltar para a seda padrão também é uma troca suave", () => {
    const b = createBackdrop();
    const a = look();
    b.go(a, 0, true);
    b.go({ cover: null }, 100, false);
    const s = b.sample(100 + FADE_MS / 2);
    expect(s.fading).toBe(true);
    expect(s.from).toBe(a);
    expect(s.to.cover).toBeNull();
  });
});

// A camada de leitura (--music-veil) redesenha as sombras de todas as letras e ícones do Tocando agora
// quando muda: na troca de faixa ela anda em poucos degraus iguais, presos ao progresso da troca.
describe("camada de leitura durante a troca", () => {
  /** Os valores distintos que a camada assume numa troca de `from` para `to`, com t de 0 a 1. */
  const writes = (from: number, to: number) => {
    const seen: { t: number; v: number }[] = [];
    for (let i = 0; i <= 1000; i++) {
      const t = i / 1000;
      const v = veilAt(from, to, t);
      if (!seen.length || seen[seen.length - 1].v !== v) seen.push({ t, v });
    }
    return seen;
  };

  it("começa no valor de antes e termina no exato", () => {
    expect(veilAt(0.3, 0.5, 0)).toBe(0.3);
    expect(veilAt(0.3, 0.5, 1)).toBe(0.5);
    expect(veilAt(0.42, 0.42, 0.5)).toBe(0.42);
  });

  it("capas parecidas: muda no meio da troca, não depois que o vidro parou", () => {
    // antes, uma diferença menor que um degrau ficava parada e pulava inteira no fim
    const w = writes(0.3, 0.36);
    expect(w.map((x) => x.v)).toEqual([0.3, 0.36]);
    expect(w[1].t).toBeCloseTo(0.5, 2);
  });

  it("diferença grande: degraus iguais de no máximo VEIL_STEP, o último antes do fim", () => {
    expect(VEIL_STEP).toBe(0.08);
    const w = writes(0, 0.45);
    const steps = w.slice(1).map((x, i) => x.v - w[i].v);
    expect(steps.length).toBe(6);
    for (const s of steps) {
      expect(s).toBeCloseTo(0.075, 9);
      expect(s).toBeLessThanOrEqual(VEIL_STEP);
    }
    expect(w[w.length - 1].v).toBe(0.45);
    expect(w[w.length - 1].t).toBeLessThan(1);
  });

  it("também descendo", () => {
    const w = writes(0.5, 0.1);
    expect(w[w.length - 1].v).toBe(0.1);
    expect(w.every((x, i) => i === 0 || x.v < w[i - 1].v)).toBe(true);
    expect(w.length - 1).toBe(5);
  });
});
