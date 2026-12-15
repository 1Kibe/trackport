// Peças de geometria dos players em 3D (aparelho do CD, vinil, fita), as mesmas contas dos mockups.
// Medidas em milímetros. Tudo sai sem índice e só com posição e direção, para as peças poderem ser unidas
// numa malha só (menos chamadas de desenho).
import { BufferGeometry, type Curve, CylinderGeometry, EllipseCurve, ExtrudeGeometry, LatheGeometry, LineCurve, Path, QuadraticBezierCurve, Shape, Vector2 } from "three";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const PI = Math.PI;
type PathKind = typeof Shape | typeof Path;
export type Pt = readonly [number, number];

/**
 * O quanto a corda de uma curva pode se afastar dela, em mm: menos de um décimo de pixel mesmo com a peça grande numa
 * tela 4K (~16 px/mm). As curvas saíam com o mesmo número de pontos em qualquer tamanho, e cantos de 1 a 2 mm viravam
 * centenas de triângulos de fração de pixel: cada um custa ao menos um bloco de 2x2 pixels do shader inteiro (a lâmina
 * da fita, com 63 mil triângulos, custava 16 ms por quadro no celular; como um retângulo, 1,5 ms).
 */
export const ARC_TOL = 0.004;

/** Quantos trechos um arco de raio `r` e ângulo `turn` (radianos) precisa para ficar a `ARC_TOL` dele, até `most`. */
export function arcSegments(r: number, turn: number, most: number, tol = ARC_TOL): number {
  if (!(r > tol)) return Math.max(1, Math.min(most, 4));
  const step = 2 * Math.acos(1 - tol / r);
  return Math.max(2, Math.min(most, Math.ceil(Math.abs(turn) / step)));
}

/** O ângulo que um arco de elipse percorre, como o three.js conta. */
function ellipseTurn(c: EllipseCurve): number {
  const TAU = 2 * PI;
  let d = c.aEndAngle - c.aStartAngle;
  const same = Math.abs(d) < Number.EPSILON;
  while (d < 0) d += TAU;
  while (d > TAU) d -= TAU;
  if (d < Number.EPSILON) d = same ? 0 : TAU;
  if (c.aClockwise && !same) d = d === TAU ? -TAU : d - TAU;
  return d;
}

/**
 * A mesma figura com cada curva trocada por segmentos retos, tantos quantos a curva precisa (`ARC_TOL`) e nunca mais
 * do que o three.js faria com `curve` (os pontos caem na própria curva, com o mesmo passo de parâmetro).
 */
function flatten<P extends Path>(src: P, curve: number, K: new () => P): P {
  const out = new K();
  out.autoClose = src.autoClose;
  for (const c of src.curves as Curve<Vector2>[]) {
    if (c instanceof LineCurve) {
      out.curves.push(c);
      continue;
    }
    let n = curve;
    if (c instanceof EllipseCurve) n = arcSegments(Math.max(c.xRadius, c.yRadius), ellipseTurn(c), curve * 2);
    else if (c instanceof QuadraticBezierCurve) {
      // a corda de um trecho de parâmetro h fica a |v0 − 2·v1 + v2|·h²/4 da curva
      const d = c.v0.clone().sub(c.v1).sub(c.v1).add(c.v2).length();
      n = Math.max(1, Math.min(curve, Math.ceil(Math.sqrt(d / (4 * ARC_TOL)))));
    }
    const pts = c.getPoints(n);
    for (let i = 0; i + 1 < pts.length; i++) if (!pts[i].equals(pts[i + 1])) out.curves.push(new LineCurve(pts[i], pts[i + 1]));
  }
  return out;
}

/** Retângulo de cantos redondos, centrado em (cx, cy). */
export function rect(w: number, h: number, r: number, cx = 0, cy = 0, K: PathKind = Shape): Shape {
  const s = new K() as Shape;
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const y0 = cy - h / 2;
  const y1 = cy + h / 2;
  const q = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3);
  s.moveTo(x0 + q, y0);
  s.lineTo(x1 - q, y0);
  s.absarc(x1 - q, y0 + q, q, -PI / 2, 0, false);
  s.lineTo(x1, y1 - q);
  s.absarc(x1 - q, y1 - q, q, 0, PI / 2, false);
  s.lineTo(x0 + q, y1);
  s.absarc(x0 + q, y1 - q, q, PI / 2, PI, false);
  s.lineTo(x0, y0 + q);
  s.absarc(x0 + q, y0 + q, q, PI, 1.5 * PI, false);
  return s;
}

export function circle(x: number, y: number, r: number, K: PathKind = Path): Shape {
  const p = new K() as Shape;
  p.absarc(x, y, r, 0, PI * 2, false);
  return p;
}

export function polygon(pts: readonly Pt[], K: PathKind = Shape): Shape {
  const s = new K() as Shape;
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

/** Polígono com os cantos arredondados. */
export function roundPolygon(pts: readonly Pt[], r: number, K: PathKind = Shape): Shape {
  const s = new K() as Shape;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = new Vector2(...pts[i]);
    const da = new Vector2(...pts[(i + n - 1) % n]).sub(p);
    const db = new Vector2(...pts[(i + 1) % n]).sub(p);
    const q = Math.min(r, da.length() / 2, db.length() / 2);
    const p1 = p.clone().add(da.setLength(q));
    const p2 = p.clone().add(db.setLength(q));
    if (i === 0) s.moveTo(p1.x, p1.y);
    else s.lineTo(p1.x, p1.y);
    s.quadraticCurveTo(p.x, p.y, p2.x, p2.y);
  }
  s.closePath();
  return s;
}

/**
 * As peças já calculadas, pela medida: abrir o player de novo não refaz as contas (triangular, chanfrar e alisar custava
 * 0,4 a 0,7 s de CPU no celular a cada abertura). Quem pede recebe uma cópia, que pode girar e mexer à vontade. Guarda
 * até `MADE_MAX` bytes; passou disso, sai a usada há mais tempo.
 */
const made = new Map<string, { data: Float64Array; g: BufferGeometry; bytes: number }>();
let madeBytes = 0;
export const MADE_MAX = 24 << 20;

const bytesOf = (g: BufferGeometry) => Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0);

function remembered(input: readonly number[], make: () => BufferGeometry): BufferGeometry {
  const data = Float64Array.from(input);
  const words = new Uint32Array(data.buffer);
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 16777619);
  const key = `${h >>> 0}:${data.length}`;
  const hit = made.get(key);
  if (hit && hit.data.length === data.length && hit.data.every((v, i) => Object.is(v, data[i]))) {
    // a mais recente vai para o fim (a primeira da fila é a que sai)
    made.delete(key);
    made.set(key, hit);
    return hit.g.clone();
  }
  const g = make();
  const bytes = bytesOf(g);
  if (bytes <= MADE_MAX / 4) {
    if (hit) {
      made.delete(key);
      madeBytes -= hit.bytes;
    }
    made.set(key, { data, g: g.clone(), bytes });
    madeBytes += bytes;
    for (const [k, v] of made) {
      if (madeBytes <= MADE_MAX) break;
      made.delete(k);
      madeBytes -= v.bytes;
    }
  }
  return g;
}

/** Esquece as peças guardadas (testes). */
/** Quantas peças estão guardadas (para os testes do preparo). */
export const shapesKept = (): number => made.size;

export function forgetShapes(): void {
  made.clear();
  madeBytes = 0;
}

const pointsOf = (p: Path): number[] => p.getPoints().flatMap((v) => [v.x, v.y]);

/** Deixa só posição e direção (sem índice), com as quinas vivas acima de `angle`. */
export function clean(g: BufferGeometry, angle = 0.55): BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const k of Object.keys(out.attributes)) if (k !== "position" && k !== "normal") out.deleteAttribute(k);
  const creased = toCreasedNormals(out, angle);
  if (creased !== out) out.dispose();
  out = creased;
  return out;
}

/** Só posição e direção, sem mexer nas normais. */
export function strip(g: BufferGeometry): BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  for (const k of Object.keys(out.attributes)) if (k !== "position" && k !== "normal") out.deleteAttribute(k);
  return out;
}

/** Extrusão de z0 a z1 com chanfro `b`, mantendo a medida externa. */
export function extrude(shape: Shape, z0: number, z1: number, b = 0.2, { seg = 3, curve = 28, ang = 0.55 } = {}): BufferGeometry {
  const flat = flatten(shape, curve, Shape);
  flat.holes = shape.holes.map((h) => flatten(h, curve, Path));
  const outer = pointsOf(flat);
  const key = [z0, z1, b, seg, curve, ang, outer.length, ...outer];
  for (const h of flat.holes) {
    const q = pointsOf(h);
    key.push(q.length, ...q);
  }
  return remembered(key, () => extruded(flat, z0, z1, b, seg, curve, ang));
}

function extruded(flat: Shape, z0: number, z1: number, b: number, seg: number, curve: number, ang: number): BufferGeometry {
  const bz = Math.min(b, (z1 - z0) / 2 - 0.01);
  const raw = new ExtrudeGeometry(flat, {
    depth: z1 - z0 - 2 * bz,
    bevelEnabled: b > 0,
    bevelThickness: bz,
    bevelSize: b,
    bevelOffset: -b,
    bevelSegments: seg,
    curveSegments: curve,
    steps: 1,
  });
  raw.translate(0, 0, z0 + bz);
  const g = clean(raw, ang);
  // as faces planas ficam planas de verdade; a quina arredondada começa exatamente na direção delas
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const cap = (i: number, z: number) => Math.abs(p.getZ(i) - z) < 1e-3;
  for (let i = 0; i < p.count; i += 3) {
    for (const [z, d] of [
      [z1, 1],
      [z0, -1],
    ] as const) {
      const t = [cap(i, z), cap(i + 1, z), cap(i + 2, z)];
      const all = t.every(Boolean);
      for (let k = 0; k < 3; k++) if (all || (t[k] && seg >= 2 && b > 0)) n.setXYZ(i + k, 0, 0, d);
    }
  }
  return g;
}

export const merge = (list: BufferGeometry[]): BufferGeometry => {
  const g = mergeGeometries(list, false);
  for (const x of list) x.dispose();
  return g;
};

/** Arredonda cada quina do perfil, com um ponto de apoio para o trecho reto continuar reto. */
export function fillet(p: readonly Pt[], r: number, n = 5): Pt[] {
  const out: Pt[] = [];
  const V = (q: Pt) => new Vector2(q[0], q[1]);
  p.forEach((q, i) => {
    if (i === 0 || i === p.length - 1) return out.push(q);
    const c = V(q);
    const a = V(p[i - 1]).sub(c);
    const b = V(p[i + 1]).sub(c);
    const m = Math.min(r, a.length() * 0.42, b.length() * 0.42);
    if (a.angleTo(b) > 3.05 || m < 1e-3) return out.push(q);
    a.setLength(m);
    b.setLength(m);
    const ap = 0.06 * m;
    out.push([c.x + a.x * (1 + ap / m), c.y + a.y * (1 + ap / m)]);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const u = (1 - t) * (1 - t);
      const w = t * t;
      out.push([c.x + a.x * u + b.x * w, c.y + a.y * u + b.y * w]);
    }
    out.push([c.x + b.x * (1 + ap / m), c.y + b.y * (1 + ap / m)]);
  });
  return out;
}

/** Torno: perfil em (r, z) girado em volta do eixo z. */
/**
 * `fine`: o que a peça precisa de perto. O padrão (1) é a curva a ARC_TOL do arco, com seis trechos por canto
 * arredondado; abaixo de 1 a volta pode ficar mais longe do arco (ARC_TOL / fine) e os cantos com menos
 * trechos, para peças que se redesenham a cada quadro e nunca aparecem grandes na tela.
 */
export function lathe(profile: readonly Pt[], x = 0, y = 0, seg = 96, edge = 0.11, fine = 1): BufferGeometry {
  return remembered([x, y, seg, edge, fine, profile.length, ...profile.flat()], () => turned(profile, x, y, seg, edge, fine));
}

function turned(profile: readonly Pt[], x: number, y: number, seg: number, edge: number, fine: number): BufferGeometry {
  // a volta inteira com tantos trechos quantos o maior raio precisa (ARC_TOL), nunca mais que `seg`
  const turns = arcSegments(Math.max(...profile.map(([r]) => r)), 2 * PI, seg, ARC_TOL / fine);
  const g = new LatheGeometry(
    fillet(profile, edge, Math.max(1, Math.round(5 * fine))).map(([r, z]) => new Vector2(r, z)),
    turns,
  );
  g.rotateX(PI / 2); // y -> z
  g.translate(x, y, 0);
  return clean(g, 0.42);
}

/** Parafuso com fenda Phillips. */
export function screw(): BufferGeometry {
  const R = 2.42;
  const c = 0.36;
  const l = 1.38;
  const s = circle(0, 0, R, Shape);
  s.holes.push(
    polygon(
      [
        [c, c],
        [l, c],
        [l, -c],
        [c, -c],
        [c, -l],
        [-c, -l],
        [-c, -c],
        [-l, -c],
        [-l, c],
        [-c, c],
        [-c, l],
        [c, l],
      ],
      Path,
    ),
  );
  return extrude(s, -0.9, 0.5, 0.34, { seg: 5, curve: 48, ang: 0.35 });
}

/** O fundo escuro da fenda do parafuso. */
export function screwSlot(): BufferGeometry {
  const g = new CylinderGeometry(1.5, 1.5, 0.1, 24).rotateX(PI / 2);
  g.translate(0, 0, -0.62);
  return clean(g);
}
