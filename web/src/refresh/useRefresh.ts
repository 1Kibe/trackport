// Estado do "Atualizar tudo" na tela. O evento `refresh` chega pelo fluxo SSE do App, que fica fora da
// Biblioteca: um barramento simples liga os dois (como a prévia). Ao voltar para a Biblioteca, o estado
// atual vem de GET /api/refresh.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { apiMessage } from "../components/AudioOptions";
import {
  type DownloadOutcome,
  IDLE_REFRESH,
  type RefreshState,
  newerState,
  afterDownload,
  defaultDeselected,
  recallRefresh,
  rememberRefresh,
  resultNote,
  selectedNames,
  toggleName,
} from "./logic";

const listeners = new Set<(state: RefreshState | null) => void>();
/** O App chama com o estado de cada evento; sem estado (null), quem escuta relê pelo GET (a conexão voltou). */
export const emitRefresh = (state: RefreshState | null) => listeners.forEach((fn) => fn(state));

export type { DownloadOutcome };

export function useRefresh(local: boolean) {
  const [state, setState] = useState<RefreshState>(IDLE_REFRESH);
  // as marcas, o resultado e o resumo fechado ficam fora da Biblioteca: sair e voltar não os perde
  const [deselected, setDeselectedState] = useState<Set<string>>(() => recallRefresh().deselected);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "start" | "cancel" | "download">("");
  // quem está sendo lida de novo (Tentar de novo) enquanto o resto do resumo fica à vista
  const [retrying, setRetrying] = useState("");
  const [outcome, setOutcomeState] = useState<DownloadOutcome | null>(() => recallRefresh().outcome);
  const [hidden, setHiddenState] = useState(() => recallRefresh().hidden);
  const setDeselected = (value: Set<string> | ((d: Set<string>) => Set<string>)) => {
    const next = typeof value === "function" ? value(recallRefresh().deselected) : value;
    rememberRefresh({ ...recallRefresh(), deselected: next });
    setDeselectedState(next);
  };
  const setOutcome = (next: DownloadOutcome | null) => {
    rememberRefresh({ ...recallRefresh(), outcome: next });
    setOutcomeState(next);
  };
  const setHidden = (next: boolean) => {
    rememberRefresh({ ...recallRefresh(), hidden: next });
    setHiddenState(next);
  };
  const stateRef = useRef(state);
  stateRef.current = state;
  const deselectedRef = useRef(deselected);
  deselectedRef.current = deselected;

  // um estado mais novo do servidor nunca é trocado por um que chegou atrasado: cada um traz o `seq`
  // do servidor, e `newerState` descarta o de número menor
  const accept = useCallback((incoming: RefreshState) => setState((current) => newerState(current, incoming)), []);

  const reload = useCallback(async () => {
    if (!local) return;
    try {
      accept(await api.refreshState());
    } catch {
      /* sem conexão: o próximo evento ou a próxima ida à Biblioteca relê */
    }
  }, [local, accept]);

  useEffect(() => {
    if (!local) return;
    void reload();
    const on = (s: RefreshState | null) => (s ? accept(s) : void reload());
    listeners.add(on);
    return () => {
      listeners.delete(on);
    };
  }, [local, reload, accept]);

  useEffect(() => {
    if (state.state === "reading") {
      setHidden(false);
      setOutcome(null);
    } else {
      setRetrying("");
    }
  }, [state.state]);

  const run = async (what: "start" | "cancel", call: () => Promise<RefreshState>) => {
    setBusy(what);
    setError("");
    try {
      accept(await call());
      if (what === "start") {
        setDeselected(defaultDeselected());
        setOutcome(null);
        setHidden(false);
      }
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy("");
    }
  };

  const start = () => run("start", api.refreshStart);
  const cancel = () => run("cancel", api.refreshCancel);

  const retry = async (name: string) => {
    setRetrying(name);
    setError("");
    try {
      accept(await api.refreshRetry(name));
    } catch (e) {
      setRetrying("");
      setError(apiMessage(e));
    }
  };

  const toggle = (name: string) => setDeselected((d) => toggleName(d, name));

  const selected = selectedNames(state.playlists, deselected);

  const download = async () => {
    const names = selectedNames(stateRef.current.playlists, deselectedRef.current);
    if (!names.length) return;
    setBusy("download");
    setError("");
    setOutcome(null);
    try {
      const res = await api.refreshDownload(names);
      const out = afterDownload(stateRef.current.playlists, deselectedRef.current, res);
      setState((s) => ({ ...s, playlists: out.playlists }));
      setDeselected(out.deselected);
      setOutcome({ note: resultNote(out.started, out.changed.length), problems: out.problems, started: out.started, needsConfirm: out.needsConfirm });
      void reload(); // o servidor sabe quais agora estão atualizando
    } catch (e) {
      setError(apiMessage(e));
    } finally {
      setBusy("");
    }
  };

  const dismiss = () => {
    setHidden(true);
    setOutcome(null);
  };

  return {
    state,
    selected,
    deselected,
    toggle,
    error,
    busy,
    retrying,
    outcome,
    hidden,
    start,
    cancel,
    retry,
    download,
    dismiss,
    clearError: () => setError(""),
  };
}
