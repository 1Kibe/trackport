import { describe, expect, it, vi } from "vitest";
import { fontHost, loadFonts } from "./fonts";
import vite from "../../vite.config.ts?raw";
import fontsSource from "./fonts.ts?raw";

describe("fontes dos players", () => {
  it("na página valem as de document.fonts; no worker, as de self.fonts", () => {
    const page = { fonts: { add() {} } as unknown as FontFaceSet };
    const worker = { fonts: { add() {} } as unknown as FontFaceSet };
    expect(fontHost({ document: page })).toBe(page);
    expect(fontHost(worker)).toBe(worker);
  });

  it("carrega cada fonte uma vez e põe no conjunto de quem desenha", async () => {
    const added: unknown[] = [];
    const load = vi.fn(function (this: unknown) {
      return Promise.resolve(this);
    });
    vi.stubGlobal(
      "FontFace",
      class {
        load = load;
        constructor(
          readonly family: string,
          readonly src: string,
        ) {}
      },
    );
    vi.stubGlobal("location", { href: "http://localhost/" });
    const host = { fonts: { add: (f: unknown) => added.push(f) } as unknown as FontFaceSet };
    const spec = [{ family: "Teste", url: "/a.woff2", weight: "700" }];
    await loadFonts(spec, host);
    await loadFonts(spec, host);
    expect(load).toHaveBeenCalledTimes(1);
    expect(added).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe("fontes dos players fora da abertura do app", () => {
  it("toda fonte que só os players usam fica fora do pré-cache (baixa quando o player é escolhido)", () => {
    const listed = JSON.parse(vite.match(/const PLAYER_FONTS = (\[[^\]]*\])/)![1]) as string[];
    const only = [...fontsSource.matchAll(/from "@fontsource\/([a-z-]+)\//g)].map((m) => m[1]);
    expect(only.length).toBeGreaterThanOrEqual(4);
    for (const name of only) expect(listed).toContain(name);
  });
});
