/**
 * Atualização do app instalado: no Android pela ponte da casca (window.TrackPortAndroid), no app do
 * Windows pela ponte da janela (window.pywebview.api). Pelo terminal (interface no navegador), o
 * servidor só procura (GET /api/update) e diz a linha que atualiza: o navegador não instala nada. As
 * três respondem a busca no mesmo formato.
 */
import { type AndroidBridge, bridge as androidBridge } from "./android";

/** Resposta da busca: versão mais nova (ou null se já está em dia), a página dela, se dá para instalar e,
 * pelo terminal, a linha que atualiza. */
export interface UpdateFound {
  latest: string | null;
  url: string | null;
  install: boolean;
  command: string | null;
}

/** As linhas da instalação de uma linha (README e site). Só estas aparecem para copiar: o que a pessoa
 * cola no terminal nunca é um texto qualquer vindo de uma resposta. */
export const INSTALL_COMMANDS: readonly string[] = [
  "irm https://1kibe.github.io/trackport/instalar.ps1 | iex",
  "curl -fsSL https://1kibe.github.io/trackport/instalar.sh | sh",
];

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// só a página de uma release do próprio TrackPort vira link
const PAGE = /^https:\/\/github\.com\/1Kibe\/trackport\/releases\/tag\/v\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export function parseUpdate(json: string): UpdateFound | null {
  try {
    const data = JSON.parse(json) as { latest?: unknown; url?: unknown; install?: unknown; command?: unknown };
    if (data.latest === null) return { latest: null, url: null, install: false, command: null };
    if (typeof data.latest !== "string" || !VERSION.test(data.latest)) return null;
    const url = typeof data.url === "string" && PAGE.test(data.url) ? data.url : null;
    const command = typeof data.command === "string" && INSTALL_COMMANDS.includes(data.command) ? data.command : null;
    // o APK não manda "install": lá sempre dá para instalar
    return { latest: data.latest, url, install: data.install !== false, command };
  } catch {
    return null;
  }
}

export type UpdateState = "idle" | "downloading" | "waiting" | "installing" | "failed";

/** Andamento da atualização na janela do Windows (update_status). */
export interface UpdateStatus {
  state: UpdateState;
  version: string | null;
  done: number;
  total: number;
}

const STATES: readonly UpdateState[] = ["idle", "downloading", "waiting", "installing", "failed"];

export function parseStatus(value: unknown): UpdateStatus | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!STATES.includes(v.state as UpdateState)) return null;
  const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);
  return {
    state: v.state as UpdateState,
    version: typeof v.version === "string" && VERSION.test(v.version) ? v.version : null,
    done: count(v.done),
    total: count(v.total),
  };
}

/** Quanto já baixou, de 0 a 100. */
export function percent(s: UpdateStatus): number {
  return s.total > 0 ? Math.min(100, Math.floor((s.done / s.total) * 100)) : 0;
}

/** Ainda andando: a interface continua perguntando. */
export function inProgress(s: UpdateStatus): boolean {
  return s.state === "downloading" || s.state === "waiting" || s.state === "installing";
}

export interface Updater {
  check(): Promise<string>;
  /** false: não começou. No Android sempre true: quem mostra o andamento é o próprio app. */
  install(): Promise<boolean>;
  /** Só na janela do Windows; no Android, null. */
  status: (() => Promise<unknown>) | null;
}

interface DesktopUpdateApi {
  check_update?: () => Promise<string>;
  install_update?: () => Promise<boolean>;
  update_status?: () => Promise<unknown>;
}

/** Pelo terminal: o servidor procura no GitHub e devolve o mesmo formato das pontes. Não instala. */
const terminalUpdater: Updater = {
  check: async () => {
    const res = await fetch("/api/update", { cache: "no-store" });
    if (!res.ok) throw new Error(`busca de versão: ${res.status}`);
    return res.text();
  },
  install: async () => false,
  status: null,
};

/** O app avisa a página que a resposta da busca de versão está pronta (MainActivity.UPDATE_SCRIPT). */
export const UPDATE_EVENT = "trackport-update";
/** Quanto a interface espera a resposta do app. A busca dele desiste em 8 s; sem resposta, fica como "não deu". */
export const ANDROID_CHECK_MS = 20_000;

let androidPending: Promise<string> | null = null;

/**
 * A busca de versão pelo app Android, sem travar a página. A chamada antiga (`checkUpdate`) segurava a
 * interface inteira até a resposta: com a internet lenta, até 8 s sem trocar de faixa, sem tocar e sem
 * responder aos toques. Agora o app procura numa thread dele e avisa com um evento; a página lê a
 * resposta pela ponte. Uma busca por vez: quem pede no meio recebe a mesma resposta.
 */
export function checkWithoutBlocking(b: AndroidBridge, page: EventTarget, waitMs = ANDROID_CHECK_MS): Promise<string> {
  const start = b.startUpdateCheck;
  const take = b.takeUpdateAnswer;
  // app antigo, sem a busca em segundo plano: o jeito de antes
  if (!start || !take) return Promise.resolve().then(() => b.checkUpdate());
  if (androidPending) return androidPending;
  let resolve: (answer: string) => void = () => {};
  const pending = new Promise<string>((r) => (resolve = r));
  androidPending = pending;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const done = (answer: string) => {
    if (timer !== null) clearTimeout(timer);
    page.removeEventListener(UPDATE_EVENT, onReady);
    if (androidPending === pending) androidPending = null;
    resolve(answer);
  };
  const onReady = () => {
    let answer = "";
    try {
      answer = take.call(b);
    } catch {
      /* ponte com problema: conta como busca que não deu */
    }
    done(answer);
  };
  page.addEventListener(UPDATE_EVENT, onReady);
  timer = setTimeout(() => done(""), waitMs);
  try {
    start.call(b);
  } catch {
    done("");
  }
  return pending;
}

export function updater(android: boolean, desktop: boolean): Updater | null {
  if (android) {
    const b = androidBridge();
    if (!b) return null;
    return {
      check: () => checkWithoutBlocking(b, window),
      install: async () => {
        b.installUpdate();
        return true;
      },
      status: null,
    };
  }
  if (typeof window === "undefined") return null;
  if (!desktop) return terminalUpdater;
  // a ponte do pywebview chega depois do carregamento: lida na hora do clique
  const api = (window as { pywebview?: { api?: DesktopUpdateApi } }).pywebview?.api;
  if (!api?.check_update || !api.install_update || !api.update_status) return null;
  const a = api as Required<DesktopUpdateApi>;
  return { check: () => a.check_update(), install: () => a.install_update(), status: () => a.update_status() };
}

/** Página da versão no GitHub (o botão Novidades de Ajustes). */
export function releaseUrl(version: string): string {
  return `https://github.com/1Kibe/trackport/releases/tag/v${version}`;
}
