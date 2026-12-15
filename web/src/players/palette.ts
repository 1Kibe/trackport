// As cores dos players a partir da capa (a mesma conta dos mockups aprovados): os pixels viram grupos em
// OKLab e cada peça (tinta do CD, centro de uma cor, vinil, plástico e fita) escolhe o seu papel. Só
// números: quem chama lê os pixels da capa (num OffscreenCanvas, no worker) e passa aqui.

export type RGB = [number, number, number];

/** Um grupo de cor da capa em OKLCH, com o peso (fração dos pixels). */
export interface Group {
  L: number;
  C: number;
  h: number;
  w: number;
}

/** O que manda na capa: a principal, as que contrastam, a mais clara, a mais escura e as médias. */
export interface Palette {
  p1: Group;
  p2: Group;
  p3: Group;
  light: Group;
  dark: Group;
  /** croma médio */
  chroma: number;
  /** claridade média */
  lightness: number;
  groups: Group[];
}

/** Pixels RGBA de uma amostra quadrada da capa. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
}

export function rgbToLab(r: number, g: number, b: number): RGB {
  const f = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  r = f(r);
  g = f(g);
  b = f(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function labToLinear(L: number, a: number, b: number): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}

/** OKLCH -> sRGB de 0 a 1, baixando o croma até caber. */
export function lch(L: number, C: number, h: number): RGB {
  const r = (h * Math.PI) / 180;
  for (let c = C; ; c -= 0.006) {
    const v = labToLinear(L, Math.max(0, c) * Math.cos(r), Math.max(0, c) * Math.sin(r));
    if (c <= 0 || v.every((x) => x >= -0.0005 && x <= 1.0005))
      return v.map((x) => {
        x = Math.min(1, Math.max(0, x));
        return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      }) as RGB;
  }
}

/** sRGB (0 a 1) para luz linear. */
export const toLinear = (c: RGB): RGB => c.map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as RGB;

export const cssColor = (c: RGB) => `rgb(${c.map((x) => Math.round(x * 255)).join(",")})`;
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const dist = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 * 0.7 + (a[1] - b[1]) ** 2 * 2.2 + (a[2] - b[2]) ** 2 * 2.2;

// o lado das amostras de `groups` (56 x 56) e de `centerColor` (64 x 64): quem lê é nowplaying/coverSamples.ts
export { CENTER_SAMPLE, GROUP_SAMPLE } from "../nowplaying/coverSamples";

/** Nove grupos de cor (k-means em OKLab), com sementes que dependem só da capa: a mesma capa dá sempre os mesmos. */
export function groups(px: Pixels): Group[] {
  const d = px.data;
  const P: RGB[] = [];
  for (let i = 0; i + 3 < d.length; i += 4) P.push(rgbToLab(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255));
  if (!P.length) P.push([0.5, 0, 0]);
  const K = 9;
  let cs: RGB[] = [P[0]];
  while (cs.length < K) {
    let best = 0;
    let bi = 0;
    P.forEach((p, i) => {
      let m = Infinity;
      for (const q of cs) m = Math.min(m, dist(p, q));
      if (m > best) {
        best = m;
        bi = i;
      }
    });
    cs.push(P[bi]);
  }
  let count: number[] = [];
  for (let it = 0; it < 12; it++) {
    const s = cs.map(() => [0, 0, 0, 0]);
    for (const p of P) {
      let b = 0;
      let bd = 9;
      cs.forEach((q, i) => {
        const e = dist(p, q);
        if (e < bd) {
          bd = e;
          b = i;
        }
      });
      const t = s[b];
      t[0] += p[0];
      t[1] += p[1];
      t[2] += p[2];
      t[3]++;
    }
    count = s.map((t) => t[3]);
    cs = s.map((t, i) => (t[3] ? [t[0] / t[3], t[1] / t[3], t[2] / t[3]] : cs[i]));
  }
  return cs
    .map(([L, a, b], i) => ({ L, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360, w: count[i] / P.length }))
    .filter((q) => q.w > 0.004);
}

/** Três cores que mandam: a principal, a que mais contrasta com ela e uma terceira. */
export function palette(px: Pixels): Palette {
  const gs = groups(px);
  const vivid = (q: Group) => Math.min(q.C, 0.17) * Math.sqrt(q.w) * (q.L > 0.22 && q.L < 0.93 ? 1 : 0.35);
  const p1 = [...gs].sort((a, b) => vivid(b) - vivid(a))[0];
  const contrast = (q: Group, ...o: Group[]) => (0.25 + Math.min(...o.map((x) => hueGap(q.h, x.h))) / 120) * Math.min(q.C, 0.16) * Math.pow(q.w, 0.28);
  const p2 = gs.filter((q) => q !== p1).sort((a, b) => contrast(b, p1) - contrast(a, p1))[0] ?? p1;
  const p3 = gs.filter((q) => q !== p1 && q !== p2).sort((a, b) => contrast(b, p1, p2) - contrast(a, p1, p2))[0] ?? p2;
  const light = [...gs].sort((a, b) => b.L * b.w ** 0.12 - a.L * a.w ** 0.12)[0];
  const dark = [...gs].sort((a, b) => a.L / a.w ** 0.1 - b.L / b.w ** 0.1)[0];
  const chroma = gs.reduce((s, q) => s + q.C * q.w, 0);
  const lightness = gs.reduce((s, q) => s + q.L * q.w, 0);
  return { p1, p2, p3, light, dark, chroma, lightness, groups: gs };
}

/** Os estilos de fita que a capa pode escolher (o Automático). */
export type TapeModel = "crystal" | "smoke" | "neon" | "homemade";

/** Modo Automático: a capa decide o estilo, então a mesma música (e o mesmo álbum) tem sempre a mesma fita. */
export function tapeStyleFor(p: Palette): TapeModel {
  const part = (f: (q: Group) => boolean) => p.groups.reduce((s, q) => s + (f(q) ? q.w : 0), 0);
  const dark = part((q) => q.L < 0.35);
  const vivid = part((q) => q.C > 0.11 && q.L > 0.3);
  const light = part((q) => q.L > 0.75);
  if (dark > 0.5 || p.lightness < 0.36 || (p.chroma < 0.03 && p.lightness < 0.46)) return "smoke"; // capa escura
  if (vivid > 0.3 && p.chroma > 0.07) return "neon"; // cores fortes
  if (p.chroma < 0.024 || (light > 0.42 && p.chroma < 0.062)) return "homemade"; // clara ou quase sem cor
  return "crystal";
}

/** Puxa o croma da cor para um alvo, sem inventar cor em capa cinza. */
const chromaTo = (q: Group, target: number) => Math.min(target, q.C * 2.4);

/** A cor mais viva que aquele tom alcança: vermelho fica em claridade média, amarelo fica claro. Sem isso, vermelho clareado vira rosa. */
export function strongest(q: Group, target: number, min = 0.6, max = 0.86): RGB {
  const c = chromaTo(q, target);
  let best: RGB = lch(max, c, q.h);
  let score = -1;
  for (let L = max; L >= min; L -= 0.02) {
    const v = lch(L, c, q.h);
    const [, a, b] = rgbToLab(...v);
    const n = Math.hypot(a, b);
    if (n > score + 0.002) {
      score = n;
      best = v;
    }
  }
  return best;
}

/** A cor viva da capa (a principal; se ela for cinza, a mais viva das três). */
function leading(p: Palette): Group {
  return p.p1.C > 0.05 ? p.p1 : [p.p1, p.p2, p.p3].reduce((a, b) => (b.C > a.C * 1.15 ? b : a));
}

/** Metal dos parafusos: dourado em capa quente, aço em capa fria, cobre no meio. */
function metal(p: Palette): RGB {
  const q = p.p2.C > p.p1.C * 0.6 ? p.p2 : p.p1;
  if (q.C < 0.035) return [0.8, 0.8, 0.82];
  return hueGap(q.h, 75) < 62 ? [0.98, 0.76, 0.42] : hueGap(q.h, 30) < 40 ? [0.95, 0.62, 0.46] : [0.83, 0.84, 0.87];
}

/** As cores de uma fita: plástico, fita, carretel, papel da etiqueta, tintas e luzes. */
export interface TapeTheme {
  model: TapeModel;
  metal: RGB;
  body: RGB;
  density: number;
  diffuse: number;
  tape: RGB;
  tape2: RGB;
  tapeMetal: number;
  fluor?: number;
  reel: RGB;
  reelRough: number;
  pearl?: number;
  foil: RGB;
  roller: RGB;
  paper: RGB;
  ink: RGB;
  ink2: RGB;
  print: RGB;
  window: RGB;
  felt: RGB;
  f1: RGB;
  f2: RGB;
  f3: RGB;
  light: RGB;
  light2: RGB;
}

export function tapeTheme(model: TapeModel, p: Palette): TapeTheme {
  const { p1, p2, p3, light } = p;
  const base = { model, metal: metal(p) };
  let t: Omit<TapeTheme, "f1" | "f2" | "f3" | "light" | "light2"> & Partial<Pick<TapeTheme, "f1" | "f2" | "f3">>;
  if (model === "crystal") {
    t = {
      ...base,
      body: lch(0.8, chromaTo(p1, 0.12), p1.h),
      density: 1.0,
      diffuse: 0.05,
      tape: lch(0.54, chromaTo(p1, 0.19), p1.h),
      tape2: lch(0.27, chromaTo(p1, 0.11), p1.h),
      tapeMetal: 0.35,
      reel: lch(0.62, chromaTo(p2, 0.19), p2.h),
      reelRough: 0.2,
      foil: lch(0.79, Math.min(0.14, p3.C * 1.7), p3.h),
      roller: lch(0.76, chromaTo(p2, 0.15), p2.h),
      paper: lch(0.93, Math.min(0.035, light.C), light.h),
      ink: lch(0.4, chromaTo(p1, 0.11), p1.h),
      ink2: lch(0.6, chromaTo(p2, 0.17), p2.h),
      print: lch(0.95, 0.015, light.h),
      window: [0.16, 0.18, 0.19],
      felt: lch(0.75, 0.09, 65),
    };
  } else if (model === "smoke") {
    const q = p2.C > 0.055 ? p2 : p1;
    const o = q === p2 ? p1 : p2; // a cor que contrasta vira a tinta
    t = {
      ...base,
      body: lch(0.46, Math.min(0.05, p1.C), p1.h),
      density: 0.62,
      diffuse: 0.03,
      tape: lch(0.34, chromaTo(o, 0.06), o.h),
      tape2: lch(0.2, chromaTo(o, 0.03), o.h),
      tapeMetal: 0.4,
      reel: strongest(q, 0.19, 0.66, 0.82),
      reelRough: 0.2,
      foil: lch(0.3, chromaTo(o, 0.06), o.h),
      roller: strongest(q, 0.19, 0.66, 0.82),
      paper: [0.1, 0.1, 0.11],
      ink: lch(0.84, chromaTo(q, 0.17), q.h),
      ink2: lch(0.78, chromaTo(o, 0.15), o.h),
      print: strongest(q, 0.19, 0.7, 0.88),
      window: [0.05, 0.05, 0.06],
      felt: lch(0.5, 0.03, 60),
      metal: lch(0.82, chromaTo(q, 0.13), q.h),
    };
  } else if (model === "neon") {
    const warm = p2.C > p1.C ? p2 : p1;
    const other = warm === p1 ? p2 : p1;
    t = {
      ...base,
      body: [0.9, 0.95, 0.98],
      density: 0.35,
      diffuse: 0.05,
      tape: strongest(warm, 0.26),
      tape2: strongest(warm, 0.24, 0.46, 0.68),
      tapeMetal: 0,
      fluor: 0.2,
      reel: lch(0.5, chromaTo(other, 0.2), other.h),
      reelRough: 0.22,
      foil: lch(0.17, 0.02, other.h),
      roller: strongest(warm, 0.22),
      paper: strongest(p3, 0.18, 0.68, 0.86),
      ink: lch(0.2, 0.03, p3.h),
      ink2: lch(0.48, chromaTo(other, 0.2), other.h),
      print: lch(0.96, 0.01, 90),
      window: [0.07, 0.07, 0.09],
      felt: lch(0.72, 0.15, 50),
      metal: [0.83, 0.84, 0.87],
    };
  } else {
    t = {
      ...base,
      body: lch(0.93, Math.min(0.03, p1.C), p1.h),
      density: 0.45,
      diffuse: 0.09,
      tape: [0.31, 0.2, 0.145],
      tape2: [0.22, 0.135, 0.1],
      tapeMetal: 0.25,
      reel: lch(0.92, Math.min(0.02, light.C), light.h),
      reelRough: 0.24,
      pearl: 0.85,
      foil: lch(0.78, 0.012, 90),
      roller: lch(0.9, 0.02, 90),
      paper: lch(0.925, 0.032, 92),
      ink: [0.13, 0.14, 0.2],
      ink2: lch(0.6, chromaTo(p1, 0.15), p1.h),
      f1: lch(0.62, chromaTo(p1, 0.15), p1.h),
      f2: lch(0.7, chromaTo(p2, 0.15), p2.h),
      f3: lch(0.76, chromaTo(p3, 0.14), p3.h),
      print: lch(0.96, 0.01, 90),
      window: [0.1, 0.1, 0.11],
      felt: lch(0.75, 0.07, 65),
    };
  }
  return {
    ...t,
    f1: t.f1 ?? lch(0.62, chromaTo(p1, 0.16), p1.h),
    f2: t.f2 ?? lch(0.7, chromaTo(p2, 0.16), p2.h),
    f3: t.f3 ?? lch(0.78, chromaTo(p3, 0.15), p3.h),
    light: lch(0.7, chromaTo(p1, 0.09), p1.h),
    light2: lch(0.7, chromaTo(p2, 0.09), p2.h),
  };
}

/** As cores do vinil e da mesa. */
export interface VinylTheme {
  vinyl: RGB;
  crystal: RGB;
  base: RGB;
  mat: RGB;
  lightLabel: boolean;
  lightPaper: RGB;
  darkPaper: RGB;
}

/** Cores do vinil: o disco leva a cor principal da capa (a mais viva, se a principal for cinza); a base fica escura para o texto se ler. */
export function vinylTheme(p: Palette): VinylTheme {
  const q = leading(p);
  const vivid = q.C > 0.035;
  return {
    vinyl: vivid ? strongest(q, 0.2, 0.42, 0.62) : lch(0.21, Math.min(0.012, q.C), q.h),
    crystal: lch(0.88, Math.min(0.02, q.C * 0.35), q.h),
    base: lch(0.31, Math.min(0.04, q.C * 0.45), q.h),
    mat: lch(0.6, Math.min(0.03, p.light.C), p.light.h),
    lightLabel: p.lightness > 0.62,
    lightPaper: lch(0.93, Math.min(0.03, q.C * 0.3), q.h),
    darkPaper: lch(0.17, Math.min(0.03, q.C * 0.3), q.h),
  };
}

/** A cor do centro e a das letras dele, no mesmo tom. */
export interface CenterColor {
  color: RGB;
  letter: RGB;
}

/**
 * Centro de uma cor só: entre as cores da capa, a viva que mais se destaca da arte em volta do rótulo.
 * `px` é a capa inteira em `CENTER_SAMPLE` pixels de lado.
 */
export function centerColor(p: Palette, px: Pixels): CenterColor {
  const n = px.width;
  const d = px.data;
  const around: RGB[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / n;
      if (r < 0.16 || r > 0.27) continue;
      const i = (y * n + x) * 4;
      around.push(rgbToLab(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255));
    }
  if (!around.length) around.push([0.5, 0, 0]);
  // ponto a ponto: azul sobre azul perde, mesmo com outras cores no meio
  const far = (c: RGB) => {
    const l = rgbToLab(...c);
    return around.reduce((s, v) => s + Math.sqrt(dist(l, v)), 0) / around.length;
  };
  // quanto da arte em volta já tem esse tom
  const repeats = (h: number) => around.filter(([, a, b]) => Math.hypot(a, b) > 0.04 && hueGap((Math.atan2(b, a) * 180) / Math.PI + 360, h) < 24).length / around.length;
  // amarelo só é amarelo se for claro: perto desse tom, o teto de claridade sobe; entre as vivas, perde
  // quem já domina a arte; contra preto e creme, o desconto é leve
  const vivid = p.groups
    .filter((q) => q.C > 0.04 && q.w > 0.006)
    .map((q) => {
      const color = strongest(q, 0.2, 0.4, 0.62 + 0.13 * Math.exp(-(((q.h - 98) / 18) ** 2)));
      const base = 1.7 * far(color) + 0.5 * Math.min(q.C, 0.16) + 0.25 * Math.sqrt(q.w);
      const r = repeats(q.h);
      return { color, between: base - 0.9 * r, score: base - 0.2 * r };
    })
    .sort((a, b) => b.between - a.between)
    .slice(0, 1);
  const neutral = [lch(0.2, Math.min(0.02, p.p1.C), p.p1.h), lch(0.92, Math.min(0.025, p.light.C), p.light.h)].map((color) => ({ color, score: far(color) * 0.9 }));
  const pick = [...vivid, ...neutral].sort((a, b) => b.score - a.score)[0];
  const [L, a, b] = rgbToLab(...pick.color);
  return { color: pick.color, letter: lch(L > 0.5 ? L - 0.22 : L + 0.26, Math.hypot(a, b) * 0.8, ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360) };
}

/** Tinta do CD de uma cor: a cor principal da capa; amarelo só é amarelo se for claro. Capa sem cor vira preto. */
export function cdInk(p: Palette): RGB {
  const q = leading(p);
  return q.C > 0.035 ? strongest(q, 0.2, 0.42, 0.62 + 0.14 * Math.exp(-(((q.h - 98) / 20) ** 2))) : lch(0.21, Math.min(0.012, q.C), q.h);
}
