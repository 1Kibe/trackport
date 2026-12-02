// Equalizador de 6 faixas: definição das faixas, migração das configurações antigas e a lógica
// pura (teclado, texto em dB, curva) usada pelo gráfico. Sem Web Audio aqui, para testar sem navegador.

export const EQ_MIN = -12;
export const EQ_MAX = 12;

export interface EqBand {
  hz: number;
  label: string;
  /** rótulo curto do gráfico no celular */
  short: string;
  type: "lowshelf" | "peaking" | "highshelf";
  q: number;
}

export const EQ_BANDS: readonly EqBand[] = [
  { hz: 60, label: "60 Hz", short: "60", type: "lowshelf", q: 1 },
  { hz: 150, label: "150 Hz", short: "150", type: "peaking", q: 1 },
  { hz: 400, label: "400 Hz", short: "400", type: "peaking", q: 1 },
  { hz: 1000, label: "1 kHz", short: "1k", type: "peaking", q: 1 },
  { hz: 2400, label: "2,4 kHz", short: "2,4k", type: "peaking", q: 1 },
  { hz: 15000, label: "15 kHz", short: "15k", type: "highshelf", q: 1 },
];

/** Ganho em dB de cada uma das 6 faixas, na ordem de EQ_BANDS. */
export type Eq = number[];

export const flatEq = (): Eq => EQ_BANDS.map(() => 0);

export const clampDb = (v: number): number => Math.min(EQ_MAX, Math.max(EQ_MIN, v));

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Aceita o formato atual (6 ganhos) e o antigo ({ bass, mid, treble }); qualquer outra coisa vira plano. */
export function normalizeEq(raw: unknown): Eq {
  if (Array.isArray(raw)) {
    return raw.length === EQ_BANDS.length && raw.every(isNum) ? raw.map(clampDb) : flatEq();
  }
  if (raw && typeof raw === "object") {
    const { bass, mid, treble } = raw as Record<string, unknown>;
    if (isNum(bass) && isNum(mid) && isNum(treble)) {
      return [bass, bass, mid, mid, treble, treble].map(clampDb);
    }
  }
  return flatEq();
}

/** "+4 dB", "0 dB", "−3 dB" (com o sinal de menos de verdade). */
export function formatDb(v: number): string {
  const r = Math.round(v * 10) / 10;
  const abs = Math.abs(r).toString().replace(".", ",");
  if (r > 0) return `+${abs} dB`;
  if (r < 0) return `−${abs} dB`;
  return "0 dB";
}

/** Novo valor para uma tecla apertada num ponto do gráfico, ou null se a tecla não é do ponto. */
export function eqKeyAction(key: string, value: number): number | null {
  switch (key) {
    case "ArrowUp":
    case "ArrowRight":
      return clampDb(value + 1);
    case "ArrowDown":
    case "ArrowLeft":
      return clampDb(value - 1);
    case "PageUp":
      return clampDb(value + 3);
    case "PageDown":
      return clampDb(value - 3);
    case "Home":
      return EQ_MIN;
    case "End":
      return EQ_MAX;
    default:
      return null;
  }
}

export interface Pt {
  x: number;
  y: number;
}

export interface Seg {
  p0: Pt;
  c1: Pt;
  c2: Pt;
  p1: Pt;
}

/** Curva cúbica monótona (Fritsch-Carlson): passa por todos os pontos e nunca passa dos vizinhos. */
export function curveSegments(pts: readonly Pt[]): Seg[] {
  const n = pts.length;
  if (n < 2) return [];
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1].x - pts[i].x);
    slope.push((pts[i + 1].y - pts[i].y) / (pts[i + 1].x - pts[i].x));
  }
  const m: number[] = new Array(n).fill(0);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      m[i] = (3 * a * slope[i]) / h;
      m[i + 1] = (3 * b * slope[i]) / h;
    }
  }
  return pts.slice(0, -1).map((p0, i) => {
    const p1 = pts[i + 1];
    return {
      p0,
      p1,
      c1: { x: p0.x + dx[i] / 3, y: p0.y + (m[i] * dx[i]) / 3 },
      c2: { x: p1.x - dx[i] / 3, y: p1.y - (m[i + 1] * dx[i]) / 3 },
    };
  });
}

/** Y da curva de Bézier de um segmento no parâmetro t (0..1). */
export function bezierY(s: Seg, t: number): number {
  const u = 1 - t;
  return u * u * u * s.p0.y + 3 * u * u * t * s.c1.y + 3 * u * t * t * s.c2.y + t * t * t * s.p1.y;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Caminho SVG (`d`) da curva que passa pelos pontos. */
export function curvePath(pts: readonly Pt[]): string {
  const segs = curveSegments(pts);
  if (!segs.length) return "";
  let d = `M${r2(segs[0].p0.x)} ${r2(segs[0].p0.y)}`;
  for (const s of segs) d += `C${r2(s.c1.x)} ${r2(s.c1.y)} ${r2(s.c2.x)} ${r2(s.c2.y)} ${r2(s.p1.x)} ${r2(s.p1.y)}`;
  return d;
}
