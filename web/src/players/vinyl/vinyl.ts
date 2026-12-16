// Vinil: o toca-discos do mockup aprovado (disco.js, braco.js, vinil.js) com a combinação escolhida: arte da capa
// no disco inteiro, centro de uma cor, mesa de seda e o braço que acompanha o andamento da música. Camada
// transparente por cima da seda de verdade, em WebGL2; o three.js entra só para desenhar o braço (arm.ts).
//
// Só se recalcula o que anda. A cena parada (disco, prato, anel e as sombras na seda) é somada aos poucos, até 72
// amostras, e depois fica pronta; o braço fica numa imagem que só se refaz quando ele se mexe. Tocando, cada quadro
// é: o disco girando por cima da cena pronta (rótulo, arte, pontinhos do prato, sombra do braço), o brilho (1/4),
// quatro borrões (1/4) e o quadro final: as mesmas 7 passadas do Só o CD.
//
// Troca de música (como no mockup): guarda a imagem de agora sem o braço, refaz a cena com a cor nova e a revela
// em 0,55 s; o braço sobe, vai ao começo da música e desce. Com movimento reduzido, o disco não gira, o braço não
// anima (vai direto) e a troca só esmaece, com o braço junto.
import { gpuPace, refineBudget } from "../../nowplaying/discPace";
import * as THREE from "three";
import { playerRenderer } from "../three/warm";
import { type CoverHow, coverBitmap, createDiscLoop, type DiscBackend, type DiscLoop, type DiscParams, type DiscTexture, FIRST_COVER } from "../../nowplaying/discLoop";
import { layoutSize } from "../../nowplaying/discSize";
import { BLUR_F, BRIGHT_F, finalShader, SCREEN_V } from "../cd/cdShaders";
import { type CoverPixels, coverSamples, DEFAULT_BACKDROP, type StageOptions } from "../cd/discStage";
import type { CoverSamples } from "../../nowplaying/coverSamples";
import { DISC_FONTS, loadFonts } from "../fonts";
import { type Frame, frameFit, STAGE_FRAMES } from "../frames";
import { anisotropy, contextLost, dropTarget, type GL, gpuDone, imageTexture, makeTarget, playerContext, programs, type Target, type TargetFormat, targetFormat, touchTargets, uniformsOf, yieldTask } from "../gl";
import { centerColor, palette, type RGB, toLinear, vinylTheme } from "../palette";
import { Arm, type ArmPose, LAMP, needleAt, PIVOT } from "./arm";
import { GROOVE_SIZE, grooveData, LABEL_SIZE, labelCanvas, type VinylSong } from "./vinylArt";
import { BANDS, COMPOSE_F, LABEL_SPAN, SCENE_F, VINYL } from "./vinylShaders";

/** Passadas de cada quadro com a cena pronta (as mesmas do Só o CD). */
export const PASSES_PER_FRAME = 7;
/** Amostras da cena parada (luz macia e bordas lisas), como no mockup. */
export const MAX_SAMPLES = 72;
/** O teto de amostras por quadro enquanto a cena se forma: 3 nas 12 primeiras (ela aparece logo), depois 2. */
export const samplesFor = (n: number) => (n >= MAX_SAMPLES ? 0 : Math.min(MAX_SAMPLES - n, n < 12 ? 3 : 2));
/** Faixas de cada amostra: a parte do refino que entra num quadro (refineBudget) é contada nelas. */
export const STRIPS = 8;
/** Distância da câmera (mm): a perspectiva da foto do mockup no computador. */
export const CAMERA_MM = 700;
/** A câmera olha o disco de cima, 9° para a frente. */
export const TILT_DEG = 9;
/** A troca de música revela a cena nova nesse tempo, depois de 10 amostras. */
export const FADE_SECONDS = 0.55;
/** 33⅓ rotações por minuto, em rad/s. */
export const SPIN = 3.4907;
/** Quantos pontinhos tem cada fileira do prato (a de 180 fica parada na luz da rede a 33⅓). */
export const STROBE_ROWS = [191, 186, 180, 174] as const;
/**
 * Quanto uma fileira de `dots` pontinhos parece andar (rad/s) na luz da lâmpada, que pisca 100 vezes por segundo
 * como a rede elétrica: de um lampejo ao outro o prato anda quase um pontinho, e o que se vê é a diferença.
 */
export const strobeDrift = (speed: number, dots: number) => speed * SPIN - (2 * Math.PI * 100) / dots;

const norm = (v: readonly number[]): [number, number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
/** A luz do quarto: o sol que entra pela janela (direção e cor), a luz difusa e a janela (posição e meia largura). */
export const LIGHT = {
  key: norm([-0.62, 0.5, 0.78]),
  keyColor: [1 * 1.95, 0.93 * 1.95, 0.82 * 1.95] as RGB,
  ambient: [0.8 * 0.2, 0.88 * 0.2, 1 * 0.2] as RGB,
  window: [-10, 8, 122] as RGB,
};

/** As cores de uma capa no vinil (sRGB): o vinil (borda e cápsula), o fundo do prato e o centro com a letra. */
export interface VinylColors {
  vinyl: RGB;
  mat: RGB;
  center: RGB;
  letter: RGB;
}

export function vinylColors(groups: CoverPixels, center: CoverPixels): VinylColors {
  const p = palette(groups);
  const t = vinylTheme(p);
  const c = centerColor(p, center);
  return { vinyl: t.vinyl, mat: t.mat, center: c.color, letter: c.letter };
}

/** Onde está o braço: o andamento que a agulha marca (0 a 1) e quanto ele subiu (0 a 1). */
export interface ArmMotion {
  progress: number;
  lift: number;
}

/**
 * Um passo do braço, como no mockup: tocando, a agulha segue a música; para pular (mais que 0,4% da música) ou
 * pausar, ele sobe; no alto, vai até o ponto novo, e desce. Com movimento reduzido, vai direto.
 */
export function stepArm(s: ArmMotion, target: number, playing: boolean, dt: number, still: boolean): ArmMotion {
  const goal = Math.max(0, Math.min(1, target));
  if (still) return { progress: goal, lift: playing ? 0 : 1 };
  const dp = goal - s.progress;
  const jump = Math.abs(dp) > 0.004;
  const up = jump || !playing ? 1 : 0;
  let lift = s.lift + (up - s.lift) * (1 - Math.exp(-dt * 7));
  if (Math.abs(up - lift) < 1e-3) lift = up;
  const progress = jump ? (lift > 0.7 ? s.progress + dp * (1 - Math.exp(-dt * 6)) : s.progress) : goal;
  return { progress, lift };
}

/** O prato pesa: demora a pegar (2,6/s) e a parar (1,9/s). 0 = parado, 1 = 33⅓. */
export function stepSpeed(v: number, on: boolean, dt: number): number {
  const goal = on ? 1 : 0;
  const next = v + (goal - v) * (1 - Math.exp(-dt * (on ? 2.6 : 1.9)));
  if (!on && next < 0.003) return 0;
  if (on && 1 - next < 1e-4) return 1;
  return next;
}

/** A câmera do toca-discos no canvas de `w` x `h`: o disco onde o quadro manda, na perspectiva de CAMERA_MM. */
export interface VinylView {
  cam: THREE.PerspectiveCamera;
  /** a matriz que leva do canvas (-1 a 1) ao mundo, para o shader */
  inv: Float32Array;
  eye: [number, number, number];
  /** pixels por milímetro na altura do disco */
  pxPerMm: number;
}

export function vinylCamera(w: number, h: number, frame: Frame = STAGE_FRAMES.vinyl, distance = CAMERA_MM, tiltDeg = TILT_DEG): VinylView {
  const place = frameFit(w, h, frame);
  const pxPerMm = place.scale / VINYL.R;
  const th = (tiltDeg * Math.PI) / 180;
  const cam = new THREE.PerspectiveCamera((2 * Math.atan(h / (2 * pxPerMm * distance)) * 180) / Math.PI, w / h, distance * 0.25, distance * 4);
  cam.up.set(0, Math.cos(th), Math.sin(th));
  cam.position.set(0, -Math.sin(th) * distance, Math.cos(th) * distance);
  cam.lookAt(0, 0, 0);
  cam.updateProjectionMatrix();
  cam.projectionMatrix.elements[8] = -(place.cx * 2 - 1);
  cam.projectionMatrix.elements[9] = -(1 - place.cy * 2);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  cam.updateMatrixWorld();
  const inv = new THREE.Matrix4().copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
  return { cam, inv: new Float32Array(inv.elements), eye: [cam.position.x, cam.position.y, cam.position.z], pxPerMm };
}

/** O braço visto pelo vinil (o de verdade usa o three.js; os testes, um de mentira). */
export interface ArmView {
  readonly where: readonly [number, number, number, number];
  readonly shown: ArmPose;
  /** a imagem do braço, ou nada se ainda não foi desenhada */
  texture(): WebGLTexture | null;
  setColor(c: RGB): void;
  /** devolve se a imagem precisa ser refeita */
  setPose(p: ArmPose): boolean;
  resize(w: number, h: number, view: VinylView, half: boolean): void;
  /** refaz a imagem se precisa; devolve se desenhou */
  render(view: VinylView): boolean;
  /** o contexto mexeu em textura fora do three.js */
  touched(): void;
  dispose(): void;
}

/** O braço de verdade: o three.js no mesmo contexto, montado aos pedaços. */
export async function threeArm(canvas: HTMLCanvasElement | OffscreenCanvas, gl: GL): Promise<ArmView> {
  const renderer = playerRenderer(canvas, gl);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  const arm = new Arm(renderer);
  try {
    // aos pedaços: no worker de desenho, a seda não fica sem quadro enquanto o braço se monta
    await arm.build(yieldTask, () => !gl.isContextLost());
  } catch (err) {
    arm.dispose();
    renderer.dispose();
    throw err;
  }
  renderer.resetState();
  return {
    get where() {
      return arm.where;
    },
    get shown() {
      return arm.shown;
    },
    texture: () => (arm.target ? ((renderer.properties.get(arm.target.texture) as { __webglTexture?: WebGLTexture }).__webglTexture ?? null) : null),
    setColor: (c) => arm.setColor(c),
    setPose: (p) => arm.setPose(p),
    resize(w, h, view, half) {
      arm.resize(w, h, view.cam, view.pxPerMm, half);
      renderer.resetState();
    },
    render(view) {
      renderer.resetState();
      const drew = arm.render(view.cam);
      renderer.resetState();
      return drew;
    },
    touched: () => renderer.resetState(),
    dispose() {
      arm.dispose();
      renderer.dispose();
    },
  };
}

interface VinylSet extends DiscTexture {
  cover: WebGLTexture;
  label: WebGLTexture;
  colors: VinylColors;
  song: VinylSong;
}

/** As três imagens da cena parada, num alvo só (cada passada escreve nas três). */
interface Scene {
  fb: WebGLFramebuffer;
  tex: WebGLTexture[];
}

function makeScene(gl: GL, w: number, h: number, f: TargetFormat): Scene {
  const fb = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const tex = [0, 1, 2].map((i) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    return t;
  });
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { fb, tex };
}

function dropScene(gl: GL, s: Scene | null) {
  if (!s) return;
  gl.deleteFramebuffer(s.fb);
  for (const t of s.tex) gl.deleteTexture(t);
}

/** O ruído dos sulcos numa textura que se repete, com mipmaps e filtro anisotrópico (o disco é visto de lado). */
function grooveTexture(gl: GL): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GROOVE_SIZE, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, grooveData());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const a = anisotropy(gl);
  if (a.ext) gl.texParameterf(gl.TEXTURE_2D, a.ext.TEXTURE_MAX_ANISOTROPY_EXT, a.max);
  return t;
}

const ease = (t: number) => t * t * (3 - 2 * t);

/** Monta o vinil no canvas. `makeArm`: o braço (o de verdade por padrão). */
export async function createVinyl(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  opts: StageOptions,
  makeArm: (canvas: HTMLCanvasElement | OffscreenCanvas, gl: GL) => Promise<ArmView> = threeArm,
): Promise<DiscLoop> {
  const size = opts.size ?? layoutSize(canvas as HTMLCanvasElement);
  const gl: GL = playerContext(canvas);
  const still = opts.reducedMotion;
  let released = false;
  let arm: ArmView | null = null;
  const release = () => {
    if (released) return;
    released = true;
    arm?.dispose();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  try {
    const fmt = targetFormat(gl);
    const lost = contextLost(canvas);
    // as letras do rótulo e das escalas do braço precisam das fontes já carregadas
    await loadFonts(DISC_FONTS);
    arm = await makeArm(canvas, gl);
    const a = arm;
    // montados sem parar a tela (programs, em gl.ts)
    const progs = await programs(gl, {
      scene: [SCREEN_V, SCENE_F],
      compose: [SCREEN_V, COMPOSE_F],
      bright: [SCREEN_V, BRIGHT_F],
      blur: [SCREEN_V, BLUR_F],
      final: [SCREEN_V, finalShader(".32")],
    });
    const u = {
      scene: uniformsOf(gl, progs.scene),
      compose: uniformsOf(gl, progs.compose),
      bright: uniformsOf(gl, progs.bright),
      blur: uniformsOf(gl, progs.blur),
      final: uniformsOf(gl, progs.final),
    };
    const vao = gl.createVertexArray();
    const groove = grooveTexture(gl);
    a.touched();

    let backdrop: RGB = opts.backdrop ?? DEFAULT_BACKDROP;
    // capa subida esperando o rótulo: se o vinil for desfeito nesse meio, ela sai junto
    let dead = false;
    const inflight = new Set<WebGLTexture>();
    const makeSet = async (bitmap: ImageBitmap, song: VinylSong, samples?: CoverSamples): Promise<VinylSet> => {
      const px = coverSamples(bitmap, samples);
      const colors = vinylColors(px.groups, px.center);
      const cover = imageTexture(gl, bitmap, true);
      a.touched();
      bitmap.close();
      inflight.add(cover);
      await yieldTask(); // a capa já subiu; o rótulo vai no próximo pedaço
      inflight.delete(cover);
      if (dead) {
        gl.deleteTexture(cover);
        return { cover, label: cover, colors, song, dispose() {} };
      }
      const label = imageTexture(gl, labelCanvas(song, colors.center, colors.letter), true);
      a.touched();
      return {
        cover,
        label,
        colors,
        song,
        dispose() {
          gl.deleteTexture(cover);
          gl.deleteTexture(label);
        },
      };
    };

    let lastSong: VinylSong = { title: "", artist: "" };
    const first = await makeSet(await coverBitmap(null, FIRST_COVER), lastSong);
    let cur = first;
    a.setColor(cur.colors.vinyl);

    // o que anda: o prato, os pontinhos na luz da lâmpada e o braço
    let speed = 0;
    let turn = 0;
    const phase = [0, 0, 0, 0];
    let motion: ArmMotion = { progress: 0, lift: 1 };
    let playing = false;
    let turning = false; // o prato gira (tocando e com a janela à vista)
    let goal = 0;
    // a cena parada: quantas amostras já somou (e quantas faixas da seguinte); a troca de música: o quanto a cena nova
    // já apareceu
    let n = 0;
    let part = 0;
    let mix = 1;
    let drawnOnce = false;
    let dirty = true;
    let drawn = { turn: Number.NaN, speed: Number.NaN };
    let last = performance.now();
    let cursorSent = false;

    let scene: Scene | null = null;
    let targets: { c: Target; b1: Target; b2: Target } | null = null;
    // o retrato da troca de música (e o de reserva, para uma troca no meio de outra): só existem depois da primeira
    let before: Target | null = null;
    let spare: Target | null = null;
    let view = vinylCamera(1, 1);
    let w = 1;
    let h = 1;
    const resize = () => {
      [w, h] = size.current;
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (targets) for (const t of Object.values(targets)) dropTarget(gl, t);
      dropScene(gl, scene);
      dropTarget(gl, before);
      dropTarget(gl, spare);
      before = spare = null;
      mix = 1;
      const qw = Math.max(1, w >> 2);
      const qh = Math.max(1, h >> 2);
      targets = { c: makeTarget(gl, w, h, fmt), b1: makeTarget(gl, qw, qh, fmt), b2: makeTarget(gl, qw, qh, fmt) };
      scene = makeScene(gl, w, h, fmt);
      view = vinylCamera(w, h);
      a.touched();
      a.resize(w, h, view, fmt.scale === 1);
      n = part = 0;
      dirty = true;
    };
    resize();

    const pass = (p: WebGLProgram, target: { fb: WebGLFramebuffer; w: number; h: number } | null) => {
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
    const shade: [number, number] = [LIGHT.key[0] / LIGHT.key[2], LIGHT.key[1] / LIGHT.key[2]];

    /**
     * Soma `parts` faixas de amostra à cena parada. A cena guarda a média das amostras, então uma amostra pela metade
     * não muda o brilho: as linhas dela já têm uma amostra a mais que as outras, só isso.
     */
    const accumulate = (parts: number) => {
      if (!scene || parts <= 0 || n >= MAX_SAMPLES) return;
      const s = u.scene;
      gl.useProgram(progs.scene);
      gl.uniformMatrix4fv(s("uInv"), false, view.inv);
      gl.uniform3fv(s("uCam"), view.eye);
      bind(0, groove, s("tGroove"));
      gl.uniform3fv(s("uTint"), toLinear(cur.colors.vinyl));
      gl.uniform3fv(s("uMat"), toLinear(cur.colors.mat));
      gl.uniform3fv(s("uKey"), LIGHT.key);
      gl.uniform3fv(s("uKeyC"), LIGHT.keyColor);
      gl.uniform3fv(s("uAmb"), LIGHT.ambient);
      gl.uniform3fv(s("uWin"), LIGHT.window);
      gl.uniform2f(s("uSize"), w, h);
      gl.uniform1f(s("uScale"), fmt.scale);
      gl.uniform1fv(s("uBands"), [...BANDS]);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fb);
      gl.viewport(0, 0, w, h);
      while (parts > 0 && n < MAX_SAMPLES) {
        // as faixas seguidas da mesma amostra vão num desenho só (a amostra inteira, sem recorte)
        const take = Math.min(parts, STRIPS - part);
        const cut = take < STRIPS;
        if (cut) {
          const y0 = Math.round((h * part) / STRIPS);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, y0, w, Math.round((h * (part + take)) / STRIPS) - y0);
        }
        gl.blendColor(0, 0, 0, 1 / (n + 1));
        gl.uniform1f(s("uSample"), n);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (cut) gl.disable(gl.SCISSOR_TEST);
        parts -= take;
        part += take;
        if (part === STRIPS) {
          part = 0;
          n++;
        }
      }
      gl.disable(gl.BLEND);
    };

    /** O quadro do disco num alvo: o de cada quadro, ou o retrato da troca (`snapshot`). */
    const compose = (target: Target, snapshot: boolean) => {
      if (!scene) return;
      const c = u.compose;
      gl.useProgram(progs.compose);
      gl.uniformMatrix4fv(c("uInv"), false, view.inv);
      gl.uniform3fv(c("uCam"), view.eye);
      bind(0, scene.tex[0], c("tA"));
      bind(1, scene.tex[1], c("tB"));
      bind(2, scene.tex[2], c("tC"));
      bind(3, cur.label, c("tLabel"));
      bind(4, cur.cover, c("tCover"));
      bind(5, mix < 1 ? (before?.tex ?? null) : null, c("tBefore"));
      const armTex = a.texture();
      bind(6, armTex, c("tArm"));
      // sem imagem do braço ainda, a caixa fica fora do canvas (uma unidade vazia lê preto opaco)
      const box = armTex ? a.where : [-10, -10, 1, 1];
      gl.uniform4f(c("uArmBox"), box[0], box[1], box[2], box[3]);
      gl.uniform1f(c("uTurn"), turn);
      gl.uniform1f(c("uMix"), mix < 1 && before ? ease(mix) : 1);
      gl.uniform1f(c("uVel"), speed);
      gl.uniform1f(c("uGlow"), 0.35 + 0.65 * Math.min(1, speed));
      gl.uniform1f(c("uScale"), fmt.scale);
      gl.uniform1f(c("uArmFirst"), still ? 1 : 0);
      gl.uniform1f(c("uBare"), snapshot && !still ? 1 : 0);
      gl.uniform1f(c("uTexel"), LABEL_SIZE / LABEL_SPAN);
      const needle = a.shown.needle;
      gl.uniform2f(c("uNeedle"), needle[0], needle[1]);
      gl.uniform2f(c("uPivot"), PIVOT[0], PIVOT[1]);
      gl.uniform2f(c("uShade"), shade[0], shade[1]);
      gl.uniform2f(c("uLamp"), LAMP[0], LAMP[1]);
      gl.uniform3fv(c("uTint"), toLinear(cur.colors.vinyl));
      gl.uniform4f(c("uPhase"), phase[0], phase[1], phase[2], phase[3]);
      pass(progs.compose, target);
    };

    /** A troca de música: guarda o que está na tela (sem o braço; no movimento reduzido, com ele) para esmaecer. */
    const capture = () => {
      // a cena acabou de ser refeita (o canvas mudou de tamanho: a janela ou o degrau de qualidade) e ainda não tem
      // amostra: vazia, ela é preto opaco (a = quanto da seda passa), e o retrato mostraria um quadrado preto até a
      // música nova juntar 10 amostras (segundos numa placa lenta). Sem o que mostrar, a troca é seca
      const empty = n === 0 && part === 0 && !(mix < 1 && before);
      if (!targets || !drawnOnce || empty || gl.isContextLost()) {
        mix = 1;
        return;
      }
      before ??= makeTarget(gl, w, h, fmt);
      spare ??= makeTarget(gl, w, h, fmt);
      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND);
      compose(spare, true);
      gl.bindVertexArray(null);
      [before, spare] = [spare, before];
      mix = 0;
      a.touched();
    };

    /** O fim do quadro: a cena composta com o braço, o brilho em volta e o quadro final no canvas. */
    const finish = () => {
      if (!targets) return;
      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      compose(targets.c, false);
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
    };

    const settled = () => speed === (turning && !still ? 1 : 0) && motion.lift === (Math.abs(goal - motion.progress) > 0.004 || !playing ? 1 : 0) && motion.progress === goal;

    const pace = gpuPace(gl);
    const budget = refineBudget(pace, samplesFor(0) * STRIPS);

    const backend: DiscBackend<VinylSet> = {
      makeTexture: (bitmap: ImageBitmap, how?: CoverHow) => {
        if (how?.backdrop) backdrop = how.backdrop;
        if (how?.label) lastSong = { title: how.label.title, artist: how.label.artist };
        return makeSet(bitmap, lastSong, how?.samples);
      },
      setCovers(cover) {
        if (cover === cur) return;
        capture();
        cur = cover;
        a.setColor(cur.colors.vinyl);
        n = part = 0;
        dirty = true;
      },
      busy: () => n < MAX_SAMPLES || mix < 1 || !settled(),
      settling: () => n < MAX_SAMPLES || mix < 1,
      draw(p: DiscParams) {
        if (!targets || !scene || gl.isContextLost()) return;
        const now = performance.now();
        const real = (now - last) / 1000;
        // depois de o laço dormir, as transições recomeçam com o passo de um quadro
        const dt = real > 0.1 ? 1 / 60 : Math.max(0, real);
        last = now;
        playing = p.playing > 0;
        goal = Math.max(0, Math.min(1, p.progress));
        // o prato gira só com a janela à vista (sem foco, para como pausado); o braço segue a música
        turning = p.turning > 0;
        speed = stepSpeed(speed, turning && !still, dt);
        turn += speed * SPIN * dt;
        if (speed > 0.5) for (let i = 0; i < 4; i++) phase[i] += strobeDrift(speed, STROBE_ROWS[i]) * dt;
        motion = stepArm(motion, goal, playing, dt, still);
        if (mix < 1 && n >= 10) mix = Math.min(1, mix + dt / FADE_SECONDS);
        const armMoved = a.setPose({ needle: needleAt(motion.progress), lift: motion.lift, glow: 0.35 + 0.65 * Math.min(1, speed) });
        // nada mudou na imagem (o ponteiro passou por cima, por exemplo): a tela fica como está
        if (!dirty && !armMoved && n >= MAX_SAMPLES && mix >= 1 && turn === drawn.turn && speed === drawn.speed) return;
        dirty = false;
        drawn = { turn, speed };
        gl.bindVertexArray(vao);
        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);
        if (n < MAX_SAMPLES) {
          let parts = Math.min(budget(), samplesFor(n) * STRIPS);
          // a primeira amostra entra inteira quando a cena aparece já (antes dela, a cena não tem imagem); na troca de
          // música, a cena nova só aparece depois de 10 amostras, e até lá a tela mostra o retrato da anterior
          if (n === 0 && !(mix < 1 && before)) parts = Math.max(parts, STRIPS - part);
          accumulate(parts);
        }
        gl.bindVertexArray(null);
        if (armMoved) a.render(view);
        finish();
        drawnOnce = true;
        a.touched();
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
        for (const s of new Set([cur, ...live])) s.dispose();
        gl.deleteTexture(groove);
        if (targets) for (const t of Object.values(targets)) dropTarget(gl, t);
        targets = null;
        dropScene(gl, scene);
        scene = null;
        dropTarget(gl, before);
        dropTarget(gl, spare);
        before = spare = null;
        for (const p of Object.values(progs)) gl.deleteProgram(p);
        gl.deleteVertexArray(vao);
        release();
      },
      // a troca de música é a do vinil (o esmaecimento acima): a capa troca na hora, sem virar o disco
      swap: { seconds: 0.6, flip: () => 0, at: 0, again: 1 },
      // o braço anda com o andamento também pausado (pular a música com ela parada)
      showsTime: true,
      // o toca-discos não segue o ponteiro nem vira: o cursor fica o de sempre
      pointer() {
        if (!cursorSent) {
          cursorSent = true;
          opts.onSignal?.({ cursor: false });
        }
        return false;
      },
      click: () => true,
      flip: () => true,
    };
    // antes de aparecer, aos pedaços e esperando a GPU entre eles: o primeiro uso de cada alvo e a primeira amostra,
    // uma faixa por vez (juntos, no primeiro quadro, paravam a GPU do celular por ~100 ms)
    const alive = () => !dead && !gl.isContextLost();
    const sc = scene as Scene | null;
    const tg = targets as { c: Target; b1: Target; b2: Target } | null;
    if (sc && tg) await touchTargets(gl, [...sc.tex, tg.c.tex, tg.b1.tex, tg.b2.tex], alive);
    while (n === 0 && alive()) {
      gl.bindVertexArray(vao);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      accumulate(1);
      gl.bindVertexArray(null);
      await gpuDone(gl);
    }
    a.touched();
    return createDiscLoop(opts, backend, first);
  } catch (err) {
    release();
    throw err;
  }
}
