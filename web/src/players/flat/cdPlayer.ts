// CD player chapado: portátil quadrado visto de cima (148 x 156 mm), disco com centro em (74, 72). A faixa de baixo
// tem o visor e as teclas, que são elementos da página (o tempo muda sem redesenhar nada).
import type { DiscKey } from "../../nowplaying/npLogic";
import { cdLayers } from "./cd";
import { BLACK, circle, div, layer, luminance, mix, mono, narrow, place, rgba, roundBox, shadow, WHITE } from "./paint";
import { Spin } from "./spin";
import type { FlatInput, FlatKind, FlatPlayer } from "./types";

const NS = "http://www.w3.org/2000/svg";

/** As teclas, na ordem: x em mm, nome para o leitor de tela e o desenho do ícone. */
export const CD_KEYS: readonly { key: DiscKey; x: number; label: string; icon: string }[] = [
  { key: "prev", x: 70.5, label: "Anterior", icon: "M6 5h2v14H6zM18 5.5 9.5 12 18 18.5z" },
  { key: "toggle", x: 88, label: "Tocar ou pausar", icon: "M3.5 4.5 11 12l-7.5 7.5zM13.5 5h2.8v14h-2.8zM18.6 5h2.8v14h-2.8z" },
  { key: "next", x: 105.5, label: "Próxima", icon: "M16 5h2v14h-2zM6 5.5 14.5 12 6 18.5z" },
  { key: "stop", x: 123, label: "Parar", icon: "M6.5 6.5h11v11h-11z" },
];

/** O que o visor mostra: faixa com dois dígitos, ▶ ou ❚❚ e o tempo em m:ss. */
export function visorText(track: number, playing: boolean, seconds: number): { track: string; state: string; time: string } {
  const t = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return {
    track: String(track).padStart(2, "0"),
    state: playing ? "▶" : "❚❚",
    time: `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`,
  };
}

export const CD_PLAYER: FlatKind = {
  size: [148, 156],
  anchor: [74, 72],
  unitMm: 60,
  create(input: FlatInput): FlatPlayer {
    const { k, dpr, colors, song, reduced, onKey } = input;
    const base = luminance(colors.ink) < 0.07 ? mix(colors.ink, WHITE, 0.1) : colors.ink;
    const top = mix(base, WHITE, 0.12);
    const side = mix(base, BLACK, 0.38);
    const well = mix(base, BLACK, 0.5);
    const lightTop = luminance(top) > 0.56;
    const obj = div("flat-obj flat-cdp");
    obj.style.width = `${148 * k}px`;
    obj.style.height = `${156 * k}px`;
    if (reduced) obj.classList.add("flat-reduced");
    obj.append(shadow(148, 156, k, dpr, (g) => roundBox(g, 0, 0, 148, 156, 12), { blur: 5, dy: 5.5, alpha: 0.45 }));
    obj.append(
      layer(148, 156, k, dpr, (g) => {
        g.fillStyle = rgba(side);
        roundBox(g, 0, 0, 148, 156, 12);
        g.fill();
        g.fillStyle = rgba(top);
        roundBox(g, 0, 0, 148, 152, 12);
        g.fill();
        g.strokeStyle = "rgba(255,255,255,.2)";
        g.lineWidth = 0.6;
        roundBox(g, 0.7, 0.7, 146.6, 150.6, 11.3);
        g.stroke();
        // o poço do disco, o trilho do laser e o motor
        g.fillStyle = rgba(well);
        circle(g, 74, 72, 62.6);
        g.fill();
        g.strokeStyle = "rgba(0,0,0,.28)";
        g.lineWidth = 1.4;
        circle(g, 74, 72, 61.9);
        g.stroke();
        g.save();
        g.translate(74, 72);
        g.rotate(2.2);
        g.fillStyle = rgba(mix(well, BLACK, 0.35));
        roundBox(g, 13, -5, 46, 10, 2.5);
        g.fill();
        g.fillStyle = "#24262c";
        circle(g, 37, 0, 4.2);
        g.fill();
        g.fillStyle = "#7d8494";
        circle(g, 37, 0, 2.1);
        g.fill();
        g.fillStyle = "rgba(255,255,255,.7)";
        circle(g, 36.2, -0.8, 0.6);
        g.fill();
        g.restore();
        g.fillStyle = "#26262b";
        circle(g, 74, 72, 12.5);
        g.fill();
        g.fillStyle = "#a3a5ac";
        circle(g, 74, 72, 7);
        g.fill();
        // visor e teclas: o fundo afundado
        g.fillStyle = "rgba(0,0,0,.3)";
        roundBox(g, 8.4, 138.6, 54.4, 12.4, 2.6);
        g.fill();
        for (const { x } of CD_KEYS) {
          roundBox(g, x - 0.6, 138.6, 16.2, 12.4, 3);
          g.fill();
        }
        g.fillStyle = rgba(side, 0.9);
        for (const [x, y] of [[7, 7], [141, 7], [7, 145], [141, 145]]) {
          circle(g, x, y, 1.3);
          g.fill();
        }
      }),
    );
    const slot = place(div("flat-cd-slot"), 14, 12, k);
    const { disc, shine } = cdLayers(input);
    slot.append(disc, shine);
    obj.append(slot);
    const spin = new Spin(disc, 0.55, reduced);

    // a tampa: plástico da cor da capa, translúcido, com a janela redonda; abre em volta da dobradiça de cima
    const lidInk = lightTop ? [0.1, 0.1, 0.12] : [1, 1, 1];
    obj.append(
      place(
        layer(138, 134, k, dpr, (g) => {
          g.fillStyle = rgba(mix(base, WHITE, 0.28), 0.6);
          roundBox(g, 0, 0, 138, 134, 10);
          g.fill();
          g.globalCompositeOperation = "destination-out";
          circle(g, 69, 69, 46);
          g.fill();
          g.globalCompositeOperation = "source-over";
          g.fillStyle = "rgba(255,255,255,.05)";
          circle(g, 69, 69, 46);
          g.fill();
          g.save();
          circle(g, 69, 69, 46);
          g.clip();
          g.fillStyle = "rgba(255,255,255,.1)";
          g.beginPath();
          g.moveTo(10, 60);
          g.lineTo(80, 0);
          g.lineTo(100, 0);
          g.lineTo(30, 70);
          g.closePath();
          g.fill();
          g.restore();
          g.strokeStyle = rgba(mix(base, WHITE, 0.55), 0.95);
          g.lineWidth = 1.5;
          circle(g, 69, 69, 46.6);
          g.stroke();
          g.strokeStyle = "rgba(0,0,0,.2)";
          g.lineWidth = 0.7;
          circle(g, 69, 69, 47.8);
          g.stroke();
          g.fillStyle = rgba(mix(base, BLACK, 0.3), 0.85);
          roundBox(g, 20, 0.5, 98, 4.6, 2);
          g.fill();
          g.strokeStyle = "rgba(255,255,255,.28)";
          g.lineWidth = 0.6;
          roundBox(g, 0.4, 0.4, 137.2, 133.2, 9.6);
          g.stroke();
          g.fillStyle = rgba(lidInk, 0.86);
          g.font = narrow(700, 6.4);
          g.fillText("TRACKPORT", 9, 15.5);
          g.font = mono(700, 2.2);
          g.fillStyle = rgba(lidInk, 0.62);
          g.fillText("COMPACT DISC PLAYER", 9, 20.6);
          g.textAlign = "right";
          g.font = mono(700, 2.6);
          g.fillStyle = rgba(lidInk, 0.75);
          g.fillText("ABRIR ▸", 131, 128.6);
          g.textAlign = "left";
        }, "flat-lid"),
        5,
        3,
        k,
      ),
    );

    // visor e teclas são elementos da página: o tempo muda sem redesenhar nada
    const visor = place(div("flat-visor"), 9, 139.2, k);
    Object.assign(visor.style, { width: `${53.2 * k}px`, height: `${11.2 * k}px`, fontSize: `${5.6 * k}px`, background: rgba(mix(base, BLACK, 0.78)) });
    const trackEl = document.createElement("b");
    const stateEl = document.createElement("i");
    const timeEl = document.createElement("span");
    visor.append(trackEl, stateEl, timeEl);
    const showVisor = (playing: boolean, seconds: number) => {
      const v = visorText(song.track, playing, seconds);
      // 4 vezes por segundo chega aqui; o texto só muda uma vez por segundo
      if (trackEl.textContent !== v.track) trackEl.textContent = v.track;
      if (stateEl.textContent !== v.state) stateEl.textContent = v.state;
      if (timeEl.textContent !== v.time) timeEl.textContent = v.time;
    };
    showVisor(false, 0);
    obj.append(visor);
    for (const { key, x, label, icon } of CD_KEYS) {
      const b = place(document.createElement("button"), x, 139.2, k);
      b.type = "button";
      b.className = "flat-key";
      b.dataset.key = key;
      b.setAttribute("aria-label", label);
      Object.assign(b.style, { width: `${15 * k}px`, height: `${11.2 * k}px`, borderRadius: `${2.6 * k}px` });
      b.style.setProperty("--flat-key-bg", rgba(mix(base, WHITE, 0.6)));
      b.style.setProperty("--flat-key-side", rgba(side));
      b.style.setProperty("--flat-key-ink", rgba(mix(base, BLACK, 0.6)));
      const svg = document.createElementNS(NS, "svg");
      const path = document.createElementNS(NS, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.style.width = svg.style.height = `${7 * k}px`;
      path.setAttribute("d", icon);
      svg.append(path);
      b.append(svg);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        onKey?.(key);
      });
      obj.append(b);
    }

    return {
      el: obj,
      time(_progress, seconds, playing) {
        showVisor(playing, seconds);
      },
      play(on, still) {
        const run = on && !still;
        spin.to(run ? 1 : 0, run ? 500 : 900);
      },
      tap(target) {
        if ((target as Element | null)?.closest?.(".flat-key")) return;
        obj.classList.toggle("flat-open");
      },
      dispose() {
        spin.dispose();
        obj.remove();
      },
    };
  },
};
