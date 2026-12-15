// Fita cassete chapada: 100,4 x 63,8 mm, de frente. Os dois rolos de fita mudam de tamanho com a música e os
// cubos giram mais rápido quando o rolo está fino, como na fita de verdade (4,76 cm/s).
import type { TapeTheme } from "../palette";
import { BLACK, circle, div, fitText, geist, layer, luminance, mix, mono, narrow, place, rgba, roundBox, shadow, TAU, WHITE } from "./paint";
import { Glide, Pace, Spin, songSeconds, stepsFor } from "./spin";
import type { FlatInput, FlatKind, FlatPlayer, FlatSong } from "./types";

const HUBS = [[28.7, 32.2], [71.7, 32.2]];
/** Raio do rolo cheio e do cubo vazio, em mm. */
const RF = 21;
/** trechos em linha reta do raio dos rolos até o fim da música */
const REEL_STEPS = 12;
/** os rolos tocando: mudanças de tamanho por segundo (menos de 1 px cada) */
const REEL_STEPS_PER_SECOND = 2;
const RC = 7.2;
const WINDOW = [20.2, 23.4, 60, 17.6, 8.8] as const;

/** Raios dos dois rolos de fita (mm) no progresso 0..1: a área de fita somada não muda. */
export function reels(progress: number): { left: number; right: number } {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  return { left: Math.sqrt(RC ** 2 + (1 - p) * (RF ** 2 - RC ** 2)), right: Math.sqrt(RC ** 2 + p * (RF ** 2 - RC ** 2)) };
}

/** Voltas por segundo do cubo com a fita nesse raio: a fita anda sempre a 47,6 mm/s. */
export const reelTurns = (radiusMm: number) => 47.6 / (TAU * radiusMm);

type Side = "A" | "B";

function label(g: CanvasRenderingContext2D, t: TapeTheme, song: FlatSong, side: Side) {
  const b = side === "B";
  const paper = b ? t.ink : t.paper;
  const ink = b ? t.paper : t.ink;
  const ink2 = b ? mix(t.paper, t.ink, 0.25) : t.ink2;
  g.save();
  roundBox(g, 5.4, 4.2, 89.6, 42.6, 2.2);
  g.clip();
  g.fillStyle = rgba(paper);
  g.fillRect(5, 4, 91, 44);
  if (t.model === "homemade") {
    g.strokeStyle = "rgba(70,110,200,.28)";
    g.lineWidth = 0.3;
    for (const y of [11.5, 17, 22]) {
      g.beginPath();
      g.moveTo(8, y);
      g.lineTo(92, y);
      g.stroke();
    }
    for (const [i, f] of [t.f1, t.f2, t.f3].entries()) {
      g.fillStyle = rgba(f, 0.7);
      g.fillRect(5.4, 42.2 + i * 1.6, 89.6, 1.6);
    }
    g.fillStyle = rgba(ink);
    g.save();
    g.translate(11, 10.6);
    g.rotate(-0.025);
    fitText(g, song.title, (s) => `700 ${s}px "Caveat"`, 7.4, 66);
    g.fillText(song.title, 0, 0);
    g.restore();
    g.save();
    g.translate(12.5, 16.2);
    g.rotate(-0.015);
    fitText(g, song.artist, (s) => `500 ${s}px "Caveat"`, 5.2, 60);
    g.fillText(song.artist, 0, 0);
    g.restore();
    g.strokeStyle = rgba(ink);
    g.lineWidth = 0.45;
    circle(g, 86, 11.6, 4.6);
    g.stroke();
    g.font = '700 7px "Caveat"';
    g.textAlign = "center";
    g.fillText(side, 86, 14);
  } else if (t.model === "smoke") {
    g.fillStyle = rgba(ink2);
    roundBox(g, 8.6, 7.2, 10.4, 7, 1);
    g.fill();
    g.fillStyle = rgba(paper);
    g.font = geist(900, 5.6);
    g.fillText("TP", 9.6, 12.8);
    g.fillStyle = rgba(ink);
    const title = song.title.toUpperCase();
    fitText(g, title, (s) => narrow(700, s), 6.2, 54);
    g.fillText(title, 21.4, 12.6);
    g.font = mono(700, 2.2);
    g.fillStyle = rgba(ink2);
    g.fillText(song.artist.toUpperCase(), 21.6, 17.6);
    g.fillStyle = rgba(ink);
    g.font = geist(900, 9.4);
    g.textAlign = "center";
    g.fillText(side, 86.4, 15.4);
    g.font = mono(700, 1.6);
    g.fillText("HI-TECH", 86.4, 19.2);
    g.fillStyle = rgba(ink2);
    g.fillRect(5.4, 43.4, 89.6, 0.8);
    g.fillRect(5.4, 45.2, 89.6, 0.8);
  } else if (t.model === "neon") {
    g.fillStyle = rgba(ink);
    g.font = geist(900, 13);
    g.textAlign = "center";
    g.fillText(side, 85.6, 18.6);
    g.textAlign = "left";
    fitText(g, song.title, (s) => geist(820, s), 6, 62);
    g.fillText(song.title, 9.2, 12);
    g.font = narrow(700, 2.8);
    g.fillText(song.artist.toUpperCase(), 9.4, 17.4);
    g.fillStyle = rgba(ink2);
    roundBox(g, 9.2, 41.6, 16, 3.6, 0.8);
    g.fill();
    g.fillStyle = rgba(paper);
    g.font = narrow(700, 2.4);
    g.fillText("ESTÉREO", 10.6, 44.3);
  } else {
    for (const [i, f] of [t.f1, t.f2, t.f3].entries()) {
      g.fillStyle = rgba(f);
      g.fillRect(5.4, 42.6 + i * 1.3, 89.6, 1.3);
    }
    g.fillStyle = rgba(ink);
    fitText(g, song.title, (s) => `400 ${s}px "Yellowtail"`, 8.6, 62);
    g.fillText(song.title, 10, 13.2);
    g.fillStyle = rgba(ink2);
    g.font = narrow(700, 2.6);
    g.fillText(song.artist.toUpperCase(), 10.6, 18.8);
    g.fillStyle = rgba(ink);
    circle(g, 85.6, 11.8, 4.6);
    g.fill();
    g.fillStyle = rgba(paper);
    g.font = geist(850, 6);
    g.textAlign = "center";
    g.fillText(side, 85.6, 14);
  }
  g.textAlign = "left";
  g.restore();
}

/** Corpo, pé, parafusos e etiqueta do lado que está para cima, com a janela vazada. */
function paintBody(g: CanvasRenderingContext2D, t: TapeTheme, song: FlatSong, side: Side) {
  const body = t.body;
  g.fillStyle = rgba(mix(body, BLACK, 0.2));
  roundBox(g, 0, 0, 100.4, 63.8, 3.4);
  g.fill();
  g.fillStyle = rgba(body);
  roundBox(g, 0.5, 0.4, 99.4, 62.6, 3);
  g.fill();
  g.strokeStyle = "rgba(255,255,255,.22)";
  g.lineWidth = 0.35;
  roundBox(g, 1, 0.9, 98.4, 61.6, 2.6);
  g.stroke();
  // o pé: trapézio com as aberturas da cabeça e a fita passando por baixo
  g.fillStyle = rgba(mix(body, BLACK, 0.12));
  g.beginPath();
  g.moveTo(15.5, 63.4);
  g.lineTo(20.8, 51.6);
  g.lineTo(79.6, 51.6);
  g.lineTo(84.9, 63.4);
  g.closePath();
  g.fill();
  g.fillStyle = rgba(t.window);
  for (const [x, w] of [[24.6, 5.2], [37.4, 6.4], [56.6, 6.4], [70.6, 5.2]]) {
    roundBox(g, x, 56.4, w, 5.6, 1);
    g.fill();
  }
  g.fillStyle = rgba(t.tape);
  g.fillRect(23.6, 61.2, 53.2, 0.9);
  for (const [x, y] of [[3.8, 3.8], [96.6, 3.8], [3.8, 60], [96.6, 60], [50.2, 55.2]]) {
    g.fillStyle = rgba(t.metal);
    circle(g, x, y, 1.5);
    g.fill();
    g.strokeStyle = "rgba(0,0,0,.4)";
    g.lineWidth = 0.3;
    g.beginPath();
    g.moveTo(x - 0.9, y);
    g.lineTo(x + 0.9, y);
    g.stroke();
  }
  label(g, t, song, side);
  g.globalCompositeOperation = "destination-out";
  roundBox(g, ...WINDOW);
  g.fill();
  g.globalCompositeOperation = "source-over";
  g.strokeStyle = rgba(t.print, 0.7);
  g.lineWidth = 0.4;
  roundBox(g, WINDOW[0] - 0.3, WINDOW[1] - 0.3, WINDOW[2] + 0.6, WINDOW[3] + 0.6, WINDOW[4] + 0.3);
  g.stroke();
  // corpo claro: a serigrafia branca sumiria, então vai escura
  g.fillStyle = luminance(body) > 0.72 ? "rgba(20,22,30,.45)" : rgba(t.print, 0.75);
  g.font = mono(700, 1.9);
  g.fillText("C-90", 8.6, 53.8);
  g.textAlign = "right";
  g.fillText("TYPE I · NORMAL", 91.8, 53.8);
  g.textAlign = "left";
}

export const TAPE: FlatKind = {
  size: [100.4, 63.8],
  anchor: [50.2, 31.9],
  unitMm: 50.2,
  create(input: FlatInput): FlatPlayer {
    const { k, dpr, colors, song, reduced } = input;
    const t = colors.tape;
    let side: Side = "A";
    let flipping = false;
    let still = false;
    const obj = div("flat-obj flat-tape");
    obj.style.width = `${100.4 * k}px`;
    obj.style.height = `${63.8 * k}px`;
    if (reduced) obj.classList.add("flat-reduced");
    obj.append(shadow(100.4, 63.8, k, dpr, (g) => roundBox(g, 0, 0, 100.4, 63.8, 3.4), { blur: 2.6, dy: 2.8, alpha: 0.42, margin: 9 }));
    obj.append(
      place(
        layer(62, 20, k, dpr, (g) => {
          g.fillStyle = rgba(t.window);
          roundBox(g, 0, 0, 62, 20, 9.6);
          g.fill();
        }),
        WINDOW[0] - 1,
        WINDOW[1] - 1.2,
        k,
      ),
    );
    const reelEls = HUBS.map(([x, y]) => {
      const c = place(
        layer(2 * RF, 2 * RF, k, dpr, (g) => {
          g.translate(RF, RF);
          g.fillStyle = rgba(t.tape);
          circle(g, 0, 0, RF);
          g.fill();
          g.strokeStyle = rgba(t.tape2, 0.55);
          g.lineWidth = 0.22;
          for (let r = RC + 1; r < RF; r += 1.35) {
            circle(g, 0, 0, r);
            g.stroke();
          }
          g.strokeStyle = rgba(WHITE, 0.14);
          g.lineWidth = 0.5;
          circle(g, 0, 0, RF - 0.4);
          g.stroke();
        }, "flat-reel"),
        x - RF,
        y - RF,
        k,
      );
      obj.append(c);
      return c;
    });
    const hubs = HUBS.map(([x, y]) => {
      const c = place(
        layer(15, 15, k, dpr, (g) => {
          g.translate(7.5, 7.5);
          g.fillStyle = rgba(t.reel);
          circle(g, 0, 0, 7.2);
          g.fill();
          g.fillStyle = rgba(t.window);
          circle(g, 0, 0, 4.4);
          g.fill();
          g.fillStyle = rgba(t.reel);
          for (let i = 0; i < 6; i++) {
            g.save();
            g.rotate((i / 6) * TAU);
            g.fillRect(-0.6, -4.5, 1.2, 1.7);
            g.restore();
          }
          g.strokeStyle = rgba(WHITE, 0.35);
          g.lineWidth = 0.35;
          circle(g, 0, 0, 6.6);
          g.stroke();
        }, "flat-spin"),
        x - 7.5,
        y - 7.5,
        k,
      );
      obj.append(c);
      return c;
    });
    const spins = hubs.map((c) => new Spin(c, 1, reduced));
    const body = layer(100.4, 63.8, k, dpr, (g) => paintBody(g, t, song, side), "flat-body");
    obj.append(body);
    obj.append(
      layer(100.4, 63.8, k, dpr, (g) => {
        g.save();
        roundBox(g, ...WINDOW);
        g.clip();
        g.fillStyle = "rgba(255,255,255,.1)";
        g.beginPath();
        g.moveTo(30, 41);
        g.lineTo(44, 23);
        g.lineTo(52, 23);
        g.lineTo(38, 41);
        g.closePath();
        g.fill();
        g.strokeStyle = rgba(t.print, 0.4);
        g.lineWidth = 0.25;
        for (let x = 38; x <= 62; x += 3) {
          g.beginPath();
          g.moveTo(x, 23.6);
          g.lineTo(x, (x - 38) % 6 ? 25 : 26);
          g.stroke();
        }
        g.restore();
      }),
    );

    const glides = reelEls.map((c) => new Glide(c));
    const scaleOf = (r: number) => `scale(${(r / RF).toFixed(4)})`;
    const radiiAt = (p: number) => {
      const r = reels(p);
      return [r.left, r.right];
    };
    // a velocidade de cada carretel muda devagar com o raio: só fala com a animação quando mudou mais de 1,5%
    const rates = [0, 0];
    const setRates = (p: number) => {
      radiiAt(p).forEach((r, i) => {
        const turns = reelTurns(r);
        if (Math.abs(turns - rates[i]) <= rates[i] * 0.015) return;
        rates[i] = turns;
        spins[i].setRate(turns);
      });
    };
    let wasPlaying: boolean | undefined;
    const pace = new Pace();
    /**
     * Põe a fita enrolada no ponto da música e, tocando, deixa os rolos crescerem e minguarem sozinhos até o fim
     * (o compositor anda, a página não). O raio não anda em linha reta com o tempo: vai em REEL_STEPS trechos.
     */
    const setReels = (progress: number, seconds: number, playing: boolean) => {
      const p = Math.min(1, Math.max(0, progress));
      wasPlaying = playing;
      setRates(p);
      const total = songSeconds(p, seconds, song.duration);
      const left = (1 - p) * total * 1000;
      pace.set(p, playing && !still && !reduced ? total : 0);
      glides.forEach((g, i) => {
        if (!playing || still || reduced || left <= 0) {
          g.go([{ transform: scaleOf(radiiAt(p)[i]) }], 0);
          return;
        }
        // cada trecho em degraus, 2 por segundo: o rolo cresce menos de 1 px por segundo
        const easing = stepsFor(left / REEL_STEPS, REEL_STEPS_PER_SECOND);
        const frames: Keyframe[] = [];
        for (let j = 0; j <= REEL_STEPS; j++) {
          frames.push({ offset: j / REEL_STEPS, transform: scaleOf(radiiAt(p + ((1 - p) * j) / REEL_STEPS)[i]), easing });
        }
        g.go(frames, left);
      });
    };
    setReels(0, 0, false);

    const repaintBody = () => {
      const g = body.getContext("2d");
      if (!g) return;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, body.width, body.height);
      g.scale(k * dpr, k * dpr);
      paintBody(g, t, song, side);
    };
    /** Vira a fita: achata, troca a etiqueta do lado e abre de novo. */
    const flip = async () => {
      if (flipping) return;
      flipping = true;
      try {
        if (reduced) {
          side = side === "A" ? "B" : "A";
          repaintBody();
          return;
        }
        const close = obj.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: 170, easing: "cubic-bezier(.5,0,.9,.4)", fill: "forwards" });
        await close.finished;
        side = side === "A" ? "B" : "A";
        repaintBody();
        await obj.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: 230, easing: "cubic-bezier(.1,.6,.3,1)" }).finished;
        // solta a primeira animação, que ficou segurando a fita achatada
        close.cancel();
      } finally {
        flipping = false;
      }
    };

    return {
      el: obj,
      time(progress, seconds, playing, now = false) {
        // os rolos já andam sozinhos: só mudam de rumo quando a vista pede (música, play/pause, pulo) ou o play
        // muda. No Econômico eles não andam: ficam onde a última dessas os pôs.
        const p = Math.min(1, Math.max(0, progress));
        // tocando, confere o rumo: desviou (player travou, duração diferente), dá de novo
        if (now || (!still && (playing !== wasPlaying || (playing && pace.off(p))))) setReels(progress, seconds, playing);
        else if (!still && playing) setRates(p);
      },
      play(on, isStill) {
        still = isStill;
        const run = on && !isStill;
        for (const s of spins) s.to(run ? 1 : 0, run ? 400 : 600);
      },
      tap() {
        // a fita sair da tela no meio da virada cancela a animação: não é erro
        return flip().catch(() => undefined);
      },
      dispose() {
        for (const s of spins) s.dispose();
        for (const g of glides) g.dispose();
        obj.remove();
      },
    };
  },
};
