// Peças pequenas de WebGL2 que os players dividem: programa, alvos de desenho e texturas com mipmaps.
// Nada aqui depende do player: cada um monta as suas passadas em cima disto.

export type GL = WebGL2RenderingContext;

/** O contexto de um player: transparente, com alfa pré-multiplicado, sem MSAA nem profundidade. */
export function playerContext(canvas: HTMLCanvasElement | OffscreenCanvas): GL {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  }) as GL | null;
  if (!gl) throw new Error("WebGL2 indisponível");
  return gl;
}

/** Um programa mandado montar: os shaders ficam até a conferência (o log de erro sai deles). */
interface Pending {
  p: WebGLProgram;
  vs: WebGLShader;
  fs: WebGLShader;
}

function start(gl: GL, vertex: string, fragment: string): Pending {
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const vs = make(gl.VERTEX_SHADER, vertex);
  const fs = make(gl.FRAGMENT_SHADER, fragment);
  const p = gl.createProgram()!;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  return { p, vs, fs };
}

/** Confere a montagem (com o contexto perdido, não há o que conferir: o programa volta como está). */
function finish(gl: GL, { p, vs, fs }: Pending): WebGLProgram {
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    const bad = [vs, fs].find((s) => !gl.getShaderParameter(s, gl.COMPILE_STATUS));
    const log = bad ? `shader: ${gl.getShaderInfoLog(bad)}` : `programa: ${gl.getProgramInfoLog(p)}`;
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(p);
    throw new Error(log);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return p;
}

/** Monta um programa já: a placa para tudo até ele ficar pronto. Para montar na abertura, `programs`. */
export function program(gl: GL, vertex: string, fragment: string): WebGLProgram {
  return finish(gl, start(gl, vertex, fragment));
}

/**
 * Monta vários programas sem parar a tela. Perguntar se um programa ligou faz a placa terminar de montá-lo ali, e
 * enquanto isso ela não desenha mais nada, nem a página: os shaders do vinil e do CD levavam de 100 a 350 ms no
 * Windows, e a abertura do Tocando agora engasgava. Com KHR_parallel_shader_compile, todos se montam juntos em
 * paralelo e só são conferidos quando a placa avisa que terminou. Sem ela (o Chrome do Android não tem), um de
 * cada vez, e a tela desenha entre um e outro.
 */
export async function programs<K extends string>(gl: GL, sources: Readonly<Record<K, readonly [string, string]>>): Promise<Record<K, WebGLProgram>> {
  const keys = Object.keys(sources) as K[];
  const out = {} as Record<K, WebGLProgram>;
  const ext = gl.getExtension("KHR_parallel_shader_compile") as { COMPLETION_STATUS_KHR: number } | null;
  if (ext) {
    const pending = keys.map((k) => [k, start(gl, sources[k][0], sources[k][1])] as const);
    while (!gl.isContextLost() && pending.some(([, q]) => !gl.getProgramParameter(q.p, ext.COMPLETION_STATUS_KHR))) await new Promise((ok) => setTimeout(ok, 8));
    for (const [k, q] of pending) out[k] = finish(gl, q);
    return out;
  }
  for (const k of keys) {
    out[k] = program(gl, sources[k][0], sources[k][1]);
    await yieldTask();
  }
  return out;
}

/** Os uniformes de um programa, procurados uma vez cada. */
export function uniformsOf(gl: GL, p: WebGLProgram) {
  const cache = new Map<string, WebGLUniformLocation | null>();
  return (name: string) => {
    let loc = cache.get(name);
    if (loc === undefined) {
      loc = gl.getUniformLocation(p, name);
      cache.set(name, loc);
    }
    return loc;
  };
}

/** Formato dos alvos intermediários: meio-float quando dá; senão 8 bits, com a luz dividida por `scale`. */
export interface TargetFormat {
  internal: number;
  format: number;
  type: number;
  scale: number;
}

export function targetFormat(gl: GL): TargetFormat {
  if (gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")) {
    return { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, scale: 1 };
  }
  return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, scale: 4 };
}

export interface Target {
  fb: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

export function makeTarget(gl: GL, w: number, h: number, f: TargetFormat): Target {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fb, tex, w, h };
}

/** Um alvo com `n` imagens do mesmo tamanho, escritas juntas (o shader com `layout(location = i) out`). */
export interface Targets {
  fb: WebGLFramebuffer;
  texs: WebGLTexture[];
  w: number;
  h: number;
}

export function makeTargets(gl: GL, w: number, h: number, f: TargetFormat, n: number): Targets {
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const texs = Array.from({ length: n }, (_, i) => {
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
    return tex;
  });
  gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fb, texs, w, h };
}

export function dropTargets(gl: GL, t: Targets | null | undefined) {
  if (!t) return;
  gl.deleteFramebuffer(t.fb);
  for (const x of t.texs) gl.deleteTexture(x);
}

export function dropTarget(gl: GL, t: Target | null | undefined) {
  if (!t) return;
  gl.deleteFramebuffer(t.fb);
  gl.deleteTexture(t.tex);
}

const anisotropies = new WeakMap<GL, { ext: EXT_texture_filter_anisotropic | null; max: number }>();

/**
 * A filtragem anisotrópica, se houver (o disco inclinado continua nítido). Perguntada uma vez por contexto: cada
 * `getParameter` espera a resposta da GPU, e na abertura (com a GPU ocupada) custava 20 a 60 ms no celular.
 */
export function anisotropy(gl: GL): { ext: EXT_texture_filter_anisotropic | null; max: number } {
  let a = anisotropies.get(gl);
  if (!a) {
    const ext = gl.getExtension("EXT_texture_filter_anisotropic");
    a = { ext, max: ext ? Math.min(8, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 1 };
    anisotropies.set(gl, a);
  }
  return a;
}

/**
 * Sobe uma imagem com mipmaps. `srgb`: cor (a placa devolve em luz linear); sem: máscara. A imagem fica
 * de cabeça para baixo na textura (o ImageBitmap ignora UNPACK_FLIP_Y): o shader vira o v.
 */
export function imageTexture(gl: GL, source: TexImageSource, srgb: boolean, aniso = anisotropy(gl)): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (aniso.ext) gl.texParameterf(gl.TEXTURE_2D, aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, aniso.max);
  return tex;
}

/** Dá a vez ao resto (mensagens, o quadro da seda): o preparo de uma capa nova vai em pedaços. */
export const yieldTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Espera a GPU terminar o que já foi mandado, sem parar o worker (a cerca é olhada a cada 4 ms). */
export function gpuDone(gl: GL, limitMs = 1500): Promise<void> {
  const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  if (!s) return Promise.resolve();
  const t0 = performance.now();
  return new Promise((ok) => {
    const look = () => {
      if (gl.isContextLost() || gl.getSyncParameter(s, gl.SYNC_STATUS) === gl.SIGNALED || performance.now() - t0 > limitMs) {
        gl.deleteSync(s);
        ok();
      } else setTimeout(look, 4);
    };
    setTimeout(look, 4);
  });
}

/**
 * O primeiro uso de cada textura de alvo, uma por vez, esperando a GPU entre elas: no primeiro uso, a GPU do celular
 * prepara a textura inteira de uma vez (45 ms os três alvos de meia precisão do vinil juntos, no Adreno 610), e a tela
 * espera. Feito aqui, na montagem e aos pedaços, o primeiro quadro fica sem isso.
 */
export async function touchTargets(gl: GL, texs: readonly WebGLTexture[], alive: () => boolean): Promise<void> {
  const fb = gl.createFramebuffer();
  for (const t of texs) {
    if (!alive()) break;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    await gpuDone(gl);
  }
  gl.deleteFramebuffer(fb);
}

/** O contexto foi perdido: resolve uma vez. */
export function contextLost(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<void> {
  return new Promise<void>((resolve) => {
    (canvas as EventTarget).addEventListener(
      "webglcontextlost",
      (e) => {
        e.preventDefault();
        resolve();
      },
      { once: true },
    );
  });
}
