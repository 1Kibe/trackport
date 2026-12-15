// Uma GPU de mentira para os testes dos players: guarda o que foi criado e apagado e quantas passadas foram
// desenhadas. Também um OffscreenCanvas 2D mínimo (o ambiente dos testes é o node, sem canvas).

export interface FakeGl {
  gl: WebGL2RenderingContext;
  canvas: OffscreenCanvas & { lose(): void };
  counts: Record<string, number>;
  live: { textures: Set<object>; framebuffers: Set<object>; programs: Set<object> };
  lostContext: { called: boolean };
  /** tamanhos de textura subidos (largura x altura) */
  uploads: [number, number][];
}

export function fakeGl(width = 300, height = 300): FakeGl {
  const counts: Record<string, number> = {};
  const live = { textures: new Set<object>(), framebuffers: new Set<object>(), programs: new Set<object>() };
  const uploads: [number, number][] = [];
  const lostContext = { called: false };
  let lost = false;
  const count = (k: string) => (counts[k] = (counts[k] ?? 0) + 1);
  const listeners = new Map<string, ((e: Event) => void)[]>();
  const loseExt = {
    loseContext() {
      lostContext.called = true;
      lost = true;
    },
  };
  const impl: Record<string, unknown> = {
    createTexture: () => {
      const t = { kind: "texture" };
      live.textures.add(t);
      return t;
    },
    deleteTexture: (t: object) => live.textures.delete(t),
    createFramebuffer: () => {
      const f = { kind: "fb" };
      live.framebuffers.add(f);
      return f;
    },
    deleteFramebuffer: (f: object) => live.framebuffers.delete(f),
    createProgram: () => {
      const p = { kind: "program" };
      live.programs.add(p);
      return p;
    },
    deleteProgram: (p: object) => live.programs.delete(p),
    createShader: () => ({}),
    createVertexArray: () => ({}),
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformLocation: (_p: object, name: string) => ({ name }),
    getExtension: (name: string) => (name === "WEBGL_lose_context" ? loseExt : name === "EXT_color_buffer_float" ? {} : null),
    getParameter: () => 8,
    isContextLost: () => lost,
    drawArrays: () => count("drawArrays"),
    scissor: () => count("scissor"),
    texImage2D: (...args: unknown[]) => {
      const src = args.find((a) => typeof a === "object" && a !== null && "width" in (a as object)) as { width: number; height: number } | undefined;
      if (src) uploads.push([src.width, src.height]);
      else if (typeof args[3] === "number" && typeof args[4] === "number") uploads.push([args[3] as number, args[4] as number]);
    },
  };
  const gl = new Proxy(impl, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (/^[A-Z0-9_]+$/.test(prop)) return prop.length; // constantes: qualquer número
      return () => undefined;
    },
  }) as unknown as WebGL2RenderingContext;
  const canvas = {
    width,
    height,
    getContext: (kind: string) => (kind === "webgl2" ? gl : null),
    addEventListener(type: string, cb: (e: Event) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), cb]);
    },
    removeEventListener() {},
    lose() {
      lost = true;
      for (const cb of listeners.get("webglcontextlost") ?? []) cb({ preventDefault() {} } as Event);
    },
  } as unknown as FakeGl["canvas"];
  return { gl, canvas, counts, live, lostContext, uploads };
}

/** OffscreenCanvas e createImageBitmap mínimos (desenho 2D que não desenha nada). */
export function fake2d() {
  const ctx = new Proxy(
    {
      measureText: (t: string) => ({ width: t.length * 10 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(120), width: w, height: h }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    } as Record<string, unknown>,
    {
      get: (t, p: string) => (p in t ? t[p] : () => undefined),
      set: () => true,
    },
  );
  class FakeOffscreen {
    width: number;
    height: number;
    constructor(w: number, h: number) {
      this.width = w;
      this.height = h;
    }
    getContext() {
      return ctx;
    }
    transferToImageBitmap() {
      return { width: this.width, height: this.height, close() {} };
    }
  }
  return { OffscreenCanvas: FakeOffscreen, createImageBitmap: async () => ({ width: 1, height: 1, close() {} }) };
}
