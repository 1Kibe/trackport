// Motor de áudio do player. Dois <audio> que se revezam (a próxima música já fica carregada:
// troca quase sem pausa, ou com crossfade) e, onde dá, o Web Audio por trás:
//
//   <audio A> ─ ganho A ─┐
//                        ├─ equalizador (6 faixas) ─ limitador ─ volume ─ analisador ─ saída
//   <audio B> ─ ganho B ─┘
//
// Com o equalizador plano (todas as faixas em 0 dB) o som pula as 6 faixas: nessa posição elas não
// mudam nada, e no celular processá-las custava ~6% de um núcleo o tempo todo com música tocando.
//
// O ganho de cada lado leva o volume igualado (ReplayGain) e as rampas do crossfade. No iPhone e
// no iPad o Web Audio fica desligado: o Safari suspende o áudio processado com a tela bloqueada e a
// música pararia. Lá o áudio vai direto, sem equalizador, crossfade nem volume igualado.

import { releasePlan } from "../swapGuard";
import { EQ_BANDS, flatEq, type Eq } from "./eq";

export type { Eq } from "./eq";

export interface EngineEvents {
  time(time: number, duration: number): void;
  playing(playing: boolean): void;
  /** a música acabou e não havia próxima carregada */
  ended(): void;
  /** a próxima carregada assumiu (fim da música ou crossfade): o player avança o índice */
  advanced(): void;
  error(message: string): void;
  /** quer saber onde o som desta música começa e termina (ver `setEdges`); uma vez por endereço */
  edges?(url: string): void;
}

/** Segundos mudos no começo e no fim da música (medidos pelo servidor). */
export interface Edges {
  head: number;
  tail: number;
}

interface Deck {
  el: HTMLAudioElement;
  gain: GainNode | null;
  url: string;
  gainDb: number | null;
  peak: number | null;
}

export const isAppleMobile = () =>
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const PRELOAD_BEFORE = 12; // segundos antes do fim para carregar a próxima
/** com crossfade, a próxima carrega este tanto antes de a troca começar */
const PRELOAD_AHEAD = 10;
/** A medição das pontas só é pedida depois deste tanto tocando (troca rápida de música não pede nada)… */
export const ASK_AFTER_PLAYING = 8;
/** …e quando faltar isto (mais o crossfade) para o fim. */
export const ASK_BEFORE_END = 60;
/** Silêncio inicial maior que isto não é pulado (seria uma introdução calma, não um vazio). */
const MAX_HEAD = 10;
const CURVE_POINTS = 64;

/** Curvas de potência constante (cos/sin): a soma dos quadrados é 1, o volume não afunda no meio da troca. */
export function fadeCurves(fromGain: number, toGain: number): [Float32Array, Float32Array] {
  const out = new Float32Array(CURVE_POINTS);
  const inn = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    const x = (i / (CURVE_POINTS - 1)) * (Math.PI / 2);
    out[i] = fromGain * Math.cos(x);
    inn[i] = toGain * Math.sin(x);
  }
  out[CURVE_POINTS - 1] = 0;
  inn[0] = 0;
  return [out, inn];
}
/**
 * Pausado por este tempo, o Web Audio é suspenso. Sem isso ele segue processando silêncio: no
 * celular, a saída de áudio gastava ~10% de um núcleo com a música parada. O play o retoma antes
 * do som sair; pausar e voltar logo não mexe nele.
 */
export const SUSPEND_AFTER_MS = 3000;
const MAX_BOOST_DB = 9; // música baixa sobe no máximo isso
/** Voltou ao plano: espera a rampa das faixas chegar a 0 dB antes de tirá-las do caminho. */
export const EQ_BYPASS_AFTER_MS = 400;

/** Todas as faixas em 0 dB: o equalizador não muda o som. */
export const isFlatEq = (eq: Eq): boolean => eq.every((v) => v === 0);

function makeAudio(): HTMLAudioElement {
  const a = new Audio();
  a.preload = "auto";
  a.crossOrigin = "anonymous";
  return a;
}

/** Ganho linear do volume igualado: o do ReplayGain, sem passar do pico (não distorce). */
export function normalizeGain(gainDb: number | null, peak: number | null): number {
  if (gainDb === null || !Number.isFinite(gainDb)) return 1;
  let g = 10 ** (Math.min(gainDb, MAX_BOOST_DB) / 20);
  if (peak && peak > 0) g = Math.min(g, 1 / peak);
  return g;
}

export class AudioEngine {
  private decks: [Deck, Deck];
  private cur = 0; // índice do deck que está tocando
  private ctx: AudioContext | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  /** entrada do equalizador: vai para a primeira faixa, ou direto para o limitador (plano) */
  private eqIn: GainNode | null = null;
  private eqOut: AudioNode | null = null;
  private eqWired = false;
  private eqTimer = 0;
  private master: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private volume = 0.9;
  private crossfade = 0;
  private normalize = true;
  private eq: Eq = flatEq();
  private fading = false;
  /** a próxima pedida durante a troca: entra no <audio> que sai quando a troca acaba */
  private pending: { url: string | null; gainDb: number | null; peak: number | null } | null = null;
  /** muda a cada troca: o fim atrasado de uma troca velha não mexe na seguinte */
  private fadeId = 0;
  private nextReady = false;
  /** pontas medidas, por endereço */
  private edgesOf = new Map<string, Edges>();
  /** endereços cuja medição já foi pedida */
  private asked = new Set<string>();
  /** segundos tocando a música atual desde que ela entrou (pular para frente não conta) */
  private playedFor = 0;
  private lastTime = Number.NaN;
  private readonly webAudioAllowed: boolean;
  private disposed = false;
  private listeners: (() => void)[] = [];
  private idleTimer = 0;
  private suspending: Promise<void> | null = null;

  constructor(private events: EngineEvents) {
    this.webAudioAllowed = typeof AudioContext !== "undefined" && !isAppleMobile();
    this.decks = [this.deck(), this.deck()];
    this.decks.forEach((d, i) => this.listen(d, i));
  }

  private deck(): Deck {
    return { el: makeAudio(), gain: null, url: "", gainDb: null, peak: null };
  }

  get webAudio(): boolean {
    return this.webAudioAllowed;
  }

  private get current(): Deck {
    return this.decks[this.cur];
  }

  private get other(): Deck {
    return this.decks[1 - this.cur];
  }

  /** Cria o grafo do Web Audio no primeiro play (o navegador exige um gesto do usuário). */
  private ensureGraph() {
    if (this.ctx || !this.webAudioAllowed) return;
    try {
      // "playback": blocos maiores. No celular, o padrão ("interactive") processa o som a cada 3 ms; com outro app
      // ocupando o processador, um prazo perdido vira falha no som. Música não precisa de atraso tão baixo.
      const ctx = new AudioContext({ latencyHint: "playback" });
      const bands = EQ_BANDS.map((b) => {
        const node = ctx.createBiquadFilter();
        node.type = b.type;
        node.frequency.value = b.hz;
        node.Q.value = b.q;
        return node;
      });
      // limitador depois do equalizador: o reforço fica forte e o pico não estoura (sem baixar o ganho)
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      const master = ctx.createGain();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.8;
      bands.forEach((node, i) => {
        if (i > 0) bands[i - 1].connect(node);
      });
      bands[bands.length - 1].connect(limiter);
      limiter.connect(master).connect(analyser).connect(ctx.destination);
      const eqIn = ctx.createGain();
      eqIn.connect(limiter); // começa plano: as faixas entram quando alguma sair de 0 dB (applyEq)
      for (const d of this.decks) {
        d.gain = ctx.createGain();
        ctx.createMediaElementSource(d.el).connect(d.gain).connect(eqIn);
        d.el.volume = 1;
      }
      this.ctx = ctx;
      this.eqNodes = bands;
      this.eqIn = eqIn;
      this.eqOut = limiter;
      this.eqWired = false;
      this.master = master;
      this.analyserNode = analyser;
      this.applyEq();
      this.applyVolume();
      this.applyDeckGain(this.current, 1);
      this.applyDeckGain(this.other, 0);
    } catch {
      this.ctx = null; // sem Web Audio: segue com o áudio direto
    }
  }

  private listen(d: Deck, i: number) {
    const el = d.el;
    const isCur = () => this.cur === i;
    const on = (type: string, fn: () => void) => {
      el.addEventListener(type, fn);
      this.listeners.push(() => el.removeEventListener(type, fn));
    };
    on("timeupdate", () => {
      if (!isCur()) return;
      const step = el.currentTime - this.lastTime;
      if (step > 0 && step < 1.5) this.playedFor += step;
      this.lastTime = el.currentTime;
      this.events.time(el.currentTime, Number.isFinite(el.duration) ? el.duration : 0);
      this.maybeAskEdges();
      this.maybeCrossfade();
    });
    on("durationchange", () => isCur() && this.events.time(el.currentTime, Number.isFinite(el.duration) ? el.duration : 0));
    on("play", () => {
      void this.resumeAudio(); // o play pode vir de fora do play() (troca de música, controles do sistema)
      if (isCur()) this.events.playing(true);
    });
    on("pause", () => {
      if (isCur() && !this.fading) this.events.playing(false);
      this.suspendSoon();
    });
    on("ended", () => {
      if (!isCur()) return;
      if (this.nextReady && this.other.url) this.handOff(false);
      else this.events.ended();
    });
    on("error", () => {
      if (!isCur() || !el.getAttribute("src")) return;
      this.events.playing(false);
      this.events.error("Não consegui tocar este arquivo.");
    });
  }

  private applyDeckGain(d: Deck, fade: number, at?: number) {
    const norm = this.normalize ? normalizeGain(d.gainDb, d.peak) : 1;
    if (d.gain && this.ctx) {
      const t = at ?? this.ctx.currentTime;
      d.gain.gain.cancelScheduledValues(t);
      d.gain.gain.setValueAtTime(norm * fade, t);
    } else {
      // áudio direto: o volume do elemento faz o papel do ganho (só abaixa, nunca passa de 1)
      d.el.volume = Math.min(1, this.volume * Math.min(norm, 1) * fade);
    }
  }

  private applyVolume() {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    else for (const d of this.decks) this.applyDeckGain(d, d === this.current ? 1 : 0);
  }

  private applyEq() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const flat = isFlatEq(this.eq);
    window.clearTimeout(this.eqTimer);
    this.eqTimer = 0;
    // as faixas entram antes da rampa: em 0 dB elas deixam o som igual, e a troca não estala
    if (!flat) this.wireEq(true);
    this.eqNodes.forEach((node, i) => node.gain.setTargetAtTime(this.eq[i] ?? 0, now, 0.03));
    if (flat && this.eqWired) {
      this.eqTimer = window.setTimeout(() => {
        this.eqTimer = 0;
        if (isFlatEq(this.eq)) this.wireEq(false);
      }, EQ_BYPASS_AFTER_MS);
    }
  }

  /** Põe as faixas do equalizador no caminho do som, ou tira (o som vai direto ao limitador). */
  private wireEq(on: boolean) {
    const input = this.eqIn;
    if (!input || !this.eqOut || on === this.eqWired) return;
    input.disconnect();
    input.connect(on ? this.eqNodes[0] : this.eqOut);
    this.eqWired = on;
  }

  /** Pontas que fazem sentido para esta música (null: sem medição, ou medição estranha). */
  private edgesFor(d: Deck): Edges | null {
    const e = this.edgesOf.get(d.url);
    const duration = d.el.duration;
    if (!e || !Number.isFinite(duration) || duration <= 0) return null;
    if (!(e.tail >= 0) || e.tail > duration - 1) return null;
    return e;
  }

  /** Onde o som da música termina: o fim do arquivo menos o silêncio medido. */
  private soundEnd(d: Deck): number {
    return (d.el.duration || 0) - (this.edgesFor(d)?.tail ?? 0);
  }

  /** Pede a medição das pontas da atual e da próxima, perto do fim e só depois de tocar um tempo. */
  private maybeAskEdges() {
    if (!this.events.edges || !this.webAudioAllowed || this.crossfade <= 0) return;
    const el = this.current.el;
    const duration = Number.isFinite(el.duration) ? el.duration : 0;
    if (duration <= 0 || this.playedFor < ASK_AFTER_PLAYING) return;
    if (duration - el.currentTime > ASK_BEFORE_END + this.crossfade) return;
    for (const url of [this.current.url, this.other.url]) {
      if (!url || this.asked.has(url)) continue;
      if (this.asked.size > 2000) this.asked.clear();
      this.asked.add(url);
      this.events.edges(url);
    }
  }

  /** Começa o crossfade quando faltar o tempo configurado para o fim do SOM (só com Web Audio). */
  private maybeCrossfade() {
    const el = this.current.el;
    const left = (el.duration || 0) - el.currentTime;
    const soundLeft = this.soundEnd(this.current) - el.currentTime;
    const early = this.crossfade > 0 && soundLeft - this.crossfade < PRELOAD_AHEAD;
    if (Number.isFinite(left) && left > 0 && (left < PRELOAD_BEFORE || early) && this.other.url && !this.nextReady) {
      this.other.el.load();
      this.nextReady = true;
    }
    if (!this.ctx || this.crossfade <= 0 || this.fading || !this.nextReady || el.paused) return;
    if (left > 0 && soundLeft <= this.crossfade) this.handOff(true);
  }

  /** A próxima assume: com crossfade, as duas tocam juntas por alguns segundos. */
  private handOff(fade: boolean) {
    const from = this.current;
    const to = this.other;
    const head = this.edgesOf.get(to.url)?.head ?? 0;
    this.cur = 1 - this.cur;
    this.nextReady = false;
    this.playedFor = 0;
    this.lastTime = Number.NaN;
    // com crossfade, a próxima entra onde o som dela começa (o silêncio do começo ficaria no meio da troca)
    to.el.currentTime = fade && head > 0 && head <= MAX_HEAD ? head : 0;
    if (fade && this.ctx && from.gain && to.gain) {
      const now = this.ctx.currentTime;
      const len = Math.max(0.5, Math.min(this.crossfade, this.soundEnd(from) - from.el.currentTime));
      const nFrom = this.normalize ? normalizeGain(from.gainDb, from.peak) : 1;
      const nTo = this.normalize ? normalizeGain(to.gainDb, to.peak) : 1;
      const [out, inn] = fadeCurves(nFrom, nTo);
      // cancelar também interrompe uma curva em andamento: a nova não se sobrepõe a nada
      from.gain.gain.cancelScheduledValues(now);
      from.gain.gain.setValueCurveAtTime(out, now, len);
      to.gain.gain.cancelScheduledValues(now);
      to.gain.gain.setValueCurveAtTime(inn, now, len);
      this.fading = true;
      const id = ++this.fadeId;
      window.setTimeout(() => {
        if (id !== this.fadeId) return; // pularam de música no meio: a troca já foi desfeita
        from.el.pause();
        this.endFade();
      }, len * 1000 + 50);
    } else {
      from.el.pause();
      this.applyDeckGain(to, 1);
    }
    to.el.play().catch(() => this.events.playing(false));
    this.events.advanced();
  }

  /** Carrega a música atual. Se ela já é a que está tocando (veio de um crossfade), não faz nada. */
  load(url: string, gainDb: number | null, peak: number | null, autoplay: boolean, startAt = 0) {
    const d = this.current;
    d.gainDb = gainDb;
    d.peak = peak;
    if (d.url === url) {
      this.applyDeckGain(d, 1);
      return;
    }
    this.other.el.pause(); // no meio de uma troca: a que saía para na hora
    this.fading = false;
    this.pending = null; // a próxima é pedida de novo para a música nova
    this.fadeId++;
    this.playedFor = 0;
    this.lastTime = Number.NaN;
    d.url = url;
    d.el.src = url;
    if (startAt > 0) {
      const seekOnce = () => {
        d.el.currentTime = startAt;
        d.el.removeEventListener("loadedmetadata", seekOnce);
      };
      d.el.addEventListener("loadedmetadata", seekOnce);
    }
    this.applyDeckGain(d, 1);
    if (autoplay) void this.play();
  }

  /** Deixa a próxima pronta para entrar (null: não há próxima, ou repetir uma). */
  preload(url: string | null, gainDb: number | null, peak: number | null) {
    const d = this.other;
    if (this.fading) {
      // o <audio> que sai ainda toca o fim da anterior: a próxima espera a troca acabar
      this.pending = { url, gainDb, peak };
      return;
    }
    if (!url) {
      d.url = "";
      d.el.removeAttribute("src");
      this.nextReady = false;
      return;
    }
    d.gainDb = gainDb;
    d.peak = peak;
    if (d.url !== url) {
      d.url = url;
      d.el.preload = "none"; // só baixa perto do fim da atual (maybeCrossfade)
      d.el.src = url;
      this.nextReady = false;
    }
    this.applyDeckGain(d, 0);
  }

  /** Com tudo pausado por `SUSPEND_AFTER_MS`, suspende o Web Audio (ver a constante). */
  private suspendSoon() {
    if (!this.ctx) return;
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      this.idleTimer = 0;
      const ctx = this.ctx;
      if (this.disposed || !ctx || ctx.state !== "running" || this.fading) return;
      if (this.decks.some((d) => !d.el.paused)) return;
      this.suspending = ctx
        .suspend()
        .catch(() => undefined)
        .then(() => {
          this.suspending = null;
        });
    }, SUSPEND_AFTER_MS);
  }

  /** Retoma o Web Audio suspenso (esperando uma suspensão que ainda esteja em andamento). */
  private async resumeAudio() {
    window.clearTimeout(this.idleTimer);
    this.idleTimer = 0;
    if (this.suspending) await this.suspending;
    if (this.ctx?.state === "suspended" && !this.disposed) await this.ctx.resume().catch(() => undefined);
  }

  async play() {
    this.ensureGraph();
    await this.resumeAudio();
    const el = this.current.el;
    if (!el.getAttribute("src")) return;
    await el.play().catch(() => this.events.playing(false));
  }

  pause() {
    this.current.el.pause();
    if (this.fading) {
      this.other.el.pause();
      this.endFade();
    }
  }

  /** A troca acabou: o <audio> que saiu fica livre e recebe a próxima pedida no meio dela. */
  private endFade() {
    this.fading = false;
    const next = this.pending;
    this.pending = null;
    if (next) this.preload(next.url, next.gainDb, next.peak);
  }

  /**
   * Tocar/pausar do botão. O ícone muda no toque: depois de 3 s pausado o Web Audio está suspenso, e o
   * evento "play" só chegava depois de retomá-lo (no celular, um bom pedaço de segundo com o botão parado).
   * Se o play falhar, `play()` avisa que não está tocando e o ícone volta. Pausar avisa na hora também:
   * no meio de um crossfade o evento "pause" é ignorado (`fading`).
   */
  toggle() {
    const el = this.current.el;
    if (el.paused) {
      if (el.getAttribute("src")) this.events.playing(true);
      void this.play();
    } else {
      this.pause();
      this.events.playing(false);
    }
  }

  seek(seconds: number) {
    const el = this.current.el;
    if (Number.isFinite(seconds)) el.currentTime = Math.max(0, Math.min(seconds, el.duration || seconds));
  }

  stop() {
    for (const d of this.decks) {
      d.el.pause();
      d.el.removeAttribute("src");
      d.el.load();
      d.url = "";
    }
    this.nextReady = false;
    this.fading = false;
    this.pending = null;
  }

  /**
   * Solta o arquivo de uma música em TODOS os <audio> que podem segurá-lo (o que toca, o da
   * próxima pré-carregada/crossfade e qualquer endereço que não dê para identificar, como blob).
   * No Windows um MP3 aberto não pode ser trocado. Devolve se era a música atual e em que ponto
   * estava, para voltar a ela depois sem começar do zero.
   */
  release(songId: string): { current: boolean; time: number } {
    const plan = releasePlan(
      this.decks.map((d) => ({ url: d.url })),
      this.cur,
      this.fading,
      songId,
    );
    const result = { current: plan.current, time: this.current.el.currentTime || 0 };
    for (const i of plan.release) {
      const d = this.decks[i];
      d.el.pause();
      d.el.removeAttribute("src");
      d.el.load(); // cancela o que o navegador ainda estava baixando
      d.url = "";
    }
    if (plan.pauseAll) this.decks.forEach((d) => d.el.pause());
    if (plan.finishFade) this.applyDeckGain(this.current, 1); // a outra música segue no volume normal
    if (plan.release.length) this.fading = false;
    if (plan.dropNext) this.nextReady = false;
    return result;
  }

  get time(): number {
    return this.current.el.currentTime;
  }

  get duration(): number {
    const d = this.current.el.duration;
    return Number.isFinite(d) ? d : 0;
  }

  get paused(): boolean {
    return this.current.el.paused;
  }

  setVolume(v: number) {
    this.volume = v;
    this.applyVolume();
  }

  /** Baixa o volume até zero em alguns segundos (timer para dormir). */
  fadeOut(seconds: number, then: () => void) {
    if (this.master && this.ctx) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(this.volume, now);
      this.master.gain.linearRampToValueAtTime(0, now + seconds);
    }
    window.setTimeout(() => {
      then();
      this.applyVolume();
    }, seconds * 1000);
  }

  setCrossfade(seconds: number) {
    this.crossfade = Math.max(0, Math.min(12, seconds));
  }

  /** Onde o som da música deste endereço começa e termina (null: não deu para medir; vale o arquivo). */
  setEdges(url: string, edges: Edges | null) {
    if (!edges || !Number.isFinite(edges.head) || !Number.isFinite(edges.tail)) {
      this.edgesOf.delete(url);
      return;
    }
    if (this.edgesOf.size > 500) this.edgesOf.clear();
    this.edgesOf.set(url, { head: Math.max(0, edges.head), tail: Math.max(0, edges.tail) });
  }

  setNormalize(on: boolean) {
    this.normalize = on;
    this.applyDeckGain(this.current, 1);
  }

  setEq(eq: Eq) {
    this.eq = eq;
    this.applyEq();
  }

  /** Para a seda do fundo reagir à música (null sem Web Audio). */
  analyser(): AnalyserNode | null {
    return this.analyserNode;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    window.clearTimeout(this.idleTimer);
    window.clearTimeout(this.eqTimer);
    this.stop();
    for (const off of this.listeners) off();
    void this.ctx?.close();
  }
}
