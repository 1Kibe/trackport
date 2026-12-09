import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { api } from "../api";
import { ANDROID } from "../android";
import { usePhone } from "./phone";
import type { Settings } from "../types";
import { Icon } from "./Icon";

/** Caminho que só quebra de linha depois das barras (e no meio de uma parte só se ela sozinha não couber). */
export function PathText({ path, backslash = false }: { path: string; backslash?: boolean }) {
  // `backslash`: caminho do Windows; a barra invertida também é ponto de quebra
  if (backslash) {
    const pieces = path.match(/[^\\/]+[\\/]?|[\\/]/g) ?? [];
    return (
      <>
        {pieces.map((piece, i) => (
          <span key={i}>
            {piece}
            {i < pieces.length - 1 && <wbr />}
          </span>
        ))}
      </>
    );
  }
  const parts = path.split("/");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              /<wbr />
            </>
          )}
        </span>
      ))}
    </>
  );
}

/**
 * Pasta das músicas: caminho digitado ou escolhido no seletor de pastas do sistema (aberto
 * pelo TrackPort neste computador). O servidor valida, cria a pasta e guarda a escolha.
 */
export function FolderSetting({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const [path, setPath] = useState(settings.output_dir);
  const [busy, setBusy] = useState<"" | "save" | "pick" | "reset">("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const phone = usePhone();

  useEffect(() => setPath(settings.output_dir), [settings.output_dir]);

  const apply = async (kind: "save" | "reset", value: string | null) => {
    setBusy(kind);
    setError("");
    try {
      const next = await api.setOutputDir(value);
      onChange(next);
      setPath(next.output_dir);
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1800);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui usar essa pasta.");
    } finally {
      setBusy("");
    }
  };

  const pick = async () => {
    setBusy("pick");
    setError("");
    try {
      const { path: chosen } = await api.pickFolder();
      if (chosen) {
        setPath(chosen);
        setBusy("");
        await apply("save", chosen);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui abrir o seletor de pastas.");
    } finally {
      setBusy("");
    }
  };

  const isDefault = settings.output_dir === settings.default_output_dir;
  const dirty = path.trim() !== settings.output_dir;

  if (!settings.output_editable) {
    return (
      <div className="folder-setting">
        <div className="kv">
          <span className="muted">Pasta das músicas</span>
          <span className="num">
            <PathText path={settings.output_dir} backslash={phone} />
          </span>
        </div>
        <p className="faint small">
          {ANDROID
            ? "No celular, a pasta das músicas é fixa. Cada faixa fica uma vez em Todas as músicas, e cada playlist ganha um arquivo .m3u8, que os players de música abrem."
            : settings.output_locked
              ? "Definida pelo comando (-o). Para escolher aqui, inicie o TrackPort sem -o."
              : "Para mudar, abra o TrackPort no computador onde ele está rodando."}
        </p>
      </div>
    );
  }

  return (
    <form
      className="folder-setting"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) apply("save", path.trim());
      }}
    >
      <label className="field">
        <span className="small muted">Pasta das músicas</span>
        <span className="folder-row">
          <input
            className="field-input num"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            aria-describedby="folder-help"
          />
          {settings.can_pick_folder && !ANDROID && (
            <button type="button" className="btn-ghost" disabled={!!busy} onClick={pick}>
              {busy === "pick" ? <Icon name="loader" size={16} className="spin" /> : <Icon name="folder" size={16} />}
              {busy === "pick" ? "Escolhendo…" : "Escolher…"}
            </button>
          )}
        </span>
      </label>
      <p id="folder-help" className="faint small">
        Cada faixa fica uma vez em <span className="num">Todas as músicas</span> e cada playlist ganha uma pasta
        com links para elas, sem ocupar espaço de novo. {busy === "pick" && "A janela para escolher a pasta abriu no seu computador."}
      </p>
      <div className="form-actions">
        <motion.button type="submit" className="btn-primary compact" disabled={!dirty || !!busy} whileTap={{ scale: 0.97 }}>
          {busy === "save" ? <Icon name="loader" size={16} className="spin" /> : <Icon name="check" size={16} />}
          {saved ? "Salvo" : "Salvar pasta"}
        </motion.button>
        {!isDefault && (
          <button type="button" className="btn-ghost" disabled={!!busy} onClick={() => apply("reset", null)}>
            Voltar para o padrão
          </button>
        )}
        {isDefault && <span className="faint small">Padrão: Músicas/TrackPort</span>}
      </div>
      {error && (
        <p className="tone-danger small" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </form>
  );
}
