// Vinil chapado: toca-discos visto de cima, com as medidas do mockup (braço de 230 mm, pivô a 215 mm do centro).
// Disco em (180, 178). O prato gira a 33⅓ rpm; o braço anda com o progresso e sobe na pausa.
import { circle, div, fitText, geist, layer, luminance, mix, mono, narrow, place, rgba, ring, roundBox, shadow, BLACK, TAU, WHITE } from "./paint";
import { Glide, Pace, Spin, songSeconds, stepsFor } from "./spin";
import type { FlatInput, FlatKind, FlatPlayer } from "./types";

const VC = [180, 178];
const EFFECTIVE = 230;
const DIST = 215;
const ANG = (28 * Math.PI) / 180;
const fromScene = ([x, y]: number[]) => [VC[0] + x, VC[1] - y];
const PIVOT = fromScene([DIST * Math.cos(ANG), DIST * Math.sin(ANG)]);
const LAMP = fromScene([156.4, -92.4]);

/** Onde a agulha cai (em mm da caixa do toca-discos) para o progresso da música. */
function needle(p: number) {
  const r = 145 - 83 * Math.min(1, Math.max(0, p));
  const a = ANG - Math.acos((DIST ** 2 + r ** 2 - EFFECTIVE ** 2) / (2 * DIST * r));
  return fromScene([r * Math.cos(a), r * Math.sin(a)]);
}

/** Ângulo do braço, em graus, para a agulha cair onde a música está (0 a 1). */
export function armAngle(progress: number): number {
  const [x, y] = needle(Number.isFinite(progress) ? progress : 0);
  return (Math.atan2(y - PIVOT[1], x - PIVOT[0]) * 180) / Math.PI;
}

/** O braço em S no próprio eixo: pivô em (0, 0) e agulha em (230, 0). */
function armShape(g: CanvasRenderingContext2D, color: string, back: string, silhouette?: boolean) {
  g.lineCap = "round";
  g.lineJoin = "round";
  const tube = () => {
    g.beginPath();
    g.moveTo(-30, 0);
    g.lineTo(40, 0);
    g.bezierCurveTo(95, 0, 120, 13, 160, 13);
    g.bezierCurveTo(192, 13, 200, 4, 212, 2);
  };
  const head = () => {
    g.save();
    g.translate(221, 1);
    g.rotate(-0.3);
    roundBox(g, -11, -8, 26, 16, 3);
    g.restore();
  };
  if (silhouette) {
    tube();
    g.lineWidth = 9;
    g.strokeStyle = "#000";
    g.stroke();
    roundBox(g, -64, -12.5, 32, 25, 6);
    g.fill();
    circle(g, 0, 0, 14);
    g.fill();
    head();
    g.fill();
    return;
  }
  tube();
  g.lineWidth = 7.6;
  g.strokeStyle = back;
  g.stroke();
  g.lineWidth = 5.6;
  g.strokeStyle = color;
  g.stroke();
  g.lineWidth = 1.2;
  g.strokeStyle = "rgba(255,255,255,.55)";
  g.save();
  g.translate(0, -1.4);
  tube();
  g.stroke();
  g.restore();
  g.fillStyle = "#2a2a2e";
  roundBox(g, -64, -12.5, 32, 25, 6);
  g.fill();
  g.strokeStyle = "rgba(255,255,255,.16)";
  g.lineWidth = 0.6;
  for (const x of [-58, -52, -46, -40]) {
    g.beginPath();
    g.moveTo(x, -12);
    g.lineTo(x, 12);
    g.stroke();
  }
  g.fillStyle = "#1b1b1e";
  head();
  g.fill();
  g.save();
  g.translate(221, 1);
  g.rotate(-0.3);
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(4, -8);
  g.lineTo(10, -15);
  g.stroke();
  g.fillStyle = "#e0b04a";
  roundBox(g, 6, -2.5, 6, 5, 1);
  g.fill();
  g.restore();
  g.fillStyle = "#c9c7c2";
  circle(g, 0, 0, 13);
  g.fill();
  g.fillStyle = "#8f8d88";
  circle(g, 0, 0, 8.5);
  g.fill();
  g.fillStyle = "#e9e7e2";
  circle(g, 0, 0, 3.4);
  g.fill();
}

/** levantar ou baixar o braço */
const ARM_DROP_MS = 450;
/** o braço tocando: mudanças por segundo (menos de 1 px cada) */
const ARM_STEPS_PER_SECOND = 2;

export const VINYL: FlatKind = {
  size: [425, 356],
  anchor: [180, 178],
  unitMm: 150.8,
  fill: 0.96,
  create(input: FlatInput): FlatPlayer {
    const { k, dpr, cover, colors, song, reduced } = input;
    const tv = colors.vinyl;
    const center = colors.center;
    const obj = div("flat-obj flat-vinyl");
    obj.style.width = `${425 * k}px`;
    obj.style.height = `${356 * k}px`;
    if (reduced) obj.classList.add("flat-reduced");
    const top = mix(tv.base, WHITE, 0.07);
    const side = mix(tv.base, BLACK, 0.4);
    const writing = luminance(top) > 0.5 ? [0.12, 0.12, 0.14] : WHITE;
    obj.append(shadow(425, 356, k, dpr, (g) => roundBox(g, 0, 0, 425, 356, 16), { blur: 7, dy: 7, alpha: 0.5 }));
    obj.append(
      layer(425, 356, k, dpr, (g) => {
        g.fillStyle = rgba(side);
        roundBox(g, 0, 0, 425, 356, 16);
        g.fill();
        g.fillStyle = rgba(top);
        roundBox(g, 0, 0, 425, 350, 16);
        g.fill();
        g.strokeStyle = "rgba(255,255,255,.12)";
        g.lineWidth = 0.9;
        roundBox(g, 1, 1, 423, 348, 15);
        g.stroke();
        g.fillStyle = "rgba(0,0,0,.35)";
        circle(g, VC[0], VC[1], 169.5);
        g.fill();
        // base do pivô e o apoio do braço
        g.fillStyle = rgba(mix(top, BLACK, 0.3));
        circle(g, PIVOT[0], PIVOT[1], 30);
        g.fill();
        g.fillStyle = "#9d9b96";
        circle(g, PIVOT[0], PIVOT[1], 24);
        g.fill();
        g.strokeStyle = "rgba(0,0,0,.3)";
        g.lineWidth = 0.8;
        circle(g, PIVOT[0], PIVOT[1], 19);
        g.stroke();
        g.fillStyle = rgba(mix(top, BLACK, 0.3));
        roundBox(g, 392, 152, 14, 34, 4);
        g.fill();
        g.fillStyle = "#b9b7b2";
        roundBox(g, 395, 156, 8, 12, 2);
        g.fill();
        // lâmpada que congela os pontinhos do prato
        g.fillStyle = "#1a1a1d";
        circle(g, LAMP[0], LAMP[1], 10);
        g.fill();
        const lr = g.createRadialGradient(LAMP[0], LAMP[1], 0, LAMP[0], LAMP[1], 9);
        lr.addColorStop(0, "#ffd2c4");
        lr.addColorStop(0.35, "#ff4a32");
        lr.addColorStop(1, "#7a1208");
        g.fillStyle = lr;
        circle(g, LAMP[0], LAMP[1], 6.4);
        g.fill();
        // tecla de ligar e o controle de velocidade
        g.fillStyle = rgba(mix(top, BLACK, 0.35));
        roundBox(g, 18, 306, 64, 30, 5);
        g.fill();
        g.fillStyle = "#c8c6c1";
        roundBox(g, 21, 309, 58, 24, 4);
        g.fill();
        g.fillStyle = "#3a3a3e";
        g.font = narrow(700, 6.2);
        g.textAlign = "center";
        g.fillText("START · STOP", 50, 323.2);
        g.fillStyle = "rgba(0,0,0,.45)";
        roundBox(g, 397, 232, 8, 96, 4);
        g.fill();
        g.fillStyle = "#cfcdc8";
        roundBox(g, 390, 268, 22, 13, 3);
        g.fill();
        g.fillStyle = "#555";
        g.fillRect(392, 274, 18, 1.2);
        g.textAlign = "left";
        g.fillStyle = rgba(writing, 0.78);
        g.font = narrow(700, 11);
        g.fillText("TRACKPORT", 20, 34);
        g.font = mono(700, 4.6);
        g.fillStyle = rgba(writing, 0.5);
        g.fillText("DIRECT DRIVE  ·  QUARTZ", 20, 43.5);
      }),
    );
    // prato, disco e rótulo giram juntos (33⅓ rotações por minuto)
    const platter = place(
      layer(336, 336, k, dpr, (g) => {
        g.translate(168, 168);
        g.fillStyle = "#2c2c31";
        circle(g, 0, 0, 166.5);
        g.fill();
        g.fillStyle = "#c9c9cc";
        for (let i = 0; i < 180; i++) {
          g.save();
          g.rotate((i / 180) * TAU);
          g.fillRect(-0.7, -165.4, 1.4, 2.4);
          g.fillRect(-0.55, -161.6, 1.1, 2);
          g.restore();
        }
        g.fillStyle = "#141416";
        circle(g, 0, 0, 154);
        g.fill();
        g.save();
        circle(g, 0, 0, 150.8);
        g.clip();
        g.drawImage(cover, -150.8, -150.8, 301.6, 301.6);
        g.fillStyle = "rgba(8,8,10,.22)";
        g.fill();
        g.restore();
        for (let r = 61; r < 146.4; r += 0.95) {
          g.strokeStyle = r % 1.9 < 0.95 ? "rgba(0,0,0,.1)" : "rgba(255,255,255,.05)";
          g.lineWidth = 0.45;
          circle(g, 0, 0, r);
          g.stroke();
        }
        g.strokeStyle = "rgba(0,0,0,.42)";
        g.lineWidth = 1.3;
        for (const r of [79, 97, 114, 131]) {
          circle(g, 0, 0, r);
          g.stroke();
        }
        ring(g, 146.4, 150.8, "rgba(0,0,0,.28)");
        ring(g, 50, 60.5, "rgba(10,10,12,.62)");
        g.fillStyle = rgba(center.color);
        circle(g, 0, 0, 50);
        g.fill();
        g.strokeStyle = rgba(center.letter, 0.45);
        g.lineWidth = 0.6;
        circle(g, 0, 0, 46.5);
        g.stroke();
        g.fillStyle = rgba(center.letter, 0.92);
        g.textAlign = "center";
        g.font = narrow(700, 5);
        g.fillText("TRACKPORT", 0, -30);
        fitText(g, song.title, (s) => geist(760, s), 8.4, 76);
        g.fillText(song.title, 0, -8);
        fitText(g, song.artist, (s) => geist(520, s), 5.6, 70);
        g.fillText(song.artist, 0, 2.5);
        g.font = mono(700, 3.6);
        g.fillText("LADO A  ·  33⅓", 0, 27);
        g.fillStyle = "#dcdad5";
        circle(g, 0, 0, 3.62);
        g.fill();
        g.fillStyle = "rgba(255,255,255,.8)";
        circle(g, -1, -1, 1.1);
        g.fill();
      }, "flat-spin"),
      VC[0] - 168,
      VC[1] - 168,
      k,
    );
    obj.append(platter);
    const spin = new Spin(platter, 33.333 / 60, reduced);
    // brilho parado por cima do disco e a luz vermelha nos pontinhos perto da lâmpada
    obj.append(
      layer(425, 356, k, dpr, (g) => {
        g.save();
        g.translate(VC[0], VC[1]);
        g.beginPath();
        g.arc(0, 0, 150, 0, TAU);
        g.arc(0, 0, 61, 0, TAU, true);
        g.clip();
        const c = g.createConicGradient(-2.5, 0, 0);
        for (const [p, a] of [[0, 0], [0.06, 0.16], [0.13, 0], [0.5, 0], [0.56, 0.13], [0.63, 0], [1, 0]]) c.addColorStop(p, `rgba(255,255,255,${a})`);
        g.fillStyle = c;
        g.fillRect(-160, -160, 320, 320);
        g.restore();
        g.save();
        g.translate(VC[0], VC[1]);
        g.beginPath();
        g.arc(0, 0, 167, 0, TAU);
        g.arc(0, 0, 159, 0, TAU, true);
        g.clip();
        g.translate(-VC[0], -VC[1]);
        const r = g.createRadialGradient(LAMP[0], LAMP[1], 0, LAMP[0], LAMP[1], 80);
        r.addColorStop(0, "rgba(255,70,40,.75)");
        r.addColorStop(1, "rgba(255,70,40,0)");
        g.fillStyle = r;
        g.fillRect(0, 0, 425, 356);
        g.restore();
      }),
    );
    // o braço e a sombra dele giram em volta do pivô; ao pausar, ele sobe e a sombra se afasta
    const bw = 320;
    const bh = 84;
    const bx = 70;
    const by = 42;
    const armShadow = layer(
      bw,
      bh,
      k,
      dpr,
      (g) => {
        g.filter = `blur(${(2.2 * k * dpr).toFixed(1)}px)`;
        g.translate(bx, by);
        g.fillStyle = "rgba(0,0,0,.42)";
        armShape(g, "", "", true);
      },
      "flat-arm-shadow",
    );
    const arm = layer(
      bw,
      bh,
      k,
      dpr,
      (g) => {
        g.translate(bx, by);
        armShape(g, "#dedcd7", "rgba(0,0,0,.4)");
      },
      "flat-arm",
    );
    for (const c of [armShadow, arm]) {
      place(c, PIVOT[0] - bx, PIVOT[1] - by, k);
      c.style.transformOrigin = `${bx * k}px ${by * k}px`;
    }
    obj.append(armShadow, arm);

    let still = false;
    let wasPlaying: boolean | undefined;
    const pace = new Pace();
    const armGlide = new Glide(arm);
    const shadowGlide = new Glide(armShadow);
    const armAt = (a: number, lifted: boolean) => `rotate(${a}deg) scale(${lifted ? 1.012 : 1})`;
    const shadowAt = (a: number, lifted: boolean) =>
      `translate(${(lifted ? 9 : 3.2) * k}px, ${(lifted ? 12 : 4.4) * k}px) rotate(${a}deg)`;
    /**
     * Põe o braço no ponto da música e, tocando, deixa ele andar sozinho até o fim (o compositor anda, a página
     * não). Levantar e baixar levam ARM_DROP_MS; um pulo vai direto.
     */
    const moveArm = (progress: number, seconds: number, playing: boolean, jump: boolean) => {
      const p = Math.min(1, Math.max(0, progress));
      const a = armAngle(p);
      const turned = wasPlaying !== undefined && playing !== wasPlaying;
      wasPlaying = playing;
      const lead = reduced || (jump && !turned) ? 0 : ARM_DROP_MS;
      const total = songSeconds(p, seconds, song.duration);
      const left = (1 - p) * total * 1000;
      pace.set(p, 0);
      if (playing && !still && !reduced && left > 0) {
        pace.set(p, total);
        const all = lead + left;
        // baixar é liso; o resto da música anda em degraus, 2 por segundo (o braço anda menos de 1 px por segundo)
        const easing = stepsFor(left, ARM_STEPS_PER_SECOND);
        armGlide.go([{ offset: lead / all, transform: armAt(a, false), easing }, { transform: armAt(armAngle(1), false) }], all);
        shadowGlide.go([{ offset: lead / all, transform: shadowAt(a, false), easing }, { transform: shadowAt(armAngle(1), false) }], all);
      } else {
        armGlide.go([{ transform: armAt(a, !playing) }], lead);
        shadowGlide.go([{ transform: shadowAt(a, !playing) }], lead);
      }
    };
    moveArm(0, 0, false, true);

    return {
      el: obj,
      time(progress, seconds, playing, now = false) {
        // o braço já anda sozinho: só muda de rumo quando a vista pede (música, play/pause, pulo) ou o play muda.
        // No Econômico ele não anda: fica onde a última dessas o pôs.
        if (!now && (still || playing === wasPlaying)) {
          // tocando, confere o rumo: desviou (player travou, duração diferente), corrige sem transição
          if (!still && playing && pace.off(progress)) moveArm(progress, seconds, playing, true);
          return;
        }
        moveArm(progress, seconds, playing, now);
      },
      play(on, isStill) {
        still = isStill;
        const run = on && !isStill;
        spin.to(run ? 1 : 0, run ? 1400 : 1800);
      },
      dispose() {
        spin.dispose();
        armGlide.dispose();
        shadowGlide.dispose();
        obj.remove();
      },
    };
  },
};
