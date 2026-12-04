import { describe, expect, it } from "vitest";
import type { Cover } from "../background/cover";
import { createBackdrop, FADE_MS, type Look, VEIL_STEP, veilDue } from "./backdrop";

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
// quando muda: na troca de faixa ela anda em degraus, e o valor certo entra quando a troca acaba.
describe("camada de leitura durante a troca", () => {
  it("na troca, a camada de leitura só muda em degraus de 0,08", () => {
    expect(VEIL_STEP).toBe(0.08);
    expect(veilDue(0.35, 0.3, false)).toBe(false);
    expect(veilDue(0.38, 0.3, false)).toBe(true);
    expect(veilDue(0.22, 0.3, false)).toBe(true);
  });

  it("fora da troca, qualquer mudança vale (o fim da troca acerta o valor)", () => {
    expect(veilDue(0.31, 0.3, true)).toBe(true);
    expect(veilDue(0.3, 0.3, true)).toBe(false);
  });
});
