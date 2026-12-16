// Fita cassete: o mockup aprovado (fita.js, fita-cassete.js) com os quatro estilos e o Automático, que escolhe o
// estilo pela capa (a mesma música fica sempre com a mesma fita). Deitada no computador, em pé no celular. Camada
// transparente por cima da seda de verdade, desenhada pelo three.js no mesmo contexto (tapeView.ts).
//
// Troca de música (como no mockup): a fita dá uma volta inteira em 0,78 s e, de perfil, veste as cores da capa
// nova; a música nova começa no lado A. Um clique na fita vira o lado (o lado B é a mesma música, com a letra B
// e as cores da etiqueta invertidas). Os carretéis giram tocando, na velocidade da fita (mais rápido no carretel
// vazio), e o bolo de fita de cada um segue o andamento. Parada, a fita soma 27 amostras (luz macia, bordas lisas)
// e dorme. Com movimento reduzido: sem volta, sem giro, a música nova só esmaece.
import * as THREE from "three";
import { playerRenderer } from "../three/warm";
import type { TapeStyle } from "../../look/look";
import { type CoverHow, coverBitmap, createDiscLoop, type DiscBackend, type DiscLoop, type DiscParams, type DiscTexture, FIRST_COVER } from "../../nowplaying/discLoop";
import { gpuPace } from "../../nowplaying/discPace";
import { layoutSize } from "../../nowplaying/discSize";
import { coverSamples, DEFAULT_BACKDROP, type StageOptions } from "../cd/discStage";
import type { CoverSamples } from "../../nowplaying/coverSamples";
import { loadFonts, TAPE_FONTS } from "../fonts";
import { frameFit, type StageFrame, TAPE_FRAMES } from "../frames";
import { anisotropy, contextLost, type GL, playerContext, yieldTask } from "../gl";
import { type Palette, palette, type RGB, type TapeModel, tapeStyleFor, tapeTheme } from "../palette";
import { paper, TAPE } from "./tapeGeometry";
import { label, PRINT_K, relief, screenPrint, shortTitle, type Side, type TapeSong } from "./tapePrints";
import { lin, STILL_SAMPLES, type TapeLook, type TapePlace, type TapePose, TapeView } from "./tapeView";

/** A volta da troca de música (s), como no mockup. */
export const SWAP_SECONDS = 0.78;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** As meias voltas da troca em cada instante (0 a 1): uma volta inteira, devagar no começo e no fim. */
export const swapSpin = (t: number) => 2 * easeInOut(Math.max(0, Math.min(1, t)));
/** Quando a fita veste a música nova: de perfil (um quarto da volta), como no mockup. */
export const SWAP_AT = Math.cbrt(0.25 / 4);
/** A inclinação de sempre (rad): deitada no computador, em pé no celular (as do mockup). */
export const BASE_TILT = { lying: [-0.1, 0.2], standing: [-0.07, 0.17] } as const;
/** Metade do comprimento da fita (mm): a unidade do quadro. */
export const UNIT_MM = TAPE.W / 2;
/**
 * Quanto a música anda até o bolo de fita parado (movimento reduzido tocando) ser redesenhado: 1% muda o raio
 * dele em cerca de 0,14 mm, menos de meio pixel na tela; numa música de 4 minutos, uma vez a cada 2,4 s.
 */
export const PACK_STEP = 0.01;

/** O estilo de uma música: o escolhido, ou, no Automático, o que a capa pede. */
export function tapeModel(style: TapeStyle, p: Palette): TapeModel {
  return style === "auto" ? tapeStyleFor(p) : style;
}

/** O que vai impresso na fita: o título sem "(feat. …)", o artista, a faixa, o tempo e o formato. */
export function tapeSong(l: CoverHow["label"]): TapeSong {
  return { title: shortTitle(l?.title ?? ""), artist: l?.artist ?? "", track: l?.track ?? 1, duration: l?.duration ?? 0, format: l?.format ?? "MP3" };
}

/** O quadro da fita (unidade: meia fita), deitada ou em pé. */
export const tapeFrame = (standing: boolean): StageFrame => (standing ? TAPE_FRAMES.standing : TAPE_FRAMES.lying);

/** Onde a fita fica num canvas de `w` x `h` px. */
export function tapePlace(w: number, h: number, standing: boolean): TapePlace {
  const f = frameFit(w, h, tapeFrame(standing));
  return { w, h, cx: f.cx * w, cy: f.cy * h, k: f.scale / UNIT_MM, standing };
}

/** O clique vale em cima da fita (o miolo do recorte, como no mockup: de 12% a 88%). Unidade do quadro, y para baixo. */
export function tapeHit(x: number, y: number, standing: boolean): boolean {
  const [a, b] = standing ? [0.98, 1.3] : [1.3, 0.98];
  return Math.abs(x) < a * 0.76 && Math.abs(y) < b * 0.76;
}

/** O que anda sozinho: carretéis (velocidade 0 a 1, mais o giro de quem pula na música), o andamento e o lado. */
export interface TapeMotion {
  /** 1 = tocando na velocidade da fita */
  speed: number;
  /** o giro a mais ao pular na música (vezes a velocidade da fita) */
  seek: number;
  /** o andamento que o bolo de fita mostra */
  progress: number;
  /** a virada (rad): vai até lado x π */
  turn: number;
}

/**
 * Um passo, como no mockup: os carretéis pegam a 4/s e param a 6/s; pular na música faz a fita correr até o
 * ponto novo (o giro vai junto) e virar o lado leva a fita a meia volta a 7/s. Com movimento reduzido, nada
 * gira e tudo vai direto.
 */
export function stepMotion(s: TapeMotion, playing: boolean, progress: number, side: number, dt: number, still: boolean): TapeMotion {
  const goal = Math.max(0, Math.min(1, progress));
  if (still) return { speed: 0, seek: 0, progress: goal, turn: side * Math.PI };
  const on = playing ? 1 : 0;
  let speed = s.speed + (on - s.speed) * (1 - Math.exp(-dt * (playing ? 4 : 6)));
  if (Math.abs(on - speed) < 1e-4) speed = on;
  const dp = goal - s.progress;
  const far = Math.abs(dp) > 0.002;
  const step = far ? dp * (1 - Math.exp(-dt * 7)) : dp;
  let seek = far ? (step / Math.max(dt, 1e-3)) * 34 : s.seek * 0.85;
  if (!far && Math.abs(seek) < 1e-3) seek = 0;
  let turn = s.turn + (side * Math.PI - s.turn) * (1 - Math.exp(-dt * 7));
  if (Math.abs(side * Math.PI - turn) < 1e-4) turn = side * Math.PI;
  return { speed, seek, progress: s.progress + step, turn };
}

/** A pose da fita: a de sempre, a inclinação do ponteiro (a do laço), a virada e a volta da troca de música. */
export function tapePose(p: Pick<DiscParams, "tilt" | "flip">, turn: number, standing: boolean): TapePose {
  const b = standing ? BASE_TILT.standing : BASE_TILT.lying;
  // tilt[1] do laço é positivo com o ponteiro em cima (o mockup usa o contrário, com 0,2 em vez de 0,22)
  return { rx: b[0] - p.tilt[1] * (0.2 / 0.22), ry: b[1] + p.tilt[0] + turn + p.flip * Math.PI };
}

/* ───────── etiquetas e serigrafia no tamanho da tela ───────── */

/**
 * Quantos pixels por mm as imagens de uma música têm a mais que a tela: com o dobro, a placa sempre lê uma
 * imagem reduzida (a fita inclinada ou mais perto da câmera durante a volta continua nítida).
 */
export const PRINT_HEADROOM = 2;
/** A fita refaz as imagens da música quando a tela cresce além disso (a folga cairia abaixo de 1,4). */
export const REPRINT_GROWTH = PRINT_HEADROOM / 1.4;

/**
 * A escala das imagens de uma música (0 a 1 do tamanho do mockup) para `k` pixels por mm na tela. O mockup
 * desenha a 22 a 27 px por mm por causa da vista "de perto", que o app não tem: no computador a fita fica com 4 a
 * 7 px por mm, e a placa leria um mipmap 4 vezes menor. Desenhar menos já no canvas dá a mesma imagem na tela com
 * um décimo da memória e do tempo de desenho e de subida. Na tela máxima (2600 px), fica no tamanho do mockup.
 */
export function printScale(k: number, base: number): number {
  return Math.min(1, Math.max(0.05, (PRINT_HEADROOM * k) / base));
}

/* ───────── subida das imagens grandes ───────── */

/** Bytes por faixa: no APK a textura grande demora para subir, então ela sobe em pedaços. */
export const PART_BYTES = 4 << 20;

export type UploadKind = "color" | "premultiplied" | "red";

/**
 * Sobe um canvas em faixas (uma por pedaço, com `pause` entre elas) numa textura com mipmaps, filtro anisotrópico e
 * sem virar (o v fica de cabeça para baixo: quem lê vira). "color": sRGB; "premultiplied": sRGB com alfa
 * pré-multiplicado (a serigrafia); "red": só o vermelho (o relevo). Devolve nada se o desenho acabou no meio.
 */
/** Uma imagem de um canal só (o relevo), já em bytes: linha a linha, de cima para baixo. */
export interface RedImage {
  width: number;
  height: number;
  red: Uint8Array;
}

/** O vermelho de um canvas opaco da CPU (os mesmos bytes que a cópia assíncrona daria, sem esperar por ela). */
export function redOf(src: OffscreenCanvas): RedImage {
  const { width: w, height: h } = src;
  const g = src.getContext("2d") as OffscreenCanvasRenderingContext2D;
  const rgba = g.getImageData(0, 0, w, h).data;
  const red = new Uint8Array(w * h);
  for (let i = 0; i < red.length; i++) red[i] = rgba[i * 4];
  return { width: w, height: h, red };
}

export async function uploadInParts(gl: GL, src: OffscreenCanvas | RedImage, kind: UploadKind, pause: () => Promise<void>, alive: () => boolean, touched: () => void): Promise<WebGLTexture | null> {
  const w = src.width;
  const h = src.height;
  const tex = gl.createTexture()!;
  const bind = () => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  };
  bind();
  const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
  gl.texStorage2D(gl.TEXTURE_2D, levels, kind === "red" ? gl.R8 : gl.SRGB8_ALPHA8, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const { ext, max } = anisotropy(gl);
  if (ext) gl.texParameterf(gl.TEXTURE_2D, ext.TEXTURE_MAX_ANISOTROPY_EXT, max);
  touched();
  const rows = Math.max(1, Math.floor(PART_BYTES / (w * 4)));
  if ("red" in src) {
    // só o vermelho, já em bytes: sobe em faixas, direto
    for (let y = 0; y < h; y += rows) {
      const n = Math.min(rows, h - y);
      bind();
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, n, gl.RED, gl.UNSIGNED_BYTE, src.red, y * w);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      touched();
      await pause();
      if (!alive()) {
        gl.deleteTexture(tex);
        return null;
      }
    }
    bind();
    gl.generateMipmap(gl.TEXTURE_2D);
    touched();
    return tex;
  }
  for (let y = 0; y < h; y += rows) {
    const part = await createImageBitmap(src, 0, y, w, Math.min(rows, h - y), { premultiplyAlpha: kind === "premultiplied" ? "premultiply" : "none", colorSpaceConversion: "none" });
    if (!alive()) {
      part.close();
      gl.deleteTexture(tex);
      return null;
    }
    bind();
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, part.width, part.height, kind === "red" ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, part);
    part.close();
    touched();
    await pause();
    if (!alive()) {
      gl.deleteTexture(tex);
      return null;
    }
  }
  bind();
  gl.generateMipmap(gl.TEXTURE_2D);
  touched();
  return tex;
}

/* ───────── o desenho ───────── */

/** O desenho da fita visto pelo laço (o de verdade usa o three.js; os testes, um de mentira). */
export interface TapeDrawer {
  /** prepara uma música aos pedaços (impressos para `k` px por mm na tela, subida, ambiente); nada se o desenho acabou no meio */
  look(model: TapeModel, p: Palette, song: TapeSong, k: number, alive: () => boolean): Promise<TapeLook | null>;
  /** monta as peças e compila, já vestida com `first` */
  build(first: TapeLook, alive: () => boolean): Promise<void>;
  dress(look: TapeLook): void;
  resize(place: TapePlace): void;
  render(pose: TapePose, sample: number): void;
  step(dt: number, vel: number): void;
  progress: number;
  snapshot(): void;
  setMix(v: number): void;
  setBackdrop(c: RGB): void;
  dispose(): void;
}

/**
 * O relevo de cada lado em bytes, guardado entre aberturas: é sempre o mesmo, e desenhá-lo e desfocá-lo na CPU custava
 * ~250 ms por lado a cada abertura no celular (3 MB por lado).
 */
const reliefs0 = new Map<"A" | "B", RedImage>();

function reliefBytes(side: "A" | "B"): RedImage {
  let c = reliefs0.get(side);
  if (!c) {
    c = redOf(relief(side));
    reliefs0.set(side, c);
  }
  return c;
}

/**
 * Prepara na CPU, antes da abertura, o que não depende da música: o relevo dos dois lados e as peças (a
 * geometria fica guardada em three/geometry.ts). Na abertura sobram a placa e a primeira capa.
 */
export async function prepareTape(pause: () => Promise<void>): Promise<void> {
  for (const side of ["A", "B"] as const) {
    reliefBytes(side);
    await pause();
  }
  await TapeView.prepareShapes(pause);
}

/** A fita de verdade: o three.js no mesmo contexto. */
export async function threeTape(canvas: HTMLCanvasElement | OffscreenCanvas, gl: GL): Promise<TapeDrawer> {
  const r = playerRenderer(canvas, gl);
  const touched = () => r.resetState();
  const pause = yieldTask;
  // o relevo moldado dos dois lados, lido pelo plástico (só o vermelho: 1/4 da memória do mockup)
  const reliefs: WebGLTexture[] = [];
  const drop = () => {
    for (const t of reliefs) gl.deleteTexture(t);
    r.dispose();
  };
  for (const side of ["A", "B"] as const) {
    const c = reliefBytes(side);
    await pause();
    const t = await uploadInParts(gl, c, "red", pause, () => !gl.isContextLost(), touched);
    if (!t) {
      drop();
      throw new Error("fita: contexto perdido ao subir o relevo");
    }
    reliefs.push(t);
  }
  const view = new TapeView(r, [reliefs[0], reliefs[1]]);
  touched();
  const external = (t: WebGLTexture) => {
    const x = new THREE.ExternalTexture(t);
    // a imagem subiu sem virar: o v se vira aqui
    x.repeat.set(1, -1);
    x.offset.set(0, 1);
    return x;
  };
  return {
    async look(model, p, song, k, alive) {
      const theme = tapeTheme(model, p);
      const raw: WebGLTexture[] = [];
      const geos: THREE.BufferGeometry[] = [];
      const maps: THREE.ExternalTexture[] = [];
      const cancel = () => {
        for (const t of raw) gl.deleteTexture(t);
        for (const g of geos) g.dispose();
        return null;
      };
      const up = async (c: OffscreenCanvas, kind: UploadKind) => {
        await pause();
        if (!alive()) return null;
        const t = await uploadInParts(gl, c, kind, pause, alive, touched);
        if (!t) return null;
        raw.push(t);
        const x = external(t);
        maps.push(x);
        return x;
      };
      const sides: TapeLook["sides"] = [];
      for (const side of ["A", "B"] as Side[]) {
        if (!alive()) return cancel();
        const e = label(model, song, theme, side, printScale(k, model === "homemade" ? PRINT_K.homemade : PRINT_K.label));
        let sheet: TapeLook["sides"][number]["paper"] = null;
        if (e) {
          const map = await up(e.canvas, "color");
          if (!map) return cancel();
          const geo = paper(e.shape, e.box);
          geos.push(geo);
          sheet = { map, geo, rough: e.rough };
        }
        await pause();
        if (!alive()) return cancel();
        const print = await up(screenPrint(model, song, theme, side, printScale(k, PRINT_K.print)), "premultiplied");
        if (!print) return cancel();
        sides.push({ paper: sheet, print });
      }
      await pause();
      if (!alive()) return cancel();
      const light = lin(theme.light);
      const light2 = lin(theme.light2);
      const env = view.environment(light, light2);
      touched();
      return {
        theme,
        sides,
        env,
        light,
        light2,
        dispose() {
          env.dispose();
          for (const x of maps) x.dispose();
          for (const t of raw) gl.deleteTexture(t);
          for (const g of geos) g.dispose();
        },
      };
    },
    async build(first, alive) {
      await view.build(first, pause, alive);
      touched();
    },
    dress: (look) => view.dress(look),
    resize(place) {
      view.resize(place);
      touched();
    },
    render(pose, sample) {
      touched();
      view.render(pose, sample);
      touched();
    },
    step: (dt, vel) => view.step(dt, vel),
    get progress() {
      return view.progress;
    },
    set progress(v) {
      view.progress = v;
    },
    snapshot() {
      touched();
      view.snapshot();
      touched();
    },
    setMix: (v) => view.setMix(v),
    setBackdrop: (c) => view.setBackdrop(c),
    dispose() {
      view.dispose();
      r.dispose();
    },
  };
}

interface TapeSet extends DiscTexture {
  look: TapeLook;
  /** para refazer as imagens se a tela crescer: o estilo, as cores, a música e os px por mm para que foram feitas */
  model: TapeModel;
  palette: Palette;
  song: TapeSong;
  k: number;
}

export interface TapeOptions extends StageOptions {
  style: TapeStyle;
  standing: boolean;
}

/** Monta a fita no canvas. `makeDrawer`: o desenho (o de verdade por padrão). */
export async function createTape(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  opts: TapeOptions,
  makeDrawer: (canvas: HTMLCanvasElement | OffscreenCanvas, gl: GL) => Promise<TapeDrawer> = threeTape,
): Promise<DiscLoop> {
  const size = opts.size ?? layoutSize(canvas as HTMLCanvasElement);
  const gl: GL = playerContext(canvas);
  const still = opts.reducedMotion;
  const standing = opts.standing;
  let released = false;
  let drawer: TapeDrawer | null = null;
  let dead = false;
  const release = () => {
    if (released) return;
    released = true;
    dead = true;
    drawer?.dispose();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    // as imagens do meio são de ponto flutuante (como no mockup); sem isso, a tela fica com o que faz hoje
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("fita: sem imagens de ponto flutuante");
    const lost = contextLost(canvas);
    // as letras da etiqueta e da serigrafia precisam das fontes já carregadas
    await loadFonts(TAPE_FONTS);
    drawer = await makeDrawer(canvas, gl);
    const d = drawer;
    const alive = () => !dead && !gl.isContextLost();

    const live = new Set<TapeLook>();
    let k = tapePlace(size.current[0], size.current[1], standing).k;
    const setOf = async (model: TapeModel, p: Palette, song: TapeSong): Promise<TapeSet> => {
      const at = k;
      const look = await d.look(model, p, song, at, alive);
      const set: TapeSet = {
        model,
        palette: p,
        song,
        k: at,
        look: look as TapeLook,
        // a imagem pode ter sido refeita (reprint): solta a de agora
        dispose() {
          if (!live.delete(set.look)) return;
          set.look.dispose();
        },
      };
      if (!look) return set;
      if (dead) look.dispose();
      else live.add(look);
      return set;
    };
    const makeSet = (bitmap: ImageBitmap, song: TapeSong, samples?: CoverSamples) => {
      const px = coverSamples(bitmap, samples);
      bitmap.close();
      const p = palette(px.groups);
      return setOf(tapeModel(opts.style, p), p, song);
    };

    let song: TapeSong = tapeSong(undefined);
    const first = await makeSet(await coverBitmap(null, FIRST_COVER), song);
    if (!first.look) throw new Error("fita: desfeita enquanto montava");
    await d.build(first.look, alive);
    if (!alive()) throw new Error("fita: desfeita enquanto montava");
    let cur = first;
    d.setBackdrop(opts.backdrop ?? DEFAULT_BACKDROP);

    // o que anda: carretéis, andamento, lado e a fita parada somando amostras
    let motion: TapeMotion = { speed: 0, seek: 0, progress: 0, turn: 0 };
    let side = 0;
    let playing = false;
    let away = false; // tocando com a janela atrás de outra: a fita para inteira
    let still0 = 0; // quadros seguidos com a fita parada (depois de 3, cada um é uma amostra)
    let lastPose = "";
    let lastSwap = 0;
    let mixing = false;
    let last = performance.now();
    let cursor: boolean | null = null;
    let dirty = true;
    let drawnOnce = false;
    let shownProgress = 0; // o andamento que o bolo de fita mostra na imagem da tela
    const setCursor = (v: boolean) => {
      if (v === cursor) return;
      cursor = v;
      opts.onSignal?.({ cursor: v });
    };
    // a tela cresceu muito (janela maximizada): as imagens da música de agora são refeitas e trocadas sem volta
    // (no mesmo objeto da música: o laço continua com ele)
    let reprinting: TapeSet | null = null;
    const reprint = async () => {
      const set = cur;
      // os pixels por mm que a serigrafia tem contra os que a tela de agora pede (no máximo, o tamanho do mockup)
      const made = Math.min(PRINT_HEADROOM * set.k, PRINT_K.print);
      const wanted = Math.min((PRINT_HEADROOM * k) / REPRINT_GROWTH, PRINT_K.print);
      if (reprinting === set || made >= wanted) return;
      reprinting = set;
      const at = k;
      const look = await d.look(set.model, set.palette, set.song, at, alive);
      if (reprinting === set) reprinting = null;
      if (!look) return;
      // outra música entrou, ou a fita foi desmontada, enquanto desenhava
      if (dead || cur !== set || !live.has(set.look)) return look.dispose();
      const old = set.look;
      live.delete(old);
      live.add(look);
      set.look = look;
      set.k = at;
      d.dress(look);
      old.dispose();
      still0 = 0;
      dirty = true;
      wake?.();
      // a tela cresceu de novo enquanto desenhava
      void reprint();
    };
    let wake: (() => void) | null = null;
    const resize = () => {
      const [w, h] = size.current;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const place = tapePlace(w, h, standing);
      k = place.k;
      d.resize(place);
      still0 = 0;
      dirty = true;
      void reprint();
    };
    resize();
    /** A música nova começa no lado A. */
    const sideA = () => {
      side += side % 2;
    };
    const settledMotion = (target: number) => motion.speed === (playing && !still ? 1 : 0) && motion.seek === 0 && Math.abs(motion.progress - target) < 1e-4 && motion.turn === side * Math.PI;
    let target = 0;

    const pace = gpuPace(gl);

    const backend: DiscBackend<TapeSet> = {
      makeTexture(bitmap: ImageBitmap, how?: CoverHow) {
        if (how?.backdrop) d.setBackdrop(how.backdrop);
        if (how?.label) song = tapeSong(how.label);
        return makeSet(bitmap, song, how?.samples);
      },
      setCovers(cover, prev) {
        if (cover === cur || !cover.look) return;
        // com movimento reduzido, a música nova esmaece por cima da imagem de agora
        if (prev !== cover && drawnOnce) {
          d.snapshot();
          mixing = true;
        }
        cur = cover;
        d.dress(cur.look);
        sideA();
        still0 = 0;
        dirty = true;
      },
      busy: () => !settledMotion(target) || still0 <= STILL_SAMPLES + 3 || mixing,
      // parada, cada quadro é uma amostra a mais da mesma imagem
      settling: () => still0 > 3 || mixing,
      draw(p: DiscParams) {
        if (gl.isContextLost()) return;
        const now = performance.now();
        const real = (now - last) / 1000;
        // depois de o laço dormir, as transições recomeçam com o passo de um quadro
        const dt = real > 0.1 ? 1 / 60 : Math.max(0, real);
        last = now;
        playing = p.turning > 0; // os carretéis: sem foco na janela, param como pausados
        // sem foco, o bolo de fita também para: andando com a música, a fita se redesenhava (com as amostras) a cada
        // passo dele, e gastava sem foco quatro vezes o que gastam os outros players. Com o foco de volta, ele vai
        // direto ao ponto da música, sem a fita correr até lá
        const wasAway = away;
        away = p.playing > 0 && !playing && !still;
        if (!away || p.swap > 0) target = Math.max(0, Math.min(1, p.progress));
        if (wasAway && !away) motion = { ...motion, progress: target, seek: 0 };
        // a volta da troca começou: a música nova começa no lado A (a fita vira junto com a volta)
        if (p.swap > 0 && lastSwap === 0) sideA();
        lastSwap = p.swap;
        motion = stepMotion(motion, playing, target, side, dt, still);
        d.progress = motion.progress;
        if (still0 < 3) d.step(dt, motion.speed + Math.max(-26, Math.min(26, motion.seek)));
        if (mixing) {
          d.setMix(p.fade);
          if (p.fade >= 1) mixing = false;
        }
        const pose = tapePose(p, motion.turn, standing);
        const key = `${pose.rx.toFixed(5)},${pose.ry.toFixed(5)}`;
        // parada = nada gira (com movimento reduzido, nem tocando) e o bolo de fita está no tamanho já desenhado
        const spinning = motion.speed !== 0 || motion.seek !== 0;
        const packed = Math.abs(motion.progress - shownProgress) <= PACK_STEP;
        const quiet = !spinning && packed && p.swap === 0 && !mixing && settledMotion(target) && key === lastPose;
        lastPose = key;
        still0 = quiet && !dirty ? still0 + 1 : 0;
        // parada e já com todas as amostras: a imagem na tela é a final. Nos 3 quadros antes delas, a imagem
        // seria a mesma do último: espera sem desenhar (o mockup espera 3 quadros antes de somar)
        if (still0 > STILL_SAMPLES + 3 || (still0 >= 1 && still0 <= 3)) return;
        dirty = false;
        shownProgress = motion.progress;
        d.render(pose, still0 > 3 ? still0 - 4 : -1);
        drawnOnce = true;
      },
      onResize(cb) {
        cb();
        wake = cb;
        return size.onChange(() => {
          resize();
          cb();
        });
      },
      lost,
      pace,
      dispose(liveSets) {
        dead = true;
        for (const s of new Set([cur, ...liveSets])) s.dispose();
        for (const l of live) l.dispose();
        live.clear();
        release();
      },
      swap: { seconds: SWAP_SECONDS, flip: swapSpin, at: SWAP_AT, again: 1 },
      // o bolo de fita segue o andamento também pausado (pular a música com ela parada)
      showsTime: true,
      // em cima da fita, o cursor vira mãozinha (o clique vira o lado); a fita continua seguindo o ponteiro
      pointer(x, y) {
        setCursor(tapeHit(x, y, standing));
        return false;
      },
      leave: () => setCursor(false),
      click(x, y) {
        if (tapeHit(x, y, standing)) side += 1;
        still0 = 0;
        return true;
      },
      // pelo teclado: vira o lado
      flip() {
        side += 1;
        still0 = 0;
        return true;
      },
    };
    return createDiscLoop(opts, backend, first);
  } catch (err) {
    release();
    throw err;
  }
}
