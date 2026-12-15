// As letras e marcas do CD, desenhadas num OffscreenCanvas (uma máscara em cada canal, como nos mockups):
// `labelCanvas` muda com a música; `wearCanvas` (riscos de uso e letras do molde) é o mesmo sempre. A
// imagem cobre 122 mm de disco (o CD tem 120): 1024 pixels dão mais de um pixel de textura por pixel de
// tela no maior CD do app (376 px de diâmetro a 1,5x).

/** O que se lê no CD. */
export interface SongLabel {
  title: string;
  artist: string;
}

export const LABEL_SIZE = 1024;
const SPAN_MM = 122;

type Ctx = OffscreenCanvasRenderingContext2D;

/** Texto em volta do furo, letra a letra; `below` lê por baixo (de fora para dentro). */
function ring(g: Ctx, k: number, text: string, radius: number, angle: number, font: string, below: boolean, gap = 0.3) {
  g.font = font;
  const chars = [...text];
  const widths = chars.map((x) => g.measureText(x).width + gap * k);
  const total = widths.reduce((a, b) => a + b, 0);
  let l = 0;
  for (const [i, x] of chars.entries()) {
    const a = (l + widths[i] / 2 - total / 2) / (radius * k);
    g.save();
    g.rotate(angle + (below ? -a : a));
    g.translate(0, (below ? 1 : -1) * radius * k);
    g.fillText(x, 0, 0);
    g.restore();
    l += widths[i];
  }
}

/** Número de prensa da música (o mesmo título dá sempre o mesmo). */
export function pressCode(title: string): number {
  return [...title].reduce((a, x) => (a * 31 + (x.codePointAt(0) ?? 0)) % 9000, 7) + 1000;
}

/**
 * Letras do disco, uma em cada canal: vermelho = título vazado na tinta, verde = o anel do centro, azul =
 * número gravado no espelho (espelhado aqui para ler certo do outro lado).
 */
export function labelCanvas(song: SongLabel, n = LABEL_SIZE): OffscreenCanvas {
  const c = new OffscreenCanvas(n, n);
  const g = c.getContext("2d")!;
  const k = n / SPAN_MM;
  const mm = (x: number) => x * k;
  g.fillStyle = "#000";
  g.fillRect(0, 0, n, n);
  g.translate(n / 2, n / 2);
  g.globalCompositeOperation = "lighter";
  g.textAlign = "center";
  const font = (weight: number, size: number, family = "Archivo Narrow") => `${weight} ${size * k}px "${family}", sans-serif`;
  const GEIST = "Geist Variable";
  const title = song.title.trim() || "Sem título";
  const artist = song.artist.trim() || "Artista desconhecido";

  // título grande em cima do furo, em até 2 linhas que cabem na curva do disco
  g.fillStyle = "#f00";
  const fits = (txt: string, y: number, q: number) => {
    g.font = font(700, q, GEIST);
    return g.measureText(txt).width <= mm(2 * Math.sqrt(Math.max(0, 54 ** 2 - (y + q * 0.75) ** 2)));
  };
  const words = title.split(" ");
  const options: string[][] = [[title]];
  for (let i = 1; i < words.length; i++) options.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);
  const longest = (o: string[]) => Math.max(...o.map((z) => z.length));
  let lines = [title];
  let q = 15;
  for (; q > 4; q -= 0.5) {
    const ok = options.filter((o) => 27.5 + o.length * q * 1.02 < 55 && o.every((x, i) => fits(x, 27.5 + (o.length - 1 - i) * q * 1.02, q))).sort((x, y) => longest(x) - longest(y))[0];
    if (ok) {
      lines = ok;
      break;
    }
  }
  g.font = font(700, q, GEIST);
  lines.forEach((x, i) => g.fillText(x, 0, mm(-27.5 - (lines.length - 1 - i) * q * 1.02)));
  g.font = font(600, 4.6, GEIST);
  let by = artist;
  while (g.measureText(by).width > mm(80) && by.length > 6) by = `${by.slice(0, -2)}…`;
  g.fillText(by, 0, mm(33));
  g.font = font(700, 2.5);
  g.fillText("ESTÉREO  ·  44,1 kHz  ·  16 BITS", 0, mm(38.6));
  g.fillRect(mm(-9), mm(41.6), mm(18), mm(0.35));
  ring(g, k, "TRACKPORT  ·  CÓDIGO ABERTO  ·  SUA MÚSICA", 55.2, 0, font(700, 1.9), true);

  // anel do centro: título e artistas em volta, encolhendo até caber
  g.fillStyle = "#0f0";
  const turns = (txt: string, s: number) => {
    g.font = font(700, s);
    return (g.measureText(txt).width / k + [...txt].length * 0.22) / 19.9;
  };
  let names = artist.split(", ");
  const make = () => `${title}  ·  ${names.join(", ")}`.toUpperCase();
  let qa = 1.75;
  while (turns(make(), qa) > 4.1 && qa > 1.5) qa -= 0.05;
  while (turns(make(), qa) > 4.1 && names.length > 1) names = names.slice(0, -1);
  let around = make();
  if (turns(around, qa) > 4.1) {
    const w = around.split(" ");
    while (w.length > 1 && turns(`${w.join(" ")}…`, qa) > 4.1) w.pop();
    around = `${w.join(" ")}…`;
  }
  ring(g, k, around, 19.9, 0, font(700, qa), false, 0.22);
  ring(g, k, "TRACKPORT  ·  ESTÉREO", 21.2, 0, font(700, 1.6), true, 0.22);

  // lado de dados: número da prensa e código de barras, espelhados para ler certo pelo outro lado
  g.save();
  g.scale(-1, 1);
  g.fillStyle = "#00f";
  const code = pressCode(title);
  ring(g, k, `TRACKPORT  TP-${code}  01  A1`, 20.0, 2.35, font(700, 2.1), false, 0.42);
  ring(g, k, "TP L704", 20.0, -2.5, font(600, 1.6), false, 0.3);
  g.lineWidth = mm(2.5);
  g.strokeStyle = "#00f";
  for (let i = 0, a = -0.62; a < 0.62; i++) {
    const e = [0.0075, 0.0125, 0.02][(i * 7919 + code) % 3];
    g.beginPath();
    g.arc(0, 0, mm(20.75), -Math.PI / 2 + a, -Math.PI / 2 + a + e);
    g.stroke();
    a += e + [0.009, 0.016, 0.024][(i * 104729 + code) % 3];
  }
  g.restore();
  return c;
}

/**
 * Marcas que não mudam com a música: letras do molde no plástico do centro e risquinhos de uso (vermelho =
 * onde há, verde e azul = direção, em ângulo dobrado, porque risco não tem frente nem costas).
 */
export function wearCanvas(n = LABEL_SIZE): OffscreenCanvas {
  const c = new OffscreenCanvas(n, n);
  const g = c.getContext("2d")!;
  const k = n / SPAN_MM;
  let seed = 9137;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  g.fillStyle = "#008080";
  g.fillRect(0, 0, n, n);
  g.translate(n / 2, n / 2);
  g.lineCap = "round";
  for (let i = 0; i < 30; i++) {
    // quase todos curtos
    const radius = 26 + 31 * Math.sqrt(rnd());
    const a = rnd() * 6.2832;
    const x = radius * Math.cos(a);
    const y = radius * Math.sin(a);
    const d = rnd() < 0.45 ? a + 1.57 + (rnd() - 0.5) * 0.5 : rnd() * 3.1416;
    const l = 2 + 13 * rnd() ** 2.2;
    const strength = 0.2 + 0.5 * rnd();
    const ang = -2 * d;
    g.strokeStyle = `rgba(255,${Math.round(127.5 + 127.5 * Math.cos(ang))},${Math.round(127.5 + 127.5 * Math.sin(ang))},${strength.toFixed(2)})`;
    g.lineWidth = (0.07 + 0.07 * rnd()) * k;
    g.beginPath();
    const bend = (rnd() - 0.5) * 0.08 * l;
    const cx = Math.cos(d);
    const cy = Math.sin(d);
    g.moveTo((x - (cx * l) / 2) * k, (y - (cy * l) / 2) * k);
    g.quadraticCurveTo((x - cy * bend) * k, (y + cx * bend) * k, (x + (cx * l) / 2) * k, (y + (cy * l) / 2) * k);
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, 18.4 * k, 0, 7);
  g.fillStyle = "#008080";
  g.fill();
  g.scale(-1, 1);
  g.fillStyle = "#ff8080";
  g.textAlign = "center";
  const mold = (txt: string, radius: number, angle: number, q: number) => {
    g.font = `700 ${q * k}px "Archivo Narrow", sans-serif`;
    const chars = [...txt];
    const widths = chars.map((x) => g.measureText(x).width + 0.34 * k);
    const total = widths.reduce((a, b) => a + b, 0);
    let l = 0;
    for (const [i, x] of chars.entries()) {
      g.save();
      g.rotate(angle + (l + widths[i] / 2 - total / 2) / (radius * k));
      g.fillText(x, 0, -radius * k);
      g.restore();
      l += widths[i];
    }
  };
  mold("TRACKPORT  DISCO DIGITAL", 13.9, 0.4, 2.0);
  mold("MOLDE 01", 13.9, 3.3, 2.0);
  for (const a of [2.15, 4.6]) {
    g.beginPath();
    g.arc(14.6 * k * Math.sin(a), -14.6 * k * Math.cos(a), 0.75 * k, 0, 7);
    g.fill();
  }
  return c;
}
