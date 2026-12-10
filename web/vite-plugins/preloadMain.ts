// O boot.ts só importa a interface (main.tsx) depois que as preferências voltam do servidor. Sem aviso,
// o navegador só começa a baixar o main-*.js (o maior arquivo) nessa hora. Este plugin põe no index.html
// o pré-carregamento dele, dos pedaços que ele importa e do CSS dele: tudo baixa (e o JS já compila)
// enquanto as preferências chegam, e o import do boot.ts acha tudo pronto. Nada roda antes da hora:
// modulepreload só baixa e compila, e o preload do CSS só baixa (quem aplica é o próprio import).
import type { HtmlTagDescriptor, Plugin } from "vite";

/** O que o plugin usa de cada pedaço do build (OutputChunk do Rollup/Rolldown). */
export interface ChunkInfo {
  type: "chunk" | "asset";
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
  imports?: string[];
  viteMetadata?: { importedCss?: Set<string> };
}

/** Os pedaços que `start` importa direto ou por tabela, ele incluso. */
function closure(bundle: Record<string, ChunkInfo>, start: string, into = new Set<string>()): Set<string> {
  if (into.has(start)) return into;
  const chunk = bundle[start];
  if (!chunk || chunk.type !== "chunk") return into;
  into.add(start);
  for (const dep of chunk.imports ?? []) closure(bundle, dep, into);
  return into;
}

/**
 * As tags de pré-carregamento do pedaço cujo módulo de entrada termina em `module` (por exemplo
 * "/src/main.tsx"). Ficam de fora os pedaços que a página já carrega pelo script de entrada.
 */
export function preloadTags(bundle: Record<string, ChunkInfo>, module: string, base: string): HtmlTagDescriptor[] {
  const chunks = Object.values(bundle);
  const target = chunks.find(
    (c) => c.type === "chunk" && !c.isEntry && c.facadeModuleId?.replaceAll("\\", "/").endsWith(module),
  );
  if (!target) return [];
  const loaded = new Set<string>();
  for (const c of chunks) if (c.type === "chunk" && c.isEntry) closure(bundle, c.fileName, loaded);
  const wanted = [...closure(bundle, target.fileName)].filter((name) => !loaded.has(name));
  const css = new Set<string>();
  for (const name of wanted) for (const file of bundle[name].viteMetadata?.importedCss ?? []) css.add(file);
  // crossorigin igual ao do pré-carregamento do próprio Vite: senão o navegador baixa de novo
  const link = (attrs: Record<string, string | boolean>): HtmlTagDescriptor => ({
    tag: "link",
    attrs: { ...attrs, crossorigin: true },
    injectTo: "head",
  });
  return [
    ...wanted.map((name) => link({ rel: "modulepreload", href: base + name })),
    ...[...css].map((file) => link({ rel: "preload", as: "style", href: base + file })),
  ];
}

/** Plugin do build: pré-carrega no index.html o pedaço de `module` (ver o começo do arquivo). */
export function preloadMain(module = "/src/main.tsx"): Plugin {
  let base = "/";
  return {
    name: "trackport:preload-main",
    apply: "build",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        return ctx.bundle ? preloadTags(ctx.bundle as Record<string, ChunkInfo>, module, base) : [];
      },
    },
  };
}
