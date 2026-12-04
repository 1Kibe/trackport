// A prévia do "Ouvir" dentro da janela: uma de cada vez, sem React. Pedir outra cancela a anterior, a
// resposta atrasada de um pedido trocado é cancelada e ignorada, e o estado vem do evento `preview` (ou de
// consultas curtas enquanto prepara). Testada em controller.test.ts.
import { audioServiceName, isAudioId } from "../review/logic";
import { AUDIO_PATH } from "../swapGuard";

/** O estado de uma prévia como o servidor devolve (POST/GET /api/preview e evento `preview`). */
export interface PreviewSnap {
  id: string;
  video: string;
  state: "preparing" | "ready" | "error" | "cancelled";
  stage: string | null;
  bytes: number;
  code: string | null;
  message: string | null;
  audio: { token: string; type: string; size: number; seconds: number } | null;
  /** o áudio no serviço dele (YouTube Music ou SoundCloud): a tela sempre oferece abri-lo */
  link: string | null;
}

export interface PreviewApi {
  start: (kind: "swap" | "review", id: string, videoId: string) => Promise<PreviewSnap>;
  status: (id: string) => Promise<PreviewSnap>;
  cancel: (id: string) => Promise<unknown>;
}

/** O que tocar: uma opção (pelo servidor) ou o áudio atual da música (pela biblioteca). */
export interface Target {
  kind: "swap" | "review";
  /** id da música (troca) ou da pendência (escolha) */
  id: string;
  videoId: string;
}

export type PreviewState =
  | { phase: "idle" }
  | { phase: "preparing"; target: Target; id: string | null; stage: string | null }
  | { phase: "ready"; target: Target | null; id: string | null; url: string; seconds: number }
  | { phase: "error"; target: Target | null; code: string; message: string; link: string | null; url?: string };

export const IDLE: PreviewState = { phase: "idle" };

/** Neste computador toca na janela; fora dele (ou sem o servidor da prévia), abre o áudio no serviço dele
 * (YouTube Music ou SoundCloud). */
export function listenMode(local: boolean, videoId: string): "inline" | "link" | "none" {
  if (!isAudioId(videoId)) return "none";
  return local ? "inline" : "link";
}

export const targetKey = (t: Target) => `${t.kind}:${t.id}:${t.videoId}`;
export const currentKey = (songId: string) => `current:${songId}`;

const fallback = (t: Target | null) => `Não consegui preparar a prévia. Ouça no ${audioServiceName(t?.videoId)}.`;

/** Prazo da tela para "Preparando…". O servidor desiste em 60 s e avisa; sem nenhuma resposta dele até
 * aqui (pedido que não volta, servidor fechado), a tela desiste sozinha. */
export const PREPARE_LIMIT_MS = 75_000;
const tooSlow = (t: Target) => `A prévia demorou demais. Tente de novo ou ouça no ${audioServiceName(t.videoId)}.`;

/** O áudio pronto não tocou no navegador: o aviso, com o serviço da opção que tocava. */
export const cantPlay = (t: Target | null) => `Não consegui tocar esse áudio aqui. Ouça no ${audioServiceName(t?.videoId)}.`;

export class PreviewController {
  state: PreviewState = IDLE;
  private seq = 0;
  private since = 0;
  private retired = new Set<string>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly api: PreviewApi,
    private readonly now: () => number = () => Date.now(),
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(next: PreviewState) {
    this.state = next;
    for (const fn of [...this.listeners]) fn();
  }

  /** O código da prévia que o servidor já preparou ou prepara para a atual (se já se sabe). */
  private activeId(): string | null {
    const s = this.state;
    return s.phase === "preparing" || s.phase === "ready" ? s.id : null;
  }

  /** Tira a atual do ar: manda cancelar no servidor e passa a ignorar o que chegar sobre ela. */
  private retire() {
    const id = this.activeId();
    if (id) {
      this.retired.add(id);
      void this.api.cancel(id).catch(() => undefined);
    }
  }

  async play(target: Target): Promise<void> {
    this.retire();
    const mine = ++this.seq;
    this.since = this.now();
    this.set({ phase: "preparing", target, id: null, stage: null });
    let snap: PreviewSnap;
    try {
      snap = await this.api.start(target.kind, target.id, target.videoId);
    } catch (e) {
      if (mine !== this.seq) return;
      const message = (e as { userMessage?: string })?.userMessage || fallback(target);
      const code = (e as { code?: string })?.code || "failed";
      this.set({ phase: "error", target, code, message, link: null });
      return;
    }
    if (mine !== this.seq) {
      // outro pedido tomou o lugar enquanto este voltava: este não vale mais
      this.retired.add(snap.id);
      void this.api.cancel(snap.id).catch(() => undefined);
      return;
    }
    const s = this.state;
    if (s.phase === "preparing" && s.id === snap.id) return; // o evento já tinha chegado (e vale mais)
    if (s.phase !== "preparing") return; // já pronta, com erro ou parada pelo evento
    this.apply(snap, target);
  }

  /** Toca o áudio atual da música pela rota da biblioteca; a prévia do servidor, se havia, é cancelada.
   * Cada Ouvir leva uma marca nova no endereço: o navegador guarda o áudio por 1 hora, e depois de uma
   * troca tocaria o arquivo antigo (o player faz o mesmo com `audioSrc`). */
  playCurrent(songId: string) {
    this.retire();
    this.seq += 1;
    const url = `${AUDIO_PATH}${encodeURIComponent(songId)}?v=${this.now()}`;
    this.set({ phase: "ready", target: null, id: null, url, seconds: 0 });
  }

  /** Para tudo: cancela a prévia no servidor e volta ao repouso. */
  stop() {
    if (this.state.phase === "idle") return;
    this.retire();
    this.seq += 1;
    this.set(IDLE);
  }

  /** O áudio pronto não tocou no navegador: vira erro, com o link do serviço do áudio. Guarda o endereço,
   * para o áudio atual mostrar o aviso junto do botão da própria música. Sem `message`, o aviso de sempre. */
  fail(message?: string) {
    const s = this.state;
    if (s.phase !== "ready") return;
    this.set({ phase: "error", target: s.target, code: "unsupported", message: message ?? cantPlay(s.target), link: null, url: s.url });
  }

  /** Um estado novo do servidor (evento `preview` ou consulta). */
  receive(snap: PreviewSnap) {
    if (this.retired.has(snap.id)) return;
    const s = this.state;
    if (s.phase === "preparing") {
      if (s.id === snap.id || (s.id === null && s.target.videoId === snap.video)) this.apply(snap, s.target);
    } else if (s.phase === "ready" && s.target && s.id === snap.id) {
      this.apply(snap, s.target);
    }
  }

  private apply(snap: PreviewSnap, target: Target) {
    if (snap.state === "ready" && snap.audio) {
      this.set({ phase: "ready", target, id: snap.id, url: `/api/preview/audio/${snap.audio.token}`, seconds: snap.audio.seconds });
    } else if (snap.state === "error" || snap.state === "cancelled" || snap.state === "ready") {
      this.set({
        phase: "error",
        target,
        code: snap.code ?? (snap.state === "cancelled" ? "cancelled" : "failed"),
        message: snap.message ?? (snap.state === "cancelled" ? "A prévia foi interrompida." : fallback(target)),
        link: snap.link,
      });
    } else {
      this.set({ phase: "preparing", target, id: snap.id, stage: snap.stage });
    }
  }

  /** Enquanto prepara, pergunta ao servidor (rede de segurança do evento) e confere o prazo da tela: sem
   * resposta até lá, vira erro e a prévia é cancelada. Depois de pronta ou com erro, nada. */
  async poll(): Promise<void> {
    const s = this.state;
    if (s.phase !== "preparing") return;
    if (this.now() - this.since >= PREPARE_LIMIT_MS) {
      this.retire();
      this.seq += 1; // a resposta atrasada do pedido é cancelada e ignorada
      this.set({ phase: "error", target: s.target, code: "timeout", message: tooSlow(s.target), link: null });
      return;
    }
    if (!s.id) return;
    const id = s.id;
    try {
      const snap = await this.api.status(id);
      this.receive(snap);
    } catch {
      /* o evento ou a próxima consulta resolvem */
    }
  }
}
