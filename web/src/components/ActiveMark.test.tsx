import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const prefs = vi.hoisted(() => ({ reduce: false }));
vi.mock("motion/react", async (load) => ({
  ...(await load<typeof import("motion/react")>()),
  useReducedMotion: () => prefs.reduce,
}));

const { ActiveMark, nextSpot } = await import("./ActiveMark");

const html = (on: boolean, radius?: number) => renderToStaticMarkup(<ActiveMark on={on} layoutId="g" className="chip-active" radius={radius} />);

describe("ActiveMark", () => {
  it("só o item escolhido tem o destaque", () => {
    prefs.reduce = false;
    expect(html(true)).toContain('class="chip-active"');
    expect(html(false)).toBe("");
  });

  it("o raio vai no estilo, para o canto não deformar enquanto o destaque estica", () => {
    prefs.reduce = false;
    expect(html(true, 999)).toContain("border-radius:999px");
    expect(html(true)).not.toContain("border-radius");
  });

  it("é decorativo: leitores de tela não o anunciam", () => {
    prefs.reduce = false;
    expect(html(true)).toContain('aria-hidden="true"');
  });

  it("com movimento reduzido também aparece no escolhido, já visível no primeiro desenho", () => {
    prefs.reduce = true;
    const out = html(true);
    expect(out).toContain('class="chip-active"');
    expect(out).not.toContain("opacity:0");
    expect(html(false)).toBe("");
  });
});

describe("grupo que pode ficar sem escolha", () => {
  const a = { key: "a", shown: true, fresh: false };
  it("trocar de item desliza", () => {
    expect(nextSpot(a, "b")).toEqual({ key: "b", shown: true, fresh: false });
    expect(nextSpot(a, "a")).toBe(a);
  });
  it("sem escolha, some onde estava; o próximo aparece no lugar, sem vir deslizando de lá", () => {
    const gone = nextSpot(a, null);
    expect(gone).toEqual({ key: "a", shown: false, fresh: false });
    expect(nextSpot(gone, null)).toBe(gone);
    expect(nextSpot(gone, "b")).toEqual({ key: "b", shown: true, fresh: true });
  });
});
