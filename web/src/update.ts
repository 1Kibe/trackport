/**
 * Atualização do app instalado: no Android pela ponte da casca (window.TrackPortAndroid), no app do
 * Windows pela ponte da janela (window.pywebview.api). As duas respondem a busca no mesmo formato.
 * No navegador não há atualização por aqui.
 */
import { bridge as androidBridge } from "./android";

/** Resposta da busca: versão mais nova (ou null se já está em dia), a página dela e se dá para instalar. */
export interface UpdateFound {
  latest: string | null;
  url: string | null;
  install: boolean;
}

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
// só a página de uma release do próprio TrackPort vira link
const PAGE = /^https:\/\/github\.com\/1Kibe\/trackport\/releases\/tag\/v\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export function parseUpdate(json: string): UpdateFound | null {
  try {
    const data = JSON.parse(json) as { latest?: unknown; url?: unknown; install?: unknown };
    if (data.latest === null) return { latest: null, url: null, install: false };
    if (typeof data.latest !== "string" || !VERSION.test(data.latest)) return null;
    const url = typeof data.url === "string" && PAGE.test(data.url) ? data.url : null;
    // o APK não manda "install": lá sempre dá para instalar
    return { latest: data.latest, url, install: data.install !== false };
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

export function updater(android: boolean, desktop: boolean): Updater | null {
  if (android) {
    const b = androidBridge();
    if (!b) return null;
    return {
      check: async () => b.checkUpdate(),
      install: async () => {
        b.installUpdate();
        return true;
      },
      status: null,
    };
  }
  if (!desktop || typeof window === "undefined") return null;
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
