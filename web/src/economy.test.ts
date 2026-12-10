import { describe, expect, it, vi } from "vitest";
import { createEconomy, ECONOMY_KEY, loadEconomy } from "./economy";

describe("modo economia: o que fica guardado", () => {
  it("começa desligado: sem nada guardado, com outro valor ou sem armazenamento", () => {
    expect(loadEconomy(() => null)).toBe(false);
    expect(loadEconomy(() => "0")).toBe(false);
    expect(loadEconomy(() => "sim")).toBe(false);
    expect(
      loadEconomy(() => {
        throw new Error("sem localStorage");
      }),
    ).toBe(false);
  });

  it("ligado só com '1'", () => {
    expect(loadEconomy(() => "1")).toBe(true);
  });

  it("a chave segue as preferências da interface para a pasta de dados (trackport:…)", () => {
    expect(ECONOMY_KEY).toMatch(/^trackport[-.:]/);
  });
});

describe("modo economia: a troca", () => {
  const html = () => {
    const attrs = new Set<string>();
    return {
      attrs,
      el: {
        toggleAttribute: (name: string, on: boolean) => {
          if (on) attrs.add(name);
          else attrs.delete(name);
          return on;
        },
      } as unknown as HTMLElement,
    };
  };

  it("bind marca o <html> antes do primeiro desenho, conforme o guardado", () => {
    const on = html();
    createEconomy(true, () => {}).bind(on.el);
    expect(on.attrs.has("data-economy")).toBe(true);
    const off = html();
    createEconomy(false, () => {}).bind(off.el);
    expect(off.attrs.has("data-economy")).toBe(false);
  });

  it("ligar e desligar muda na hora: guarda, troca o atributo e avisa quem ouve", () => {
    const save = vi.fn();
    const store = createEconomy(false, save);
    const root = html();
    store.bind(root.el);
    const heard = vi.fn();
    const stop = store.subscribe(heard);

    store.set(true);
    expect(store.get()).toBe(true);
    expect(save).toHaveBeenLastCalledWith(true);
    expect(root.attrs.has("data-economy")).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);

    store.set(false);
    expect(store.get()).toBe(false);
    expect(save).toHaveBeenLastCalledWith(false);
    expect(root.attrs.has("data-economy")).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);

    stop();
    store.set(true);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("escolher o mesmo valor não grava nem avisa", () => {
    const save = vi.fn();
    const store = createEconomy(true, save);
    const heard = vi.fn();
    store.subscribe(heard);
    store.set(true);
    expect(save).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
  });
});
