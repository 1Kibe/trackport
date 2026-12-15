// A fita em 3D: as medidas da norma (ECMA-34, figuras 2 a 6) e as peças, as mesmas contas do mockup aprovado.
// Medidas em milímetros. Origem: o centro da fita; x para a direita, y para cima, z para quem olha o lado A.
import { BufferAttribute, BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Path, Shape, ShapeGeometry, Vector2 } from "three";
import { circle, extrude, lathe, merge, type Pt, rect, roundPolygon } from "../three/geometry";

const PI = Math.PI;

/** As medidas da fita (mm). */
export const TAPE = (() => {
  const W = 100.4;
  const H = 63.8; // 56,9 + 6,9
  const yb = (v: number) => v - H / 2; // altura a partir da borda de baixo
  const TRAP_B = 34; // meia base do trapézio (68)
  const TRAP_H = 15;
  return {
    W,
    H,
    CORNER: 3,
    /** espessura do corpo e da parte alta (o trapézio) */
    THICK: 8.6,
    THICK_TRAP: 12,
    HUB_X: 42.5 / 2,
    HUB_Y: yb(6.9 + 27.9),
    /** furo do corpo para o eixo */
    HOLE: 11.1 / 2,
    /** ponta dos dentes do carretel e a largura deles */
    TOOTH: 7.8 / 2,
    TOOTH_W: 1.5,
    HUB_R: 21.7 / 2,
    TRAP_B,
    TRAP_H,
    TRAP_T: TRAP_B - TRAP_H * Math.tan((12 * PI) / 180),
    TRAP_Y: yb(TRAP_H),
    /** largura da fita magnética */
    TAPE_W: 3.81,
    PACK_MAX: 24.7,
    ROLLER: { x: 39.6, y: yb(6.1), r: 2.9 },
    SCREWS: [
      [-46.1, 27.8],
      [46.1, 27.8],
      [-46.1, -27.7],
      [46.1, -27.7],
    ] as readonly Pt[],
    SCREW_C: [0, yb(10.2)] as Pt,
    /** mm/s: a velocidade da fita cassete */
    SPEED: 47.6,
    yb,
  };
})();

export const WINDOW = { w: 19.2, h: 13.3, r: 1.5 };

const rad = (g: number) => (g * PI) / 180;

/** Anel de arco (parede curva). */
function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): Shape {
  const s = new Shape();
  s.absarc(cx, cy, r1, a0, a1, false);
  s.absarc(cx, cy, r0, a1, a0, true);
  s.closePath();
  return s;
}

const ring = (x: number, y: number, r0: number, r1: number) => {
  const s = circle(x, y, r1, Shape);
  s.holes.push(circle(x, y, r0));
  return s;
};

export const TRAP: readonly Pt[] = [
  [-TAPE.TRAP_B, -TAPE.H / 2],
  [TAPE.TRAP_B, -TAPE.H / 2],
  [TAPE.TRAP_T, TAPE.TRAP_Y],
  [-TAPE.TRAP_T, TAPE.TRAP_Y],
];

/** Contorno da chapa, com o recorte do trapézio embaixo (`d` para dentro). */
export function outline(d = 0): Shape {
  const s = new Shape();
  const x = TAPE.W / 2 - d;
  const y = TAPE.H / 2 - d;
  const r = Math.max(0.6, TAPE.CORNER - d);
  s.moveTo(-TAPE.TRAP_B - d, -y);
  s.lineTo(-TAPE.TRAP_T - d, TAPE.TRAP_Y + d * 0.9);
  s.lineTo(TAPE.TRAP_T + d, TAPE.TRAP_Y + d * 0.9);
  s.lineTo(TAPE.TRAP_B + d, -y);
  s.lineTo(x - r, -y);
  s.absarc(x - r, -y + r, r, -PI / 2, 0, false);
  s.lineTo(x, y - r);
  s.absarc(x - r, y - r, r, 0, PI / 2, false);
  s.lineTo(-x + r, y);
  s.absarc(-x + r, y - r, r, PI / 2, PI, false);
  s.lineTo(-x, -y + r);
  s.absarc(-x + r, -y + r, r, PI, 1.5 * PI, false);
  s.closePath();
  return s;
}

/** Metade do corpo (plástico transparente): chapa, paredes, golas, torres dos parafusos e nervuras. */
export function shellHalf(): BufferGeometry {
  const g: BufferGeometry[] = [];
  const zi = 3.05; // face interna da chapa
  const zt = TAPE.THICK / 2; // face externa

  // chapa
  const plate = outline(0);
  for (const s of [-1, 1]) plate.holes.push(circle(s * TAPE.HUB_X, TAPE.HUB_Y, TAPE.HOLE));
  for (const [x, y] of TAPE.SCREWS) plate.holes.push(circle(x, y, 2.55));
  plate.holes.push(rect(WINDOW.w, WINDOW.h, WINDOW.r, 0, TAPE.HUB_Y, Path));
  g.push(extrude(plate, zi, zt, 0.42, { seg: 4, curve: 40 }));

  // parede em volta (aberta embaixo, onde entra o cabeçote)
  const wall = new Shape();
  {
    const x = TAPE.W / 2;
    const y = TAPE.H / 2;
    const r = TAPE.CORNER;
    const e = 1.35;
    const xi = x - e;
    const yi = y - e;
    const ri = r - e;
    wall.moveTo(-TAPE.TRAP_B - 0.2, -y);
    wall.lineTo(-TAPE.TRAP_B - 0.2, -yi);
    wall.lineTo(-xi + ri, -yi);
    wall.absarc(-xi + ri, -yi + ri, ri, 1.5 * PI, PI, true);
    wall.lineTo(-xi, yi - ri);
    wall.absarc(-xi + ri, yi - ri, ri, PI, PI / 2, true);
    wall.lineTo(xi - ri, yi);
    wall.absarc(xi - ri, yi - ri, ri, PI / 2, 0, true);
    wall.lineTo(xi, -yi + ri);
    wall.absarc(xi - ri, -yi + ri, ri, 0, -PI / 2, true);
    wall.lineTo(TAPE.TRAP_B + 0.2, -yi);
    wall.lineTo(TAPE.TRAP_B + 0.2, -y);
    wall.lineTo(x - r, -y);
    wall.absarc(x - r, -y + r, r, -PI / 2, 0, false);
    wall.lineTo(x, y - r);
    wall.absarc(x - r, y - r, r, 0, PI / 2, false);
    wall.lineTo(-x + r, y);
    wall.absarc(-x + r, y - r, r, PI / 2, PI, false);
    wall.lineTo(-x, -y + r);
    wall.absarc(-x + r, -y + r, r, PI, 1.5 * PI, false);
    wall.closePath();
  }
  g.push(extrude(wall, 0.06, zi, 0.16, { seg: 2, curve: 20 }));

  // trapézio: degrau inclinado e tampa
  const lid = roundPolygon(TRAP, 0.9);
  for (const s of [-1, 1]) {
    lid.holes.push(circle(s * 24, TAPE.yb(3.5), 2.25));
    lid.holes.push(rect(4, 3.6, 1.45, s * 14, TAPE.yb(5), Path));
  }
  lid.holes.push(circle(TAPE.SCREW_C[0], TAPE.SCREW_C[1], 2.55));
  g.push(extrude(lid, 4.75, TAPE.THICK_TRAP / 2, 0.62, { seg: 4, curve: 24 }));
  const step = roundPolygon(
    [
      TRAP[0],
      [-TAPE.TRAP_T, TAPE.TRAP_Y],
      [TAPE.TRAP_T, TAPE.TRAP_Y],
      TRAP[1],
      [TAPE.TRAP_B - 1.35, -TAPE.H / 2],
      [TAPE.TRAP_T - 1.15, TAPE.TRAP_Y - 1.15],
      [-TAPE.TRAP_T + 1.15, TAPE.TRAP_Y - 1.15],
      [-TAPE.TRAP_B + 1.35, -TAPE.H / 2],
    ],
    0.35,
  );
  g.push(extrude(step, 1.2, 4.75, 0.14, { seg: 2, curve: 8 }));
  // parede de baixo entre as aberturas
  for (const s of [-1, 1])
    for (const [a, b] of [
      [7, 12],
      [16, 20],
    ])
      g.push(extrude(rect(b - a, 1.2, 0.3, (s * (a + b)) / 2, -TAPE.H / 2 + 0.62), 0.06, 4.75, 0.12, { seg: 1, curve: 6 }));

  // golas dos eixos: por dentro (guia do carretel) e o lábio de fora
  for (const s of [-1, 1]) {
    g.push(extrude(ring(s * TAPE.HUB_X, TAPE.HUB_Y, TAPE.HOLE + 0.02, 6.35), 2.0, zi, 0.14, { seg: 2, curve: 48 }));
    g.push(extrude(ring(s * TAPE.HUB_X, TAPE.HUB_Y, TAPE.HOLE + 0.25, 7.5), zt, zt + 0.34, 0.16, { seg: 3, curve: 56 }));
    g.push(extrude(ring(s * TAPE.HUB_X, TAPE.HUB_Y, 11.9, 12.5), 2.35, zi, 0.14, { seg: 2, curve: 64 }));
  }
  // parafusos: torre por dentro e rebaixo por fora
  for (const [x, y] of TAPE.SCREWS) {
    g.push(extrude(ring(x, y, 1.25, 2.75), 0.06, zi, 0.14, { seg: 2, curve: 24 }));
    g.push(extrude(ring(x, y, 2.6, 3.35), zt, zt + 0.22, 0.1, { seg: 2, curve: 28 }));
  }
  g.push(extrude(ring(TAPE.SCREW_C[0], TAPE.SCREW_C[1], 1.25, 2.7), 0.06, 4.75, 0.14, { seg: 2, curve: 24 }));
  // eixo dos roletes
  for (const s of [-1, 1]) g.push(extrude(ring(s * TAPE.ROLLER.x, TAPE.ROLLER.y, 0.35, 1.05), 1.95, zi, 0.1, { seg: 2, curve: 20 }));

  // nervuras: arcos acompanhando os carretéis
  for (const s of [-1, 1]) {
    const a = (g0: number, g1: number): [number, number] => (s < 0 ? [rad(g0), rad(g1)] : [rad(180 - g1), rad(180 - g0)]);
    const cx = s * TAPE.HUB_X;
    g.push(extrude(arc(cx, TAPE.HUB_Y, 26.0, 26.75, ...a(98, 168)), 0.4, zi, 0.14, { seg: 2, curve: 40 }));
    g.push(extrude(arc(cx, TAPE.HUB_Y, 26.0, 26.75, ...a(186, 226)), 0.4, zi, 0.14, { seg: 2, curve: 30 }));
    // canto de cima e das laterais
    g.push(extrude(rect(0.75, 5.6, 0.2, s * 41.6, 27.6), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(extrude(rect(0.75, 3.4, 0.2, s * 34.2, 28.8), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(extrude(rect(6.9, 0.75, 0.2, s * 45.4, 22.6), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(extrude(rect(3.4, 0.75, 0.2, s * 47.2, TAPE.HUB_Y), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(extrude(rect(5.2, 0.75, 0.2, s * 46.3, -15.4), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(extrude(rect(0.75, 5.8, 0.2, s * 36.2, -19.6), 0.6, zi, 0.12, { seg: 1, curve: 6 }));
    g.push(
      extrude(
        roundPolygon(
          [
            [s * 35.2, -17.4],
            [s * 42.6, -21.0],
            [s * 42.9, -20.3],
            [s * 35.5, -16.7],
          ],
          0.2,
        ),
        0.6,
        zi,
        0.1,
        { seg: 1, curve: 6 },
      ),
    );
    // pinos de encaixe
    for (const [x, y] of [
      [38, 25.4],
      [48.0, 13.5],
      [47.9, -8.5],
    ])
      g.push(extrude(ring(s * x, y, 0.55, 1.25), 0.2, zi, 0.14, { seg: 2, curve: 18 }));
    // lingueta contra gravação
    g.push(extrude(rect(6.2, 0.6, 0.15, s * 38, 26.9), 0.2, zi, 0.1, { seg: 1, curve: 6 }));
    // ressalto lateral (18 x 1 mm)
    g.push(extrude(rect(1.0, 18, 0.4, s * (TAPE.W / 2 + 0.5), TAPE.yb(13.8)), 0.06, 1.6, 0.35, { seg: 3, curve: 10 }));
    // blocos que guiam a fita (pontos P e S da figura 3)
    g.push(
      extrude(
        roundPolygon(
          [
            [s * 33.1, -18.6],
            [s * 30.6, -18.6],
            [s * 32.1, -26.6],
            [s * 33.3, -27.2],
            [s * 34.0, -26.4],
          ],
          0.4,
        ),
        0.06,
        4.75,
        0.14,
        { seg: 2, curve: 8 },
      ),
    );
    g.push(
      extrude(
        roundPolygon(
          [
            [s * 18.0, -22.4],
            [s * 19.7, -22.4],
            [s * 19.4, -26.6],
            [s * 18.7, -27.2],
            [s * 18.0, -26.6],
          ],
          0.4,
        ),
        0.06,
        4.75,
        0.14,
        { seg: 2, curve: 8 },
      ),
    );
    g.push(extrude(rect(11.2, 0.7, 0.2, s * 25.2, -23.6), 2.3, 4.75, 0.12, { seg: 1, curve: 6 }));
  }
  // travessas de cima
  for (const x of [-18, -12, -6, 0, 6, 12, 18]) {
    const h = Math.abs(x) > 15 ? 1.9 : Math.abs(x) > 9 ? 3.2 : 5.2;
    const dy = Math.abs(x) > 15 ? 0.95 : Math.abs(x) > 9 ? 1.6 : 2.6;
    g.push(extrude(rect(0.7, h, 0.2, x, 30.4 - dy), 1.1, zi, 0.12, { seg: 1, curve: 6 }));
  }
  // travessa do trapézio
  g.push(extrude(rect(24, 0.7, 0.2, 0, -18.2), 2.4, 4.75, 0.12, { seg: 1, curve: 6 }));
  for (const x of [-8, 8]) g.push(extrude(rect(0.7, 3.4, 0.2, x, -20.1), 2.4, 4.75, 0.1, { seg: 1, curve: 6 }));

  return merge(g);
}

/** Janela: peça separada, com moldura, encaixada entre os eixos. */
export function windowPane(): BufferGeometry {
  const { w, h, r } = WINDOW;
  const y = TAPE.HUB_Y;
  const frame = rect(w - 0.12, h - 0.12, r, 0, y);
  frame.holes.push(rect(w - 2.0, h - 2.0, r - 0.7, 0, y, Path));
  return merge([extrude(frame, 2.75, TAPE.THICK / 2 + 0.3, 0.3, { seg: 3, curve: 12 }), extrude(rect(w - 2.1, h - 2.1, r - 0.7, 0, y), 3.15, 4.0, 0.18, { seg: 2, curve: 12 })]);
}

/* ───────── peças de dentro ───────── */

/** Carretel: anel de fora, alma, gola, seis dentes e doze raios. */
/**
 * As peças que giram (carretel, rolete) são redesenhadas a cada quadro: a volta fica a 0,02 mm do arco
 * (~0,1 px no celular, ~0,2 px na maior janela do PC) e os cantos de 0,16 mm viram um chanfro. No celular
 * o carretel cai de ~83 mil para ~25 mil triângulos, e a imagem fica igual.
 */
export const TURNING_FINE = 0.2;

export function reel(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const p: Pt[] = [
    [10.85, 0],
    [10.85, 2.06],
    [9.95, 2.06],
    [9.75, 1.2],
    [8.05, 1.2],
    [7.85, 1.86],
    [6.7, 1.86],
    [6.5, 1.42],
    [5.52, 1.42],
    [5.46, 3.62],
    [5.0, 3.62],
    [5.0, 0],
  ];
  const back = p
    .slice(1, -1)
    .map(([r, z]): Pt => [r, -z])
    .reverse();
  parts.push(lathe([...p, ...back, [10.85, 0]], 0, 0, 160, 0.16, TURNING_FINE));
  for (let i = 0; i < 6; i++) {
    const tooth = extrude(
      roundPolygon(
        [
          [TAPE.TOOTH, -TAPE.TOOTH_W / 2],
          [5.15, -TAPE.TOOTH_W / 2 - 0.12],
          [5.15, TAPE.TOOTH_W / 2 + 0.12],
          [TAPE.TOOTH, TAPE.TOOTH_W / 2],
        ],
        0.22,
      ),
      -2.75,
      2.75,
      0.2,
      { seg: 3, curve: 6 },
    );
    tooth.rotateZ(rad(90 + i * 60));
    parts.push(tooth);
  }
  for (let i = 0; i < 12; i++) {
    const spoke = extrude(rect(1.75, 0.5, 0.15, 8.75, 0), -1.62, 1.62, 0.1, { seg: 1, curve: 4 });
    spoke.rotateZ(rad(15 + i * 30));
    parts.push(spoke);
  }
  return merge(parts);
}

/** Presilha que prende a ponta da fita no carretel. */
export function clip(): BufferGeometry {
  const s = new Shape();
  s.absarc(0, 0, 10.9, rad(-19), rad(19), false);
  s.absarc(0, 0, 8.3, rad(15), rad(-15), true);
  s.closePath();
  return merge([extrude(s, -2.02, 2.16, 0.18, { seg: 3, curve: 20 }), extrude(rect(0.5, 3.0, 0.2, 9.35, 0), 2.16, 2.34, 0.06, { seg: 1, curve: 5 })]);
}

export const metalRing = () =>
  lathe(
    [
      [10.0, 1.9],
      [10.0, 2.2],
      [10.62, 2.2],
      [10.62, 1.9],
      [10.0, 1.9],
    ],
    0,
    0,
    160,
    0.09,
  );

/** Bolo de fita: cilindro oco de raio R (a fita enrolada no carretel). */
export function pack(R: number, r0 = TAPE.HUB_R + 0.02): BufferGeometry {
  const h = TAPE.TAPE_W / 2;
  return lathe(
    [
      [r0, h],
      [R, h],
      [R, -h],
      [r0, -h],
    ],
    0,
    0,
    192,
    0.14,
  );
}

/** Folha deslizante: lâmina colorida embaixo dos carretéis, com as pistas em relevo. */
export function slipSheet(): BufferGeometry {
  const s = roundPolygon(
    [
      [-47.4, 29.0],
      [47.4, 29.0],
      [47.4, -12.0],
      [40.5, -17.6],
      [34.4, -20.4],
      [-34.4, -20.4],
      [-40.5, -17.6],
      [-47.4, -12.0],
    ],
    2.4,
  );
  for (const k of [-1, 1]) s.holes.push(circle(k * TAPE.HUB_X, TAPE.HUB_Y, 7.6));
  for (const k of [-1, 1]) s.holes.push(circle(k * 46.1, 27.8, 3.5));
  for (const k of [-1, 1]) {
    s.holes.push(rect(1.5, 9, 0.75, k * 44.2, TAPE.HUB_Y, Path));
    s.holes.push(circle(k * 30.2, -18.2, 1.0));
  }
  for (const y of [24.6, -15.4]) s.holes.push(circle(0, y, 1.25));
  const g = [extrude(s, -2.62, -2.42, 0.06, { seg: 1, curve: 64 })];
  for (const k of [-1, 1]) for (const r of [13.2, 16.2, 19.2, 22.2]) g.push(extrude(ring(k * TAPE.HUB_X, TAPE.HUB_Y, r, r + 0.9), -2.44, -2.2, 0.11, { seg: 2, curve: 96 }));
  for (let i = -3; i <= 3; i++) g.push(extrude(rect(5.2 - Math.abs(i) * 0.9, 0.5, 0.25, 0, TAPE.HUB_Y - 13.2 + i * 0.95), -2.44, -2.16, 0.12, { seg: 2, curve: 8 }));
  return merge(g);
}

export function roller(): BufferGeometry {
  const r = TAPE.ROLLER.r;
  return lathe(
    [
      [0.62, -2],
      [0.62, 2.35],
      [1.35, 2.35],
      [1.45, 1.35],
      [2.15, 1.35],
      [2.3, 2.1],
      [r, 2.1],
      [r, -2.1],
      [0.62, -2.1],
    ],
    0,
    0,
    72,
    0.18,
    TURNING_FINE,
  );
}

export function pin(r: number, z0: number, z1: number): BufferGeometry {
  return lathe(
    [
      [0, z1],
      [r, z1],
      [r, z0],
      [0, z0],
    ],
    0,
    0,
    36,
    0.16,
  );
}

/** Chapa de aço atrás do feltro, com as abas dobradas. */
export function shield(): BufferGeometry {
  const u = [extrude(rect(17.2, 0.45, 0.1, 0, -24.35), -4.3, 4.35, 0.08, { seg: 1, curve: 4 })];
  const tab = rect(17.2, 3.1, 0.35, 0, -25.75);
  tab.holes.push(rect(4.2, 1.1, 0.5, 0, -25.4, Path));
  for (const s of [-1, 1]) tab.holes.push(circle(s * 6.4, -25.5, 0.55));
  u.push(extrude(tab, 4.0, 4.4, 0.1, { seg: 2, curve: 12 }));
  return merge(u);
}

/** Lâmina de cobre em arco, que aperta o feltro. */
export function spring(): BufferGeometry {
  const a: Pt[] = [];
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const x = -9.2 + (18.4 * i) / n;
    a.push([x, -26.35 - 1.15 * Math.cos((x / 9.2) * (PI / 2)) ** 2]);
  }
  const s = new Shape();
  a.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  [...a].reverse().forEach(([x, y]) => s.lineTo(x, y + 0.26));
  s.closePath();
  const g = [extrude(s, -2.4, 2.6, 0.05, { seg: 1, curve: 4 })];
  for (const k of [-1, 1]) g.push(extrude(rect(2.3, 1.5, 0.3, k * 9.5, -25.95), -2.8, 3.0, 0.12, { seg: 2, curve: 6 }));
  return merge(g);
}

export const felt = () => extrude(rect(5.0, 1.75, 0.35, 0, -28.35), -1.9, 1.95, 0.22, { seg: 3, curve: 8 });

/** Parafuso com fenda Phillips e o fundo da fenda: os mesmos do aparelho do CD. */
export { screw, screwSlot } from "../three/geometry";

/* ───────── caminho da fita ───────── */

/** Tangente externa entre dois círculos, do lado `side` (+1 ou -1). */
function tangent(c1: Vector2, r1: number, c2: Vector2, r2: number, side: number): [Vector2, Vector2] {
  const d = c2.clone().sub(c1);
  const L = d.length();
  const u = d.clone().divideScalar(L);
  const n = new Vector2(-u.y, u.x).multiplyScalar(side);
  const c = (r1 - r2) / L;
  const s = Math.sqrt(Math.max(0, 1 - c * c));
  const m = u.clone().multiplyScalar(c).add(n.multiplyScalar(s));
  return [c1.clone().addScaledVector(m, r1), c2.clone().addScaledVector(m, r2)];
}

/** O caminho da fita de um carretel ao outro, passando pelos roletes e pelo cabeçote. */
export function tapePath(Rl: number, Rr: number): Vector2[] {
  const side = (s: number, R: number) => {
    const hub = new Vector2(s * TAPE.HUB_X, TAPE.HUB_Y);
    const rol = new Vector2(s * TAPE.ROLLER.x, TAPE.ROLLER.y);
    const [a, b] = tangent(hub, R, rol, TAPE.ROLLER.r + 0.06, s < 0 ? -1 : 1);
    const start = Math.atan2(a.y - hub.y, a.x - hub.x);
    const lap: Vector2[] = []; // a última volta em torno do bolo, antes de descer para o rolete
    for (let i = 64; i >= 1; i--) {
      const t = start + s * ((i * 5.6) / 64);
      lap.push(new Vector2(hub.x + Math.cos(t) * R, hub.y + Math.sin(t) * R));
    }
    const out = [...lap, a, b];
    const a0 = Math.atan2(b.y - rol.y, b.x - rol.x);
    const a1 = -PI / 2;
    for (let i = 1; i <= 10; i++) {
      let d = a1 - a0;
      if (s < 0 && d < 0) d += 2 * PI;
      if (s > 0 && d > 0) d -= 2 * PI;
      const t = a0 + (d * i) / 10;
      out.push(new Vector2(rol.x + Math.cos(t) * (TAPE.ROLLER.r + 0.06), rol.y + Math.sin(t) * (TAPE.ROLLER.r + 0.06)));
    }
    return out;
  };
  const left = side(-1, Rl);
  const right = side(1, Rr).reverse();
  const middle = (
    [
      [-33.3, -27.45],
      [-18.7, -27.45],
      [-9.6, -28.1],
      [-2.6, -29.35],
      [2.6, -29.35],
      [9.6, -28.1],
      [18.7, -27.45],
      [33.3, -27.45],
    ] as const
  ).map(([x, y]) => new Vector2(x, y - 0.3));
  return [...left, ...middle, ...right];
}

/** A tira de fita (3,81 mm em z) ao longo do caminho. */
export function tapeStrip(pts: readonly Vector2[], thick = 0.16): BufferGeometry {
  const h = TAPE.TAPE_W / 2;
  const pos: number[] = [];
  const nor: number[] = [];
  const n = pts.length;
  const N = pts.map((_, i) => {
    const t = pts[Math.min(n - 1, i + 1)]
      .clone()
      .sub(pts[Math.max(0, i - 1)])
      .normalize();
    return new Vector2(-t.y, t.x);
  });
  type V3 = [number, number, number];
  const quad = (a: V3, b: V3, c: V3, d: V3, na: V3, nb: V3) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    nor.push(...na, ...nb, ...nb, ...na, ...nb, ...na);
  };
  const e = thick / 2;
  const P = (v: Vector2, m: Vector2, k: number, z: number): V3 => [v.x + m.x * k, v.y + m.y * k, z];
  for (let i = 0; i < n - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    const a = N[i];
    const b = N[i + 1];
    quad(P(p, a, e, -h), P(q, b, e, -h), P(q, b, e, h), P(p, a, e, h), [a.x, a.y, 0], [b.x, b.y, 0]);
    quad(P(q, b, -e, -h), P(p, a, -e, -h), P(p, a, -e, h), P(q, b, -e, h), [-b.x, -b.y, 0], [-a.x, -a.y, 0]);
    quad(P(p, a, e, h), P(q, b, e, h), P(q, b, -e, h), P(p, a, -e, h), [0, 0, 1], [0, 0, 1]);
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new Float32BufferAttribute(nor, 3));
  return g;
}

/* ───────── planos de impressão (uv a partir de x, y) ───────── */

function bodyUv(g: BufferGeometry): BufferGeometry {
  const p = g.attributes.position;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = p.getX(i) / TAPE.W + 0.5;
    uv[i * 2 + 1] = p.getY(i) / TAPE.H + 0.5;
  }
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  return g;
}

/** O plano da serigrafia na face da chapa. */
export function printPlane(): BufferGeometry {
  const s = outline(0.5);
  for (const k of [-1, 1]) s.holes.push(circle(k * TAPE.HUB_X, TAPE.HUB_Y, 7.6));
  const g = bodyUv(new ShapeGeometry(s, 40));
  g.translate(0, 0, TAPE.THICK / 2 + 0.015);
  return g;
}

/** O plano da serigrafia em cima do trapézio. */
export function trapPlane(): BufferGeometry {
  const g = bodyUv(
    new ShapeGeometry(
      roundPolygon(
        TRAP.map(([x, y]): Pt => [x * 0.965, y === TAPE.TRAP_Y ? y - 0.8 : y + 0.6]),
        0.6,
      ),
      12,
    ),
  );
  g.translate(0, 0, TAPE.THICK_TRAP / 2 + 0.015);
  return g;
}

/** Etiqueta de papel (contorno `shape`), com espessura e quina; uv de 0 a 1 na caixa dela. */
export function paper(shape: Shape, box: readonly [number, number, number, number], z = TAPE.THICK / 2, thick = 0.14): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: thick - 0.06, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.05, bevelOffset: -0.05, bevelSegments: 2, curveSegments: 40 });
  g.translate(0, 0, z + 0.03);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - box[0]) / box[2], (p.getY(i) - box[1]) / box[3]);
  return g;
}

