// As preferências da interface (tema, fundo, volume, player, menu...) ficam no localStorage, que o
// navegador separa por endereço, porta incluída. Quando a porta muda, a janela abre com um
// armazenamento vazio e tudo volta ao padrão: no Android a porta muda a cada abertura do app, e no
// computador muda quando a 8765 está ocupada. O servidor guarda uma cópia (ui-prefs.json, na pasta de
// dados): ao abrir, ela volta para o localStorage antes de a interface ler qualquer coisa (boot.ts), e
// depois cada mudança vai para lá.

/** Mudam toda hora e só valem neste endereço: a música e a fila do player, e o contador que renova o
 * endereço do áudio depois de uma troca (o cache do navegador também é deste endereço). */
const LOCAL_ONLY = new Set(["trackport:session", "trackport:audio-versions"]);
/** O mesmo formato de chave que o servidor aceita (uiprefs.py). */
const KEY = /^trackport[-.:][A-Za-z0-9._:-]{1,64}$/;
/** O maior valor que o servidor guarda; um valor maior fica só aqui. */
export const MAX_VALUE = 8 * 1024;
/** Espera depois da última mudança: arrastar o volume vira um pedido só. */
export const FLUSH_MS = 800;
const RESTORE_TIMEOUT_MS = 2000;
const ROUTE = "/api/ui-prefs";

export type Changes = Record<string, string | null>;
type Saved = Record<string, string>;

/** O pedaço do localStorage que a sincronia usa (os testes passam um de mentira). */
export interface KeyStore {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const isSynced = (key: string) => KEY.test(key) && !LOCAL_ONLY.has(key);

function parseSaved(body: unknown): Saved | null {
  const prefs = (body as { prefs?: unknown } | null)?.prefs;
  if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) return null;
  const saved: Saved = {};
  for (const [key, value] of Object.entries(prefs)) if (typeof value === "string") saved[key] = value;
  return saved;
}

/**
 * Põe no localStorage o que o servidor guardou. O servidor vale mais: ele tem a última mudança, feita
 * em qualquer porta. Devolve as preferências que só existem aqui (na primeira abertura com esta
 * versão, todas) para subirem ao servidor; ou null se o servidor não guarda preferências (aberto de
 * outro aparelho, ou um servidor antigo), e então nada é sincronizado.
 */
export function restore(storage: KeyStore, saved: Saved | null): Changes | null {
  if (saved === null) return null;
  for (const [key, value] of Object.entries(saved)) {
    if (isSynced(key) && storage.getItem(key) !== value) storage.setItem(key, value);
  }
  const onlyHere: Changes = {};
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null && isSynced(key) && !(key in saved)) onlyHere[key] = storage.getItem(key);
  }
  return onlyHere;
}

type Send = (changes: Changes, keepalive: boolean) => Promise<boolean>;
interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}
const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Junta as mudanças e manda ao servidor uma de cada vez, sempre com o valor de agora. */
export function createSync(storage: Pick<KeyStore, "getItem">, send: Send, timers: Timers = realTimers) {
  const pending = new Set<string>();
  let timer: unknown = null;
  let queue = Promise.resolve();

  function flush(keepalive: boolean): Promise<void> {
    if (timer !== null) timers.clear(timer);
    timer = null;
    // em fila: dois pedidos ao mesmo tempo poderiam chegar fora de ordem e deixar o valor velho
    queue = queue.then(async () => {
      if (pending.size === 0) return;
      const keys = [...pending];
      pending.clear();
      const changes: Changes = {};
      for (const key of keys) {
        const value = storage.getItem(key);
        // grande demais para o servidor: fica só aqui, e a cópia antiga de lá sai
        changes[key] = value !== null && value.length > MAX_VALUE ? null : value;
      }
      // sem resposta (servidor fechando, por exemplo): vai junto com a próxima mudança
      if (!(await send(changes, keepalive))) for (const key of keys) pending.add(key);
    });
    return queue;
  }

  function changed(key: string) {
    if (!isSynced(key)) return;
    pending.add(key);
    if (timer === null) timer = timers.set(() => void flush(false), FLUSH_MS);
  }

  return { changed, flush };
}

/**
 * Avisa de cada gravação no localStorage. Troca setItem e removeItem no protótipo, e só reage ao
 * `storage` dado: assim nenhuma parte da interface precisa lembrar de avisar, inclusive as que ainda
 * vão existir.
 */
export function watchWrites(storage: Storage, onChange: (key: string) => void) {
  const proto = Object.getPrototypeOf(storage) as Storage;
  const { setItem, removeItem } = proto;
  proto.setItem = function (this: Storage, key: string, value: string) {
    setItem.call(this, key, value);
    if (this === storage) onChange(String(key));
  };
  proto.removeItem = function (this: Storage, key: string) {
    removeItem.call(this, key);
    if (this === storage) onChange(String(key));
  };
}

async function loadSaved(): Promise<Saved | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), RESTORE_TIMEOUT_MS);
  try {
    const res = await fetch(ROUTE, { cache: "no-store", signal: abort.signal });
    return res.ok ? parseSaved(await res.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function sendChanges(changes: Changes, keepalive: boolean): Promise<boolean> {
  try {
    const res = await fetch(ROUTE, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes }),
      keepalive,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Antes da interface: traz as preferências do servidor e passa a mandar cada mudança para lá. */
export async function startPrefsSync(): Promise<void> {
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return; // armazenamento bloqueado: nada a restaurar nem a guardar
  }
  let onlyHere: Changes | null;
  try {
    onlyHere = restore(storage, await loadSaved());
  } catch {
    return; // localStorage cheio ou recusando gravar: a interface abre com o que já tinha
  }
  if (onlyHere === null) return;
  const sync = createSync(storage, sendChanges);
  watchWrites(storage, sync.changed);
  for (const key of Object.keys(onlyHere)) sync.changed(key);
  // janela indo para o fundo ou fechando: manda já o que falta, sem esperar a pausa
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void sync.flush(true);
  });
  window.addEventListener("pagehide", () => void sync.flush(true));
}
