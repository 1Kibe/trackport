// A base dos dois CDs novos (Só o CD e CD player): o contexto WebGL2, a capa e as letras de cada música, as
// cores da capa (com a troca aos poucos) e as passadas de cada quadro desenhado: o disco em três (a luz em
// meia resolução, os reflexos nítidos e o disco; cdShaders.ts diz por quê), o brilho (1/4), quatro borrões
// (1/4) e o quadro final (tamanho cheio). Cada CD entra com o seu `StageKind`:
// onde fica a câmera, a pose do disco, o que mais o shader lê e o que mais precisa desenhar antes.
import { type CoverHow, coverBitmap, createDiscLoop, type DiscBackend, type DiscLoop, type DiscParams, type DiscSignal, type DiscTexture, FIRST_COVER } from "../../nowplaying/discLoop";
import type { CoverSamples } from "../../nowplaying/coverSamples";
import { type Cadence, gpuPace } from "../../nowplaying/discPace";
import type { Quality } from "../../nowplaying/discQuality";
import { layoutSize, type SizeSource } from "../../nowplaying/discSize";
import { DISC_FONTS, loadFonts } from "../fonts";
import { type Frame, frameFit } from "../frames";
import { contextLost, dropTarget, dropTargets, type GL, imageTexture, makeTarget, makeTargets, playerContext, program, programs, type Target, type TargetFormat, type Targets, targetFormat, uniformsOf, yieldTask } from "../gl";
import { CENTER_SAMPLE, centerColor, cdInk, GROUP_SAMPLE, palette, type RGB, toLinear, vinylTheme } from "../palette";
import { labelCanvas, wearCanvas } from "./cdLabels";
import { BLUR_F, BRIGHT_F, DISC_OUTPUTS, DISC_UNIT, type DiscPass, LID_ROOM_UNIT, discShader, discTable, FINAL_F, LIGHT_UNIT, LIGHTS, LUT_H, LUT_UNIT, LUT_W, SCREEN_V, SHARP_UNIT, UNDER_UNIT } from "./cdShaders";

/** Passadas por quadro desenhado (para conferir nos testes e no resumo); o CD player tem duas a mais (cdShaders.ts). */
export const PASSES_PER_FRAME = 9;
export const DEVICE_PASSES_PER_FRAME = 12;

/** A cor média da seda escura padrão, em luz linear (sem outra estimativa). */
export const DEFAULT_BACKDROP: RGB = [0.012, 0.012, 0.03];

/** As cores de uma capa, já em luz linear. */
export interface DiscColors {
  /** cor do plástico na borda (a do vinil) */
  tint: RGB;
  /** a tinta do CD (a cor do plástico do CD player) */
  ink: RGB;
  center: RGB;
  letter: RGB;
  /** luz ambiente da sala, puxada para a cor da capa */
  ambient: RGB;
  /** o abajur da sala, com a cor da capa */
  lamp: RGB;
}

export interface CoverPixels {
  data: ArrayLike<number>;
  width: number;
}

/** Cores do disco a partir das amostras da capa. */
export function discColors(groupsPx: CoverPixels, centerPx: CoverPixels): DiscColors {
  const p = palette(groupsPx);
  const tint = toLinear(vinylTheme(p).vinyl);
  const c = centerColor(p, centerPx);
  const high = Math.max(tint[0], tint[1], tint[2], 0.02);
  const x = tint.map((v) => v / high);
  return {
    tint,
    ink: toLinear(cdInk(p)),
    center: toLinear(c.color),
    letter: toLinear(c.letter),
    ambient: [0.11 + 0.13 * x[0], 0.115 + 0.13 * x[1], 0.13 + 0.13 * x[2]],
    lamp: x.map((v) => (0.4 + 0.9 * v) * LIGHTS[2].f) as RGB,
  };
}

export const lerp3 = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const mixDiscColors = (a: DiscColors, b: DiscColors, t: number): DiscColors => ({
  tint: lerp3(a.tint, b.tint, t),
  ink: lerp3(a.ink, b.ink, t),
  center: lerp3(a.center, b.center, t),
  letter: lerp3(a.letter, b.letter, t),
  ambient: lerp3(a.ambient, b.ambient, t),
  lamp: lerp3(a.lamp, b.lamp, t),
});

/** As amostras pequenas da capa que as cores leem: as da página (`given`), ou, sem elas, tiradas da textura. */
export function coverSamples(bitmap: ImageBitmap, given?: CoverSamples): CoverSamples {
  if (given) return given;
  const read = (n: number) => {
    const c = new OffscreenCanvas(n, n);
    const g = c.getContext("2d", { willReadFrequently: true })!;
    // redução pela média da área: a amostra não depende de quais pixels caem na grade (a cor do centro fica estável)
    g.imageSmoothingQuality = "high";
    g.drawImage(bitmap, 0, 0, n, n);
    return { data: g.getImageData(0, 0, n, n).data, width: n };
  };
  return { groups: read(GROUP_SAMPLE), center: read(CENTER_SAMPLE) };
}

/** As luzes da sala em volta do disco, já com os comprimentos (no disco solto, a sala não gira). */
export function roomLights() {
  const norm = (v: readonly number[]) => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  return LIGHTS.map(({ c, a, b, k, f }) => {
    const C = norm(c);
    const len = Math.hypot(a[0], a[1], a[2]);
    const d = a[0] * C[0] + a[1] * C[1] + a[2] * C[2];
    const An = norm([a[0] - C[0] * d, a[1] - C[1] * d, a[2] - C[2] * d]);
    const A = An.map((v) => v * len);
    const B = [C[1] * An[2] - C[2] * An[1], C[2] * An[0] - C[0] * An[2], C[0] * An[1] - C[1] * An[0]].map((v) => v * b);
    return { C, A, B, K: k.map((v) => v * f) };
  });
}

/** Onde o shader lê o raio de cada pixel: câmera em (0, 0, camZ) olhando para -z, com o centro deslocado. */
export interface DiscCamera {
  camZ: number;
  ray: [number, number, number, number];
}

/**
 * Onde a câmera fica para o objeto caber no quadro do canvas (frames.ts). `halfFov`: metade do ângulo de
 * visão (graus). Com `distance` (mm), a perspectiva é a dessa distância e o ângulo se ajusta ao quadro.
 */
export function discCamera(w: number, h: number, frame: Frame, halfFov = 12, distance?: number): DiscCamera {
  const place = frameFit(w, h, frame);
  const s0 = place.scale / 60; // pixels por milímetro
  const tan = distance ? h / (2 * s0 * distance) : Math.tan((halfFov * Math.PI) / 180);
  return {
    camZ: h / (2 * tan * s0),
    ray: [tan * (w / h), tan, -(place.cx * 2 - 1), -(1 - place.cy * 2)],
  };
}

/** Escreve os uniformes do disco (o programa já está em uso). */
export interface UniformSetter {
  f1(name: string, v: number): void;
  f3(name: string, v: readonly number[]): void;
  f3v(name: string, v: readonly number[]): void;
  f4(name: string, v: readonly [number, number, number, number]): void;
  m3(name: string, v: readonly number[]): void;
  /** liga uma textura numa unidade (as de 0 a 4 são da base); `null` deixa a unidade vazia */
  tex(name: string, t: WebGLTexture | null, unit: number): void;
}

export interface StageContext {
  gl: GL;
  fmt: TargetFormat;
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** o tamanho do canvas agora, em pixels */
  size(): readonly [number, number];
}

/** O que muda de um CD para o outro. `C`: as cores de uma capa (as do disco e, no aparelho, as dele). */
export interface StageKind<C extends DiscColors> {
  /** o disco dentro do CD player (cdShaders.ts: o shader lê o corpo, a tampa e o visor) */
  device: boolean;
  colors(groups: CoverPixels, center: CoverPixels): C;
  mix(a: C, b: C, t: number): C;
  /** a pose, as luzes e o que mais o shader do disco lê */
  uniforms(p: DiscParams, shown: C, set: UniformSetter, w: number, h: number): void;
  /**
   * antes das passadas do disco (o CD player redesenha o aparelho aqui, se mudou); `song`: a música da capa à vista;
   * `late`: quantos quadros de passo o quadro anterior atrasou na GPU (o refino do aparelho se ajusta por ele)
   */
  prepare?(p: DiscParams, shown: C, w: number, h: number, song: Song, late: number): void;
  resize?(w: number, h: number): void;
  /** algo ainda mudando sozinho: o laço não dorme */
  busy?(): boolean;
  /** a imagem ainda está sendo montada (o aparelho juntando quadros): não conta para o degrau de resolução */
  settling?(): boolean;
  /** muda a cada vez que o aparelho redesenha as imagens dele (as passadas guardadas do CD player se refazem) */
  images?(): number;
  /**
   * Onde cabe tudo o que muda quando só o disco gira (e o andamento anda), em pixels do canvas, com a origem
   * embaixo: [x, y, largura, altura]. Com ele, um quadro em que só isso mudou refaz as passadas do disco só nessa
   * área; o resto dos alvos fica como estava. Sem ele (o Só o CD balança inteiro com o giro), tudo se refaz.
   */
  region?(w: number, h: number): readonly [number, number, number, number];
  /** depois de o contexto ter mexido em textura fora do desenho (o three.js precisa saber) */
  touched?(): void;
  dispose?(): void;
  backend?: Pick<DiscBackend<DiscTexture>, "pointer" | "click" | "leave" | "flip" | "swap" | "showsTime">;
}

/** A música de uma capa: o que se lê no disco e, no visor do CD player, a faixa e a duração. */
export type Song = NonNullable<CoverHow["label"]>;

export interface StageOptions {
  reducedMotion: boolean;
  size?: SizeSource;
  cadence?: Cadence;
  quality?: Quality;
  backdrop?: RGB;
  /** o que o desenho pede à página (as teclas do CD player) */
  onSignal?: (signal: DiscSignal) => void;
}

interface CdSet<C> extends DiscTexture {
  cover: WebGLTexture;
  label: WebGLTexture;
  colors: C;
  song: Song;
}

/** Monta um CD novo no canvas. `kind` é criado depois do contexto (o CD player prepara o aparelho ali). */
export async function createDiscStage<C extends DiscColors>(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  opts: StageOptions,
  makeKind: (ctx: StageContext) => Promise<StageKind<C>> | StageKind<C>,
): Promise<DiscLoop> {
  const size = opts.size ?? layoutSize(canvas as HTMLCanvasElement);
  const gl: GL = playerContext(canvas);
  let released = false;
  let kind: StageKind<C> | null = null;
  const release = () => {
    if (released) return;
    released = true;
    kind?.dispose?.();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const fmt = targetFormat(gl);
    const lost = contextLost(canvas);
    // as letras do disco e as do aparelho (desenhadas ao montá-lo) precisam das fontes já carregadas
    await loadFonts(DISC_FONTS);
    kind = await makeKind({ gl, fmt, canvas, size: () => size.current });
    const k = kind;
    // um programa por passada e por face; os da face de baixo, só quando ela aparece pela primeira vez
    const discProgs = new Map<string, { prog: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }>();
    // as passadas do aparelho (a caixa, a sala na tampa e a tampa) são as mesmas nas duas faces do disco
    const progKey = (pass: DiscPass, back: boolean) => (back && pass !== "under" && pass !== "lidroom" && pass !== "lid" ? `${pass}-back` : pass);
    const keep = (key: string, prog: WebGLProgram) => {
      const d = { prog, at: uniformsOf(gl, prog) };
      discProgs.set(key, d);
      return d;
    };
    const discProgram = (pass: DiscPass, back: boolean) => {
      const key = progKey(pass, back);
      return discProgs.get(key) ?? keep(key, program(gl, SCREEN_V, discShader(k.device, pass, back)));
    };
    const front = k.device ? (["light", "sharp", "under", "lidroom", "final", "lid"] as const) : (["light", "sharp", "final"] as const);
    // a face da frente e o brilho se montam sem parar a tela (programs, em gl.ts)
    const built = await programs(gl, {
      ...(Object.fromEntries(front.map((pass) => [pass, [SCREEN_V, discShader(k.device, pass, false)]])) as Record<DiscPass, [string, string]>),
      "@bright": [SCREEN_V, BRIGHT_F],
      "@blur": [SCREEN_V, BLUR_F],
      "@final": [SCREEN_V, FINAL_F],
    });
    for (const pass of front) keep(pass, built[pass]);
    const progs = { bright: built["@bright"], blur: built["@blur"], final: built["@final"] };
    // a face de baixo aparece na primeira troca de música, com o disco virando: monta já, sem esperar por ela nem
    // parar a tela (montada só na hora, a volta do disco engasgava). Se a troca vier antes, discProgram monta na hora
    const backs = front.filter((pass) => progKey(pass, true) !== pass);
    void programs(gl, Object.fromEntries(backs.map((pass) => [progKey(pass, true), [SCREEN_V, discShader(k.device, pass, true)] as const]))).then(
      (made) => {
        for (const [key, prog] of Object.entries(made)) {
          if (released || discProgs.has(key)) gl.deleteProgram(prog);
          else keep(key, prog);
        }
      },
      () => {}, // com erro, discProgram monta na hora e mostra o erro
    );
    const u = {
      bright: uniformsOf(gl, progs.bright),
      blur: uniformsOf(gl, progs.blur),
      final: uniformsOf(gl, progs.final),
    };
    const vao = gl.createVertexArray();
    const wear = imageTexture(gl, wearCanvas(), false);
    const lut = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, lut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, LUT_W, LUT_H, 0, gl.RGBA, gl.FLOAT, discTable());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    k.touched?.();

    let backdrop: RGB = opts.backdrop ?? DEFAULT_BACKDROP;
    // capa subida esperando as letras: se o CD for desfeito nesse meio, ela sai junto
    let dead = false;
    const inflight = new Set<WebGLTexture>();
    const makeSet = async (bitmap: ImageBitmap, song: Song, samples?: CoverSamples): Promise<CdSet<C>> => {
      const px = coverSamples(bitmap, samples);
      const colors = k.colors(px.groups, px.center);
      const cover = imageTexture(gl, bitmap, true);
      k.touched?.();
      bitmap.close();
      inflight.add(cover);
      await yieldTask(); // a capa já subiu; as letras vão no próximo pedaço
      inflight.delete(cover);
      if (dead) {
        gl.deleteTexture(cover);
        return { cover, label: cover, colors, song, dispose() {} };
      }
      const label2 = imageTexture(gl, labelCanvas(song), false);
      k.touched?.();
      return {
        cover,
        label: label2,
        colors,
        song,
        dispose() {
          gl.deleteTexture(cover);
          gl.deleteTexture(label2);
        },
      };
    };

    let lastLabel: Song = { title: "", artist: "" };
    const first = await makeSet(await coverBitmap(null, FIRST_COVER), lastLabel);
    let cur = first;
    let prev = first;
    // as cores da capa nova chegam aos poucos (meio segundo), como nos mockups; as texturas trocam na hora
    let shown: C = first.colors;
    let tween: { from: C; t0: number } | null = null;
    const TWEEN_MS = 500;

    let targets: { c: Target; b1: Target; b2: Target } | null = null;
    let mrt: { light: Targets; sharp: Targets } | null = null;
    // CD player: o aparelho por baixo e o disco pronto, antes da tampa e do eixo por cima
    let dev: { under: Target; disc: Target; room: Target } | null = null;
    // a chave de cada passada guardada no último desenho (keyOf, abaixo)
    const kept = new Map<DiscPass, string>();
    // tudo o que as passadas leem, menos o giro e o andamento, no último desenho (`region`)
    let lastRest = "";
    let w = 1;
    let h = 1;
    const resize = () => {
      [w, h] = size.current;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (targets) for (const t of Object.values(targets)) dropTarget(gl, t);
      const qw = Math.max(1, w >> 2);
      const qh = Math.max(1, h >> 2);
      targets = { c: makeTarget(gl, w, h, fmt), b1: makeTarget(gl, qw, qh, fmt), b2: makeTarget(gl, qw, qh, fmt) };
      if (mrt) for (const t of Object.values(mrt)) dropTargets(gl, t);
      mrt = {
        light: makeTargets(gl, Math.max(1, (w + 1) >> 1), Math.max(1, (h + 1) >> 1), fmt, DISC_OUTPUTS.light),
        sharp: makeTargets(gl, w, h, fmt, DISC_OUTPUTS.sharp),
      };
      if (dev) for (const t of Object.values(dev)) dropTarget(gl, t);
      dev = k.device ? { under: makeTarget(gl, w, h, fmt), disc: makeTarget(gl, w, h, fmt), room: makeTarget(gl, w, h, fmt) } : null;
      kept.clear();
      k.touched?.();
      k.resize?.(w, h);
    };
    resize();

    const pass = (p: WebGLProgram, target: Target | Targets | null) => {
      gl.useProgram(p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fb ?? null);
      gl.viewport(0, 0, target?.w ?? w, target?.h ?? h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const bind = (unit: number, tex: WebGLTexture | null, loc: WebGLUniformLocation | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(loc, unit);
    };
    // os uniformes de um quadro, gravados uma vez e repetidos nos programas das passadas do disco
    type Call = (at: (name: string) => WebGLUniformLocation | null) => void;
    let calls: Call[] = [];
    const seen: Record<string, readonly number[]> = {};
    // o valor de cada uniforme no quadro, em texto (a chave das passadas guardadas); textura: um número por objeto
    const vals = new Map<string, string>();
    const texIds = new WeakMap<WebGLTexture, number>();
    let texCount = 0;
    const texId = (t: WebGLTexture | null) => {
      if (!t) return 0;
      let i = texIds.get(t);
      if (i === undefined) texIds.set(t, (i = ++texCount));
      return i;
    };
    const set: UniformSetter = {
      f1: (n, v) => {
        seen[n] = [v];
        vals.set(n, `${v}`);
        calls.push((at) => gl.uniform1f(at(n), v));
      },
      f3: (n, v) => {
        const x = [v[0], v[1], v[2]];
        seen[n] = x;
        vals.set(n, x.join());
        calls.push((at) => gl.uniform3f(at(n), x[0], x[1], x[2]));
      },
      f3v: (n, v) => {
        const x = Float32Array.from(v);
        vals.set(n, x.join());
        calls.push((at) => gl.uniform3fv(at(n), x));
      },
      f4: (n, v) => {
        const x = [v[0], v[1], v[2], v[3]];
        vals.set(n, x.join());
        calls.push((at) => gl.uniform4f(at(n), x[0], x[1], x[2], x[3]));
      },
      m3: (n, v) => {
        const x = Float32Array.from(v);
        vals.set(n, x.join());
        calls.push((at) => gl.uniformMatrix3fv(at(n), false, x));
      },
      tex: (n, t, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        vals.set(n, `t${texId(t)}`);
        calls.push((at) => gl.uniform1i(at(n), unit));
      },
    };
    // as passadas do CD player que não giram com o disco (o aparelho e o reflexo da tampa) ficam guardadas: só se
    // refazem quando muda algum uniforme que o programa lê, o tamanho ou as imagens do aparelho
    const activeNames = new Map<WebGLProgram, string[]>();
    const readsOf = (prog: WebGLProgram) => {
      let names = activeNames.get(prog);
      if (!names) {
        names = [];
        const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
        for (let i = 0; i < n; i++) {
          const a = gl.getActiveUniform(prog, i);
          if (a) names.push(a.name.replace(/\[0\]$/, ""));
        }
        activeNames.set(prog, names);
      }
      return names;
    };
    const keyOf = (prog: WebGLProgram) => `${w}x${h}|${k.images?.() ?? 0}|${readsOf(prog).map((n) => vals.get(n) ?? "-").join("|")}`;
    // a câmera vê a face da capa? (o mesmo sinal que o shader tira de dot(ro - uO, uZ))
    const showsCover = () => {
      const [cz] = seen.uCamZ ?? [1];
      const o = seen.uO ?? [0, 0, 0];
      const z = seen.uZ ?? [0, 0, 1];
      return -o[0] * z[0] - o[1] * z[1] + (cz - o[2]) * z[2] > 0;
    };

    const pace = gpuPace(gl);

    const backend: DiscBackend<CdSet<C>> = {
      makeTexture: (bitmap: ImageBitmap, how?: CoverHow) => {
        if (how?.backdrop) backdrop = how.backdrop;
        if (how?.label) lastLabel = how.label;
        return makeSet(bitmap, lastLabel, how?.samples);
      },
      setCovers(cover, before) {
        if (cover !== cur) {
          tween = cover === before && cur.colors !== cover.colors ? { from: shown, t0: performance.now() } : null;
        }
        cur = cover;
        prev = before;
      },
      busy: () => tween !== null || (k.busy?.() ?? false),
      settling: () => k.settling?.() ?? false,
      draw(p: DiscParams) {
        if (!targets || gl.isContextLost()) return;
        // cores: no fade (movimento reduzido) vão junto com a capa; na volta, chegam aos poucos
        if (tween) {
          const t = Math.min(1, (performance.now() - tween.t0) / TWEEN_MS);
          shown = k.mix(tween.from, cur.colors, t * t * (3 - 2 * t));
          if (t >= 1) tween = null;
        } else shown = prev === cur ? cur.colors : k.mix(prev.colors, cur.colors, p.fade);
        k.prepare?.(p, shown, w, h, cur.song, pace.late());
        gl.bindVertexArray(vao);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        calls = [];
        vals.clear();
        set.f1("uScale", fmt.scale);
        set.tex("tCover", cur.cover, 0);
        set.tex("tCoverPrev", prev.cover, 1);
        set.tex("tLabel", cur.label, 2);
        set.tex("tLabelPrev", prev.label, 3);
        set.tex("tWear", wear, 4);
        set.tex("tLut", lut, LUT_UNIT);
        set.f1("uRooms", 3);
        set.f1("uFade", prev === cur ? 1 : p.fade);
        set.f3("uSun", [-0.62 / 1.2898, 0.5 / 1.2898, 0.95 / 1.2898]);
        set.f3("uTint", shown.tint);
        set.f3("uCenter", shown.center);
        set.f3("uLetter", shown.letter);
        set.f3("uAmb", shown.ambient);
        set.f3("uBackdrop", backdrop);
        set.f1("uSpin", -p.spin);
        set.f1("uFloor", 30);
        set.f1("uProgress", p.progress);
        k.uniforms(p, shown, set, w, h);
        const back = !showsCover();
        // só o giro e o andamento mudaram desde o último quadro (tocando, sem mexer): as passadas do disco se refazem
        // só na área dele. Qualquer outra coisa (ponteiro, capa, visor, tampa, cores, tamanho) refaz tudo
        let rest = `${w}x${h}|${k.images?.() ?? 0}|${back}`;
        for (const [n, v] of vals) if (n !== "uSpin" && n !== "uProgress") rest += `|${n}=${v}`;
        const area = rest === lastRest ? (k.region?.(w, h) ?? null) : null;
        lastRest = rest;
        const run = (which: DiscPass, target: Target | Targets) => {
          const d = discProgram(which, back);
          if (which === "under" || which === "lidroom") {
            const key = keyOf(d.prog);
            if (kept.get(which) === key) return;
            kept.set(which, key);
          }
          gl.useProgram(d.prog);
          for (const f of calls) f(d.at);
          if (which === "final") {
            mrt!.light.texs.forEach((t, i) => bind(LIGHT_UNIT + i, t, d.at(`tL${i}`)));
            mrt!.sharp.texs.forEach((t, i) => bind(SHARP_UNIT + i, t, d.at(`tS${i}`)));
            if (dev) bind(UNDER_UNIT, dev.under.tex, d.at("tUnder"));
          }
          if (which === "lid" && dev) {
            bind(DISC_UNIT, dev.disc.tex, d.at("tDisc"));
            bind(LID_ROOM_UNIT, dev.room.tex, d.at("tLidRoom"));
          }
          if (area) {
            // o alvo pode ter outro tamanho (a luz, em meia resolução)
            const sx = target.w / w;
            const sy = target.h / h;
            const x = Math.floor(area[0] * sx);
            const y = Math.floor(area[1] * sy);
            gl.enable(gl.SCISSOR_TEST);
            gl.scissor(x, y, Math.ceil((area[0] + area[2]) * sx) - x, Math.ceil((area[1] + area[3]) * sy) - y);
          }
          pass(d.prog, target);
          if (area) gl.disable(gl.SCISSOR_TEST);
        };
        run("light", mrt!.light);
        run("sharp", mrt!.sharp);
        if (dev) {
          run("under", dev.under);
          run("lidroom", dev.room);
          run("final", dev.disc);
          run("lid", targets.c);
        } else run("final", targets.c);

        gl.useProgram(progs.bright);
        bind(0, targets.c.tex, u.bright("tC"));
        gl.uniform2f(u.bright("uP"), 1 / w, 1 / h);
        gl.uniform1f(u.bright("uScale"), fmt.scale);
        pass(progs.bright, targets.b1);
        gl.useProgram(progs.blur);
        for (const e of [1, 2.2]) {
          bind(0, targets.b1.tex, u.blur("tC"));
          gl.uniform2f(u.blur("uP"), (4 * e) / w, 0);
          pass(progs.blur, targets.b2);
          bind(0, targets.b2.tex, u.blur("tC"));
          gl.uniform2f(u.blur("uP"), 0, (4 * e) / h);
          pass(progs.blur, targets.b1);
        }
        gl.useProgram(progs.final);
        bind(0, targets.c.tex, u.final("tC"));
        bind(1, targets.b1.tex, u.final("tB"));
        gl.uniform3f(u.final("uBackdrop"), backdrop[0], backdrop[1], backdrop[2]);
        gl.uniform1f(u.final("uScale"), fmt.scale);
        pass(progs.final, null);
        gl.bindVertexArray(null);
        k.touched?.();
      },
      onResize(cb) {
        cb();
        return size.onChange(() => {
          resize();
          cb();
        });
      },
      lost,
      pace,
      dispose(live) {
        dead = true;
        for (const t of inflight) gl.deleteTexture(t);
        inflight.clear();
        const sets = new Set([cur, prev, ...live]);
        for (const s of sets) s.dispose();
        gl.deleteTexture(wear);
        gl.deleteTexture(lut);
        if (targets) for (const t of Object.values(targets)) dropTarget(gl, t);
        targets = null;
        if (mrt) for (const t of Object.values(mrt)) dropTargets(gl, t);
        mrt = null;
        if (dev) for (const t of Object.values(dev)) dropTarget(gl, t);
        dev = null;
        for (const p of Object.values(progs)) gl.deleteProgram(p);
        for (const d of discProgs.values()) gl.deleteProgram(d.prog);
        discProgs.clear();
        gl.deleteVertexArray(vao);
        release();
      },
      ...k.backend,
    };
    return createDiscLoop(opts, backend, first);
  } catch (err) {
    release();
    throw err;
  }
}
