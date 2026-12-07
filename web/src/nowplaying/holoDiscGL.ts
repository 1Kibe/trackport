// CD holográfico em WebGL2: a mesma imagem de holoDisc.ts (WebGPU), com a conta em holoDisc.glsl. No
// WebView do Android, um canvas WebGPU a 60 quadros por segundo gastou cerca de 50% mais CPU que o
// mesmo canvas em WebGL2, por isso o toque usa este (ver renderBackend.ts). O laço e o estado são os de
// discLoop.ts; aqui só o contexto, a textura da capa com mipmaps e o desenho. Não importa o vgpu.
import { coverBitmap, createDiscLoop, type DiscBackend, type DiscParams, type DiscTexture, FIRST_COVER, type HoloDisc } from "./discLoop";
import fragment from "./holoDisc.glsl?raw";

export const VERTEX = `#version 300 es
out vec2 uv;
void main() {
  // um triângulo que cobre a tela, com o uv do vertex stage do vgpu: (0,1), (2,1), (0,-1)
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  uv = vec2(p.x, 1.0 - p.y);
}`;

// GLSL ES 3.00: a diretiva de versão tem que ser a primeira linha. O granulado usa inteiros de 32 bits
// (o padrão de int no fragmento é mediump) e a capa precisa de sampler em precisão alta.
export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
${fragment}`;

/** Os campos de `params` em holoDisc.glsl, na ordem do struct. */
export const UNIFORMS = ["resolution", "tilt", "pointer", "hover", "spin", "flip", "time", "progress", "playing", "fade"] as const;

/** A resolução do canvas: a mesma regra do WebGPU (`surface(... dpr: [1, 1.5])`). */
export function canvasSize(clientWidth: number, clientHeight: number, devicePixelRatio: number): [number, number] {
  const dpr = Math.min(1.5, Math.max(1, devicePixelRatio));
  return [Math.max(1, Math.floor(Math.round(clientWidth * dpr))), Math.max(1, Math.floor(Math.round(clientHeight * dpr)))];
}

interface GLTexture extends DiscTexture {
  tex: WebGLTexture;
}

export async function createHoloDiscGL(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): Promise<HoloDisc> {
  // fundo transparente com alfa pré-multiplicado, como o alphaMode "premultiplied" do WebGPU
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("WebGL2 indisponível");
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader do CD: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`programa do CD: ${gl.getProgramInfoLog(program)}`);
    gl.useProgram(program);
    const u = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, `params.${n}`)])) as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;
    gl.uniform1i(gl.getUniformLocation(program, "cover"), 0);
    gl.uniform1i(gl.getUniformLocation(program, "coverPrev"), 1);
    gl.clearColor(0, 0, 0, 0);

    const makeTexture = (bitmap: ImageBitmap): GLTexture => {
      const tex = gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      // a capa e as versões reduzidas dela (mipmaps): o rótulo girando não serrilha nem cintila
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.generateMipmap(gl.TEXTURE_2D);
      bitmap.close();
      return { tex, dispose: () => gl.deleteTexture(tex) };
    };

    let cover = makeTexture(await coverBitmap(null, FIRST_COVER));
    let prev = cover;
    // a cada quadro: a capa atual na unidade 0 e a anterior na 1
    const bindCovers = () => {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cover.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, prev.tex);
    };

    // contexto perdido: o laço para, como com gpu.lost
    let loseNow: () => void = () => {};
    const lost = new Promise<void>((resolve) => (loseNow = resolve));
    const onLost = (e: Event) => {
      e.preventDefault();
      loseNow();
    };
    canvas.addEventListener("webglcontextlost", onLost);

    const resize = () => {
      const [w, h] = canvasSize(canvas.clientWidth, canvas.clientHeight, globalThis.devicePixelRatio ?? 1);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u.resolution, w, h);
    };

    const backend: DiscBackend<GLTexture> = {
      makeTexture,
      setCovers(c, p) {
        cover = c;
        prev = p;
      },
      draw(p: DiscParams) {
        if (gl.isContextLost()) return;
        gl.uniform2f(u.tilt, p.tilt[0], p.tilt[1]);
        gl.uniform2f(u.pointer, p.pointer[0], p.pointer[1]);
        gl.uniform1f(u.hover, p.hover);
        gl.uniform1f(u.spin, p.spin);
        gl.uniform1f(u.flip, p.flip);
        gl.uniform1f(u.time, p.time);
        gl.uniform1f(u.progress, p.progress);
        gl.uniform1f(u.playing, p.playing);
        gl.uniform1f(u.fade, p.fade);
        bindCovers();
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      onResize(cb) {
        const notify = () => {
          resize();
          cb();
        };
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(notify) : null;
        observer?.observe(canvas);
        window.addEventListener("resize", notify);
        notify(); // avisa uma vez na hora do registro, como o onResize do vgpu
        return () => {
          observer?.disconnect();
          window.removeEventListener("resize", notify);
        };
      },
      lost,
      dispose(live) {
        canvas.removeEventListener("webglcontextlost", onLost);
        for (const t of live) t.dispose();
        gl.deleteProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        release();
      },
    };
    resize();
    return createDiscLoop(canvas, opts, backend, cover);
  } catch (err) {
    release();
    throw err;
  }
}
