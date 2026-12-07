// Qual desenho a GPU usa, a mesma escolha para a seda de fundo e para o CD do "Tocando agora".
// `?render=webgpu|webgl|css` força um modo. Sem isso: no toque (celular, tablet) vale o WebGL2, que
// custou bem menos de CPU que o WebGPU no WebView do Android com a mesma imagem; no resto, WebGPU
// quando existe e WebGL2 como reserva.
export type RenderMode = "webgpu" | "webgl" | "css";

export interface RenderEnv {
  /** Texto de `location.search`. */
  search: string;
  hasWebGPU: boolean;
  hasWebGL2: boolean;
  /** Tela de toque sem passar o mouse: `(hover: none) and (pointer: coarse)`. */
  touch: boolean;
}

/** Lê o ambiente do navegador (sem criar contexto nenhum: só vê se a API existe). */
export function readRenderEnv(): RenderEnv {
  const touch = typeof matchMedia === "function" && matchMedia("(hover: none) and (pointer: coarse)").matches;
  return {
    search: typeof location === "undefined" ? "" : location.search,
    hasWebGPU: typeof navigator !== "undefined" && "gpu" in navigator,
    hasWebGL2: typeof WebGL2RenderingContext !== "undefined",
    touch,
  };
}

/** Os modos a tentar, do preferido ao último recurso. Vazio: nenhuma GPU, fica o CSS. */
export function renderOrder(env: RenderEnv): RenderMode[] {
  const forced = new URLSearchParams(env.search).get("render");
  if (forced === "webgpu" || forced === "webgl" || forced === "css") return [forced];
  const modes: RenderMode[] = [];
  if (env.touch && env.hasWebGL2) modes.push("webgl");
  if (env.hasWebGPU) modes.push("webgpu");
  if (env.hasWebGL2 && !modes.includes("webgl")) modes.push("webgl");
  return modes;
}

/** O modo escolhido; "css" quando não há GPU. */
export function chooseRender(env: RenderEnv = readRenderEnv()): RenderMode {
  return renderOrder(env)[0] ?? "css";
}
