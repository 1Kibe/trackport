// Os desenhos 2D do CD player (placa de circuito, rótulo da pilha, visor), os mesmos dos mockups. Marca
// só a do próprio app; números e nomes de peça inventados. Desenhados em OffscreenCanvas (worker ou página).

type G = OffscreenCanvasRenderingContext2D;

/** Um canvas desenhado por `f`. */
export function drawing(w: number, h: number, f: (g: G, w: number, h: number) => void): OffscreenCanvas {
  const c = new OffscreenCanvas(w, h);
  f(c.getContext("2d")!, w, h);
  return c;
}

/** Sorteio com semente: a mesma placa toda vez. */
export const seeded = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

export const font = (g: G, weight: number, px: number, family = "Archivo Narrow") => {
  g.font = `${weight} ${px}px "${family}"`;
};

/** Chips da placa: x, y, largura, altura (mm), nome e por quantos lados saem as pernas. */
export const CHIPS = [
  [56, 54, 17, 17, "TP5021", 4],
  [-4.5, -72.5, 11, 7, "TP04", 2],
  [66.5, -18, 7, 11, "74HC", 3],
  [-67.2, 20, 6.4, 12, "BA61", 3],
] as const;
/** Capacitores: x, y, raio e altura (mm). */
export const CAPS = [
  [-61, 59, 5.2, 12],
  [-48.5, 63.5, 4.2, 10],
  [-64.5, 45.5, 4.2, 10],
  [10.5, -73, 4.4, 11],
  [20, -69.5, 3.4, 9],
  [35, 66, 3.6, 9],
  [-27, 67, 2.6, 8],
] as const;

/** Placa de circuito em três canais: trilhas (vermelho), metal à mostra (verde) e impressão branca (azul). */
export const boardArt = () =>
  drawing(1500, 1600, (g, W, H) => {
    const k = 10;
    const X = (x: number) => (x + 75) * k;
    const Y = (y: number) => (74 - y) * k;
    const rnd = seeded(4127);
    const D = [
      [1, 0],
      [0.7, 0.7],
      [0, 1],
      [-0.7, 0.7],
      [-1, 0],
      [-0.7, -0.7],
      [0, -1],
      [0.7, -0.7],
    ];
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = "lighter";
    g.lineJoin = g.lineCap = "round";
    g.strokeStyle = "#a00";
    g.lineWidth = 0.34 * k;
    for (let i = 0; i < 190; i++) {
      // feixes de trilhas com dobras a 45 graus
      let x = -74 + 148 * rnd();
      let y = -84 + 156 * rnd();
      let dir = Math.floor(rnd() * 4) * 2;
      const n = 2 + Math.floor(rnd() * 6);
      const pts: [number, number][] = [[x, y]];
      for (let s = 0; s < 3; s++) {
        const l = 3 + rnd() * 13;
        x += D[dir][0] * l;
        y += D[dir][1] * l;
        pts.push([x, y]);
        dir = (dir + (rnd() < 0.5 ? 1 : 7)) % 8;
      }
      for (let j = 0; j < n; j++) {
        const o = j * 0.57;
        g.beginPath();
        pts.forEach(([a, b], z) => (z ? g.lineTo(X(a + o), Y(b - o)) : g.moveTo(X(a + o), Y(b - o))));
        g.stroke();
      }
    }
    for (let i = 0; i < 420; i++) {
      const x = X(-74 + 148 * rnd());
      const y = Y(-84 + 156 * rnd());
      g.fillStyle = "#0d0";
      g.beginPath();
      g.arc(x, y, 0.46 * k, 0, 7);
      g.fill();
      g.globalCompositeOperation = "source-over";
      g.fillStyle = "#000";
      g.beginPath();
      g.arc(x, y, 0.2 * k, 0, 7);
      g.fill();
      g.globalCompositeOperation = "lighter";
    }
    g.strokeStyle = g.fillStyle = "#00f";
    g.lineWidth = 0.18 * k;
    g.textAlign = "center";
    let n = 301;
    for (const [x, y, w, h] of CHIPS) {
      g.strokeRect(X(x - w / 2 - 1.6), Y(y + h / 2 + 1.6), (w + 3.2) * k, (h + 3.2) * k);
      font(g, 600, 1.7 * k);
      g.fillText(`IC${n++}`, X(x), Y(y - h / 2 - 3.4));
    }
    for (const [x, y, r] of CAPS) {
      g.beginPath();
      g.arc(X(x), Y(y), (r + 0.7) * k, 0, 7);
      g.stroke();
    }
    font(g, 700, 2.6 * k);
    g.fillText("TP-50  PRINCIPAL", X(8), Y(66));
    font(g, 600, 1.5 * k);
    for (let i = 0; i < 90; i++) g.fillText(`${"RCCQD"[i % 5]}${100 + ((i * 37) % 800)}`, X(-72 + 144 * rnd()), Y(-82 + 152 * rnd()));
  });

/** Rótulo enrolado na pilha, com o nome do app. */
export const batteryArt = () =>
  drawing(1024, 512, (g, W, H) => {
    g.fillStyle = "#17181b";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#c9803f";
    g.fillRect(W * 0.8, 0, W * 0.2, H);
    g.fillStyle = "#e9c08f";
    g.fillRect(W * 0.795, 0, 5, H);
    g.textBaseline = "middle";
    for (const y of [H * 0.1, H * 0.6]) {
      g.fillStyle = "#f2efe8";
      font(g, 800, 92, "Geist Variable");
      g.fillText("TRACKPORT", 40, y + 60);
      font(g, 600, 40);
      g.fillText("PILHA ALCALINA   AA   1,5 V", 44, y + 128);
      font(g, 800, 90, "Geist Variable");
      g.fillStyle = "#1a1410";
      g.fillText("+", W * 0.885, y + 70);
    }
  });

/** Desenho de um adesivo de `w` x `h` mm, com a origem no centro e `res` pixels por mm. */
export const stickerArt = (w: number, h: number, res: number, f: (g: G) => void) =>
  drawing(Math.round(w * res), Math.round(h * res), (g) => {
    g.scale(res, res);
    g.translate(w / 2, h / 2);
    f(g);
  });

/** Tamanho do canvas do visor. */
export const SCREEN_W = 820;
export const SCREEN_H = 216;

// algarismos de 5 x 7 pontos
const DIGITS = [
  "01110100011000110001100011000101110",
  "00100011000010000100001000010001110",
  "01110100010000100010001000100011111",
  "11111000100010000010000011000101110",
  "00010001100101010010111110001000010",
  "11111100001111000001000011000101110",
  "00110010001000011110100011000101110",
  "11111000010001000100010000100001000",
  "01110100011000101110100011000101110",
  "01110100011000101111000010001001100",
];

export const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** O texto do visor: faixa com dois algarismos, tempo com cinco casas. */
export function screenText(track: number, seconds: number) {
  return { track: String(Math.max(0, Math.min(99, Math.floor(track)))).padStart(2, "0"), time: mmss(Math.max(0, Math.min(5999, seconds))).padStart(5, " ") };
}

/**
 * O visor do aparelho, em três canais: vermelho = pontos acesos, verde = apagados, azul = o brilho em volta
 * dos acesos. `scratch` é um canvas do mesmo tamanho para o brilho (guardado entre chamadas).
 */
export function drawScreen(c: OffscreenCanvas, scratch: OffscreenCanvas, track: string, time: string, playing: boolean) {
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.globalCompositeOperation = "source-over";
  g.filter = "none";
  g.fillStyle = "#000";
  g.fillRect(0, 0, SCREEN_W, SCREEN_H);
  g.globalCompositeOperation = "lighter";
  const d = 10.8;
  const write = (txt: string, x0: number) => {
    let x = x0;
    for (const q of txt) {
      if (q === ":") {
        for (const l of [2, 4]) {
          g.fillStyle = "#f00";
          g.fillRect(x, 48 + l * d * 1.45, d * 0.76, d * 1.12);
        }
        x += d * 2;
        continue;
      }
      const b = DIGITS[Number(q)] ?? "0".repeat(35);
      for (let i = 0; i < 35; i++) {
        g.fillStyle = q !== " " && b[i] === "1" ? "#f00" : "#0f0";
        g.fillRect(x + (i % 5) * d, 48 + Math.floor(i / 5) * d * 1.45, d * 0.76, d * 1.12);
      }
      x += d * 6.4;
    }
  };
  write(track, 70);
  write(time, 430);
  g.fillStyle = "#f00";
  if (playing) {
    g.beginPath();
    g.moveTo(296, 72);
    g.lineTo(344, 103);
    g.lineTo(296, 134);
    g.fill();
  } else {
    g.fillRect(300, 74, 14, 58);
    g.fillRect(326, 74, 14, 58);
  }
  font(g, 600, 23);
  g.fillText("FAIXA", 70, 203);
  g.fillText("TEMPO", 430, 203);
  // o brilho: só os acesos, passados para o azul e borrados
  const h = scratch.getContext("2d", { willReadFrequently: true })!;
  h.globalCompositeOperation = "source-over";
  h.clearRect(0, 0, SCREEN_W, SCREEN_H);
  h.drawImage(c, 0, 0);
  h.globalCompositeOperation = "multiply";
  h.fillStyle = "#f00";
  h.fillRect(0, 0, SCREEN_W, SCREEN_H);
  const p = h.getImageData(0, 0, SCREEN_W, SCREEN_H);
  const q = p.data;
  for (let i = 0; i < q.length; i += 4) {
    q[i + 2] = q[i];
    q[i] = 0;
  }
  h.putImageData(p, 0, 0);
  g.filter = "blur(9px)";
  g.drawImage(scratch, 0, 0);
  g.filter = "none";
}
