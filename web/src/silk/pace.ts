// Quantos quadros por segundo a seda anda. O vidro dos painéis não depende disto: ele redesenha
// sempre que um painel se move, para acompanhar a rolagem e as animações.
import { FRAME_MS } from "../nowplaying/discPace";

/** Sem mouse, toque, rolagem ou tecla por este tempo, a seda passa a andar com menos quadros. */
export const IDLE_AFTER_MS = 5000;
const ACTIVE_FPS = 30;
const TOUCH_FPS = 20; // celular: GPU mais fraca e bateria
const IDLE_FPS = 15;
/** Folga para o quadro que chega um pouco adiantado não ser pulado (a tela não é exata). */
const SLACK_MS = 4;
/**
 * Depois de um toque, rolagem ou animação começando, o laço confere os painéis em todo quadro da
 * tela por este tempo: o vidro acompanha o painel desde o primeiro quadro.
 */
export const WAKE_MS = 250;
/**
 * Passo máximo das transições suaves (tema, vidro que escorrega) num quadro: depois de o laço
 * dormir, o primeiro quadro anda como um quadro comum, sem pular para o fim.
 */
export const MAX_STEP_MS = 1000 / 60;
/**
 * Quanto antes do compasso da seda o laço acorda (mais que um quadro da tela a 90 ou 120 Hz), enquanto
 * o intervalo entre os quadros da tela não é conhecido.
 */
export const EARLY_MS = 12;

export interface PaceInput {
  /** a pessoa pediu menos movimento no sistema */
  reduced: boolean;
  /** a janela (ou o app do celular) está em foco */
  focused: boolean;
  /** há quanto tempo não há mouse, toque, rolagem ou tecla */
  idleMs: number;
  /** a seda reage à música e há música tocando */
  reacting: boolean;
  /** aparelho de toque (celular ou tablet) */
  touch: boolean;
}

/** 0 quando a seda fica parada no quadro atual. */
export function silkFps({ reduced, focused, idleMs, reacting, touch }: PaceInput): number {
  if (reduced || !focused) return 0;
  if (reacting || idleMs < IDLE_AFTER_MS) return touch ? TOUCH_FPS : ACTIVE_FPS;
  return IDLE_FPS;
}

/** O próximo quadro da seda já pode ser desenhado. */
export function due(now: number, last: number, fps: number): boolean {
  return fps > 0 && now - last >= 1000 / fps - SLACK_MS;
}

/**
 * Daqui a quanto o laço desenha de novo: 0 = no próximo quadro da tela (algo está mudando); um
 * número = em tantos ms, no compasso da seda; null = só quando algo acordar o laço (seda parada e
 * nada mudando). Assim a página não acorda a cada quadro da tela (120 por segundo num celular)
 * só para conferir que nada mudou: isso gastava mais que desenhar a seda.
 *
 * Com o intervalo entre os quadros da tela (`vsync`) conhecido, o laço acorda meio quadro antes do quadro
 * da tela em que o compasso cai: o pedido sai depois do quadro anterior e o próximo quadro já é o do
 * passo. Sem ele, acorda `EARLY_MS` antes e segue quadro a quadro da tela até o compasso (o relógio do
 * navegador atrasa um pouco, e sem essa folga a seda perderia quadros), o que a 120 Hz dava dois ou três
 * quadros da página por passo; cada um relê os painéis e atualiza a página inteira. Com a seda no worker
 * (`early` 0), quem acerta o quadro da tela é o worker: a página acorda no compasso, sem os quadros de espera.
 */
export function nextFrameIn(o: { busy: boolean; now: number; last: number; fps: number; early?: number; vsync?: number }): number | null {
  if (o.busy) return 0;
  if (o.fps <= 0) return null;
  const at = o.last + 1000 / o.fps - SLACK_MS;
  if (o.early === undefined && o.vsync && o.vsync > 0) {
    const frame = o.last + Math.ceil((at - o.last) / o.vsync) * o.vsync;
    const wait = frame - o.vsync / 2 - o.now;
    return wait <= 0 ? 0 : wait;
  }
  const early = o.early ?? EARLY_MS;
  const wait = at - o.now;
  return wait <= early ? 0 : wait - early;
}

/**
 * O intervalo entre os quadros da tela, pelo horário de dois quadros seguidos do laço: fica o menor
 * visto (a tela pode baixar para 60 Hz, e os quadros dela continuam na grade de 120). Intervalos fora
 * de 3–25 ms não são de quadros seguidos.
 */
export function noteVsync(vsync: number, gap: number): number {
  if (!(gap > 3 && gap < 25)) return vsync;
  return vsync > 0 ? Math.min(vsync, gap) : gap;
}

/**
 * A mudança no atributo `style` só trocou variáveis CSS (`--x`), como a barra de progresso faz várias
 * vezes por segundo: aparência, não mexe em painel (as animações de `--x` também não contam, ver
 * `VISUAL_ONLY`). Sem isso, cada avanço da barra acordava o laço para conferir os painéis.
 */
export function onlyVarsChanged(before: string | null, after: string | null): boolean {
  const rest = (style: string | null) =>
    (style ?? "")
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d && !d.startsWith("--"))
      .sort()
      .join(";");
  return rest(before) === rest(after);
}

/** Propriedades que só mudam a aparência: animadas num elemento de dentro, não mexem no painel. */
const VISUAL_ONLY =
  /^(offset|easing|composite|computedOffset|opacity|transform|translate|rotate|scale|color|background\w*|filter|backdropFilter|boxShadow|textShadow|border\w*Color|outline\w*|fill|stroke\w*|--.*)$/;

/**
 * A animação pode mexer num painel de vidro: anima o próprio painel ou algo que o contém, ou muda o
 * tamanho de algo dentro dele. As infinitas (o ícone da música tocando, o carregando) nunca contam.
 */
export function movesPanes(a: Animation): boolean {
  if (a.playState !== "running") return false;
  const effect = a.effect as KeyframeEffect | null;
  if (!effect || effect.getTiming().iterations === Infinity) return false;
  const target = effect.target;
  if (!target) return false;
  if (target.classList.contains("pane") || target.querySelector(".pane")) return true;
  return effect.getKeyframes().some((k) => Object.keys(k).some((p) => !VISUAL_ONLY.test(p)));
}

/**
 * O ícone da música tocando (`.eq`) anda no compasso da seda: a animação CSS fica pausada e cada
 * quadro da seda a leva até `time`. Sozinha, ela fazia a tela inteira ser redesenhada a cada quadro
 * da tela (120 por segundo num celular). Todas levadas ao mesmo tempo, as barras mantêm a defasagem
 * do CSS. Devolve se há algum ícone na tela.
 */
export function syncEq(animations: readonly Animation[], time: number): boolean {
  let any = false;
  for (const a of animations) {
    if ((a as CSSAnimation).animationName !== "eq") continue;
    any = true;
    a.currentTime = time;
  }
  return any;
}

/**
 * Tempo da seda neste quadro. Só anda no compasso dela (`tick`): rolar, mexer painéis e trocar de capa
 * redesenham o vidro, mas a seda continua a mesma. Com movimento reduzido, fica parada em 45.
 */
export function silkTime(o: { tick: boolean; still: boolean; clock: number; time: number }): number {
  return o.still ? 45 : o.tick ? o.clock : o.time;
}

/** O worker segue o compasso de uma cena por no máximo um período e mais isto sem cena nova da página. */
export const PACE_STALE_MS = FRAME_MS;

/** O compasso que o worker marca: a cena (`base`), a hora em que chegou (`at`), o período e o ritmo (por ms). */
export interface PacedScene {
  base: number;
  at: number;
  period: number;
  rate: number;
}

/**
 * Tempo da seda que o worker mostra em `now` com o compasso de uma cena: anda desde a hora em que ela
 * chegou, até ficar velha. Do lado da página, com a hora do envio, é o máximo que o worker já mostrou.
 */
export function pacedTime(p: PacedScene, now: number): number {
  return p.base + Math.min(Math.max(0, now - p.at), p.period + PACE_STALE_MS) * p.rate;
}

/**
 * A troca para o canvas do worker: um flush por vez, e ela só vale se a página não desenhou nada novo
 * enquanto ele ia. Senão o canvas do worker apareceria com a cena anterior (a seda voltava um passo);
 * aí a cena atual vai de novo, com outro flush.
 */
export function createHandover() {
  let flying = false;
  let behind = false;
  return {
    /** A página desenhou indo para o worker: true se é para mandar esta cena e o flush agora. */
    drew(): boolean {
      if (flying) {
        behind = true;
        return false;
      }
      flying = true;
      behind = false;
      return true;
    },
    /** O flush voltou: true se o canvas do worker já mostra o que a página mostra. */
    landed(): boolean {
      flying = false;
      return !behind;
    },
    /** A seda voltou para a página: o flush que está indo não vale mais. */
    cancel(): void {
      behind = true;
    },
  };
}
