/**
 * Fluxo da atualização do app instalado, num só lugar: a linha de Configurações e o aviso flutuante
 * (components/UpdateToast.tsx) leem o mesmo estado, então só há uma instalação em andamento e um
 * único consultor do andamento. Sem React aqui, para testar sem janela.
 */
import { inProgress, parseStatus, parseUpdate, percent, type UpdateStatus, type Updater } from "./update";

/** Preferência "Avisar quando houver versão nova" (ligada por padrão). */
export const NOTICE_KEY = "trackport:update-notice";
/** Primeira busca automática: depois da partida, para não competir com ela. */
export const FIRST_CHECK_MS = 8_000;
/** Depois da primeira, a cada hora com o app aberto (a janela do Windows fica aberta atrás das outras o
 * dia todo, sem a página ficar escondida). */
export const CHECK_EVERY_MS = 60 * 60 * 1000;
/** Ao voltar para o app, procura de novo se a última busca foi há tanto ou mais. A versão sai aos poucos:
 * a release aparece com o instalador do Windows e o APK chega minutos depois. */
export const RECHECK_MS = 15 * 60 * 1000;
/** No Android o app nativo mostra o andamento: o aviso some depois disto. */
export const ANDROID_HIDE_MS = 8_000;
/** De quanto em quanto tempo se pergunta o andamento na janela do Windows. */
export const POLL_MS = 500;

export function loadNotice(): boolean {
  try {
    return localStorage.getItem(NOTICE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function saveNotice(on: boolean) {
  try {
    localStorage.setItem(NOTICE_KEY, on ? "1" : "0");
  } catch {
    /* sem armazenamento: vale até recarregar */
  }
}

export type UpdateFlowState =
  | { kind: "idle" | "checking" | "none" | "error" | "not-started" }
  | { kind: "found"; latest: string; install: boolean; url: string | null; command: string | null }
  | { kind: "progress"; status: UpdateStatus };

export interface UpdateSnapshot {
  state: UpdateFlowState;
  /** Versão que a pessoa dispensou neste uso do app (Depois ou ×). */
  dismissed: string | null;
  /** Android: a instalação foi pedida a esta versão e o app nativo cuida do resto. */
  started: string | null;
}

export interface UpdateFlow {
  subscribe(listener: () => void): () => void;
  get(): UpdateSnapshot;
  /** Busca pelo botão: mostra "procurando" e todo resultado. */
  check(): Promise<void>;
  install(): Promise<void>;
  dismiss(): void;
  /** Liga a busca automática (8 s depois, a cada hora e ao voltar para a página); devolve quem a desliga. */
  startAuto(page?: PageVisibility | null): () => void;
}

/** O que a busca automática usa da página (document): se está visível e o aviso de quando muda. */
export interface PageVisibility {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export function createUpdateFlow(getUpdater: () => Updater | null): UpdateFlow {
  let snap: UpdateSnapshot = { state: { kind: "idle" }, dismissed: null, started: null };
  const listeners = new Set<() => void>();
  let poller: ReturnType<typeof setInterval> | null = null;
  let installing = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  // quando a última busca começou (null: nenhuma ainda)
  let lastCheck: number | null = null;

  const set = (patch: Partial<UpdateSnapshot>) => {
    snap = { ...snap, ...patch };
    listeners.forEach((l) => l());
  };
  const setState = (state: UpdateFlowState) => set({ state });

  function stopPolling() {
    if (poller !== null) clearInterval(poller);
    poller = null;
  }

  // janela do Windows: acompanha o download até o instalador abrir
  function startPolling(ask: () => Promise<unknown>) {
    stopPolling();
    poller = setInterval(() => {
      ask()
        .then((value) => {
          // a pessoa fechou o aviso de uma falha sem versão, ou uma busca trocou o estado
          if (snap.state.kind !== "progress") return stopPolling();
          const status = parseStatus(value);
          if (!status) return;
          setState({ kind: "progress", status });
          if (!inProgress(status)) stopPolling();
        })
        .catch(() => {
          /* a janela está fechando para instalar */
        });
    }, POLL_MS);
  }

  async function runCheck(silent: boolean) {
    const u = getUpdater();
    if (!u) {
      if (!silent) setState({ kind: "error" });
      return;
    }
    // uma instalação em andamento não é trocada por uma busca
    if (snap.state.kind === "progress" && inProgress(snap.state.status)) return;
    lastCheck = Date.now();
    if (!silent) setState({ kind: "checking" });
    try {
      const res = parseUpdate(await u.check());
      if (!res) {
        if (!silent) setState({ kind: "error" });
      } else if (res.latest) {
        if (snap.state.kind === "progress" && inProgress(snap.state.status)) return;
        setState({ kind: "found", latest: res.latest, install: res.install, url: res.url, command: res.command });
      } else if (!silent) setState({ kind: "none" });
    } catch {
      if (!silent) setState({ kind: "error" });
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => snap,
    check: () => runCheck(false),
    async install() {
      const u = getUpdater();
      if (!u) return setState({ kind: "error" });
      if (installing) return;
      installing = true;
      try {
        const latest = snap.state.kind === "found" ? snap.state.latest : null;
        const started = await u.install();
        if (!u.status) {
          // Android: o app avisa que está baixando e abre o instalador
          set({ started: latest });
          if (hideTimer !== null) clearTimeout(hideTimer);
          hideTimer = setTimeout(() => set({ dismissed: latest }), ANDROID_HIDE_MS);
          return;
        }
        const status = parseStatus(await u.status());
        if (status && (started || inProgress(status))) {
          setState({ kind: "progress", status });
          if (inProgress(status)) startPolling(u.status);
        } else setState({ kind: "not-started" });
      } catch {
        setState({ kind: "not-started" });
      } finally {
        installing = false;
      }
    },
    dismiss() {
      const s = snap.state;
      const version = s.kind === "found" ? s.latest : s.kind === "progress" ? s.status.version : null;
      if (version) set({ dismissed: version });
      else if (s.kind === "not-started" || s.kind === "progress") {
        // falha sem versão: some até a próxima busca
        stopPolling();
        setState({ kind: "idle" });
      }
    },
    startAuto(page = typeof document === "undefined" ? null : document) {
      const first = setTimeout(() => void runCheck(true), FIRST_CHECK_MS);
      const every = setInterval(() => void runCheck(true), CHECK_EVERY_MS);
      // o app ficou aberto (no fundo, no celular) desde antes de a versão sair: procura ao voltar. Antes da
      // primeira busca não precisa, ela já vem
      const onVisible = () => {
        if (page?.visibilityState !== "visible" || lastCheck === null) return;
        if (Date.now() - lastCheck >= RECHECK_MS) void runCheck(true);
      };
      page?.addEventListener("visibilitychange", onVisible);
      return () => {
        clearTimeout(first);
        clearInterval(every);
        page?.removeEventListener("visibilitychange", onVisible);
      };
    },
  };
}

/** O que o aviso mostra; null: nada. */
export type ToastView =
  | { mode: "found"; version: string; url: string | null }
  /** pelo terminal: a linha que atualiza, para copiar */
  | { mode: "command"; version: string; url: string | null; command: string }
  | { mode: "downloading"; version: string; detail: string | null; percent: number | null }
  | { mode: "android"; version: string }
  | { mode: "waiting"; title: string; detail: string }
  | { mode: "installing"; version: string }
  | { mode: "failed" };

const MB = 1024 * 1024;
const mb = (bytes: number) => (bytes / MB).toFixed(1).replace(".", ",");

/** Frase de quantos downloads seguram a instalação (a janela não informa as músicas, só os downloads). */
export function waitingTitle(downloads: number): string {
  if (downloads <= 0) return "Esperando os downloads";
  return downloads === 1 ? "Esperando 1 download" : `Esperando ${downloads} downloads`;
}

export function toastView(snap: UpdateSnapshot, downloads = 0): ToastView | null {
  const { state } = snap;
  if (state.kind === "found") {
    if (snap.dismissed === state.latest) return null;
    if (!state.install) {
      // rodando pelo código (git, pip, Docker) não há linha para copiar: só Configurações mostra a versão
      return state.command ? { mode: "command", version: state.latest, url: state.url, command: state.command } : null;
    }
    if (snap.started === state.latest) return { mode: "android", version: state.latest };
    return { mode: "found", version: state.latest, url: state.url };
  }
  if (state.kind === "progress") {
    const { status } = state;
    if (status.version && snap.dismissed === status.version) return null;
    const version = status.version ?? "nova";
    if (status.state === "downloading") {
      const known = status.total > 0;
      return {
        mode: "downloading",
        version,
        detail: known ? `${mb(status.done)} de ${mb(status.total)} MB · ${percent(status)}%` : null,
        percent: known ? percent(status) : null,
      };
    }
    if (status.state === "waiting") return { mode: "waiting", title: waitingTitle(downloads), detail: "Instala quando os downloads terminarem" };
    if (status.state === "installing") return { mode: "installing", version };
    if (status.state === "failed") return { mode: "failed" };
    return null;
  }
  if (state.kind === "not-started") return { mode: "failed" };
  return null;
}
