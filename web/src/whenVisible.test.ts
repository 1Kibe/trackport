import { describe, expect, it, vi } from "vitest";
import { whenVisible } from "./whenVisible";

function fakePage(hidden: boolean) {
  const page = Object.assign(new EventTarget(), { hidden });
  const set = (value: boolean) => {
    page.hidden = value;
    page.dispatchEvent(new Event("visibilitychange"));
  };
  return { page: page as unknown as Document, set };
}

describe("whenVisible", () => {
  it("com a página à vista, chama na hora", () => {
    const fn = vi.fn();
    whenVisible(fn, fakePage(false).page);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("com o app no fundo, espera ele voltar e chama uma vez só", () => {
    const fn = vi.fn();
    const { page, set } = fakePage(true);
    whenVisible(fn, page);
    set(true);
    expect(fn).not.toHaveBeenCalled();
    set(false);
    set(true);
    set(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("cancelado, não chama mais", () => {
    const fn = vi.fn();
    const { page, set } = fakePage(true);
    whenVisible(fn, page)();
    set(false);
    expect(fn).not.toHaveBeenCalled();
  });
});
