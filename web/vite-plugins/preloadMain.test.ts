import { describe, expect, it } from "vitest";
import { type ChunkInfo, preloadTags } from "./preloadMain";

const chunk = (fileName: string, extra: Partial<ChunkInfo> = {}): ChunkInfo => ({ type: "chunk", fileName, ...extra });

function bundle(...items: ChunkInfo[]): Record<string, ChunkInfo> {
  return Object.fromEntries(items.map((c) => [c.fileName, c]));
}

const hrefs = (tags: ReturnType<typeof preloadTags>) => tags.map((t) => `${t.attrs?.rel} ${t.attrs?.href}`);

describe("preloadTags", () => {
  it("pré-carrega a interface, o que ela importa e o CSS dela", () => {
    const b = bundle(
      chunk("assets/index-a.js", { isEntry: true, facadeModuleId: "/w/src/boot.ts", imports: ["assets/shared-c.js"] }),
      chunk("assets/main-b.js", {
        facadeModuleId: "/w/src/main.tsx",
        imports: ["assets/shared-c.js", "assets/vendor-d.js"],
        viteMetadata: { importedCss: new Set(["assets/main-b.css"]) },
      }),
      chunk("assets/shared-c.js"),
      chunk("assets/vendor-d.js", { imports: ["assets/deep-e.js"] }),
      chunk("assets/deep-e.js", { viteMetadata: { importedCss: new Set(["assets/deep-e.css"]) } }),
      { type: "asset", fileName: "assets/main-b.css" },
    );
    expect(hrefs(preloadTags(b, "/src/main.tsx", "/"))).toEqual([
      "modulepreload /assets/main-b.js",
      "modulepreload /assets/vendor-d.js",
      "modulepreload /assets/deep-e.js",
      "preload /assets/main-b.css",
      "preload /assets/deep-e.css",
    ]);
  });

  it("não repete o que o script de entrada já carrega", () => {
    const b = bundle(
      chunk("assets/index-a.js", { isEntry: true, imports: ["assets/shared-c.js"] }),
      chunk("assets/main-b.js", { facadeModuleId: "/w/src/main.tsx", imports: ["assets/shared-c.js"] }),
      chunk("assets/shared-c.js"),
    );
    expect(hrefs(preloadTags(b, "/src/main.tsx", "/"))).toEqual(["modulepreload /assets/main-b.js"]);
  });

  it("aceita caminho do Windows e respeita a base", () => {
    const b = bundle(chunk("assets/main-b.js", { facadeModuleId: "C:\\w\\src\\main.tsx" }));
    const tags = preloadTags(b, "/src/main.tsx", "/app/");
    expect(hrefs(tags)).toEqual(["modulepreload /app/assets/main-b.js"]);
    expect(tags[0]).toMatchObject({ tag: "link", injectTo: "head", attrs: { crossorigin: true } });
  });

  it("sem o pedaço da interface, não põe nada", () => {
    const b = bundle(chunk("assets/index-a.js", { isEntry: true, facadeModuleId: "/w/src/main.tsx" }));
    expect(preloadTags(b, "/src/main.tsx", "/")).toEqual([]);
  });
});
