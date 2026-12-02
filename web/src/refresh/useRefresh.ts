// Estado do "Atualizar tudo" na tela. O evento `refresh` chega pelo fluxo SSE do App, que fica fora da
// Biblioteca: um barramento simples liga os dois (como a prévia). Ao voltar para a Biblioteca, o estado
// atual vem de GET /api/refresh.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { apiMessage } from "../components/AudioOptions";
import {
  IDLE_REFRESH,
  type RefreshState,
  afterDownload,
  defaultDeselected,
  resultNote,
  selectedNames,
  toggleName,
} from "./logic";

const listeners = new Set<(state: RefreshState | null) => void>();
/** O App chama com o estado de cada evento; sem estado (null), quem escuta relê pelo GET (a conexão voltou). */
export const emitRefresh = (state: RefreshState | null) => listeners.forEach((fn) => fn(state));

export interface DownloadOutcome {
  note: string;
  problems: { name: string; text: string }[];
  /** começou pelo menos um download: oferecer o atalho para Downloads */
  started: number;
  needsConfirm: boolean;
}

export function useRefresh(local: boolean) {
  const [state, setState] = useState<RefreshState>(IDLE_REFRESH);
  const [deselected, setDeselected] = useState<Set<string>>(defaultDeselected);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "start" | "cancel" | "download">("");
  // quem está sendo lida de novo (Tentar de novo) enquanto o resto do resumo fica à vista
  const [retrying, setRetrying] = useState("");
  const [outcome, setOutcome] = useState<DownloadOutcome | null>(null);
  const [hidden, setHidden] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const deselectedRef = useRef(deselected);
  deselectedRef.current = deselected;

  // um estado mais novo do servidor nunca é trocado por um que chegou atrasado: o GET e o evento
  // trazem o corpo inteiro, então basta guardar o último que chegou
  const reload = useCallback(async () => {
    if (!local) return;
    try {
      setState(await api.refreshState());
    } catch {
      /* sem conexão: o próximo evento ou a próxima ida à Biblioteca relê */
    }
  }, [local]);

  useEffect(() => {
    if (!local) return;
    void reload();
    const on = (s: RefreshState | null) => (s ? setState(s) : void reload());
    listeners.add(on);
    return () => {
      listeners.delete(on);
    };
  }, [local, reload]);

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
      setState(await call());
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
      setState(await api.refreshRetry(name));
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
