import { useEffect, useId, useState } from "react";
import { ANDROID } from "../android";
import { api } from "../api";
import { useEconomy } from "../economy";
import { EQ_PRESETS, usePlayer } from "../player";
import { ActiveMark, useMarkSpot } from "./ActiveMark";
import { EqGraph } from "./EqGraph";
import type { LoudnessStatus } from "../types";
import { Icon } from "./Icon";
import { usePhone } from "./phone";
import { SettingGroup } from "./SettingGroup";

function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="setting-row">
      <label htmlFor={id} className="setting-text">
        <span>{label}</span>
        <span className="small faint">{hint}</span>
      </label>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </div>
  );
}

function Slider({ label, value, min, max, step, unit, disabled, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; disabled?: boolean; onChange: (v: number) => void }) {
  const id = useId();
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div className="setting-slider">
      <label htmlFor={id} className="small muted">
        {label}
      </label>
      <input
        id={id}
        type="range"
        className="player-range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        style={{ "--fill": `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="num small faint">
        {value > 0 && unit === "dB" ? "+" : ""}
        {value}
        {unit}
      </span>
    </div>
  );
}

/** Volume igualado das músicas antigas: o ffmpeg mede cada uma uma vez (fica na tag). */
export function LoudnessScan({ local }: { local: boolean }) {
  const [status, setStatus] = useState<LoudnessStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const s = await api.loudness();
        if (!alive) return;
        setStatus(s);
        if (s.running) timer = window.setTimeout(poll, 1000);
      } catch {
        /* rota indisponível: o botão continua */
      }
    };
    void poll();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [status?.running]);

  if (!local || ANDROID) return null; // no celular a medição ainda não existe: ela troca o arquivo da música
  const start = async () => {
    setError("");
    try {
      setStatus(await api.analyzeLoudness());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui medir.");
    }
  };
  return (
    <div className="setting-row">
      <div className="setting-text">
        <span>Medir as músicas que já estavam na pasta</span>
        <span className="small faint">
          {status?.running
            ? `Medindo ${status.done} de ${status.total}…`
            : status && status.total > 0
              ? `Pronto: ${status.done} medidas.`
              : "As novas já são medidas no download. Leva alguns segundos por música."}
        </span>
        {error && <span className="small tone-danger">{error}</span>}
      </div>
      <button type="button" className="btn-ghost small-btn" disabled={status?.running} onClick={start}>
        {status?.running ? <Icon name="loader" size={14} className="spin" /> : null} Medir
      </button>
    </div>
  );
}

/**
 * Configurações > Player: volume igualado, crossfade, equalizador e a seda que reage à música. No celular
 * é uma coluna só; no desktop os mesmos controles ficam em dois grupos de tinta (Som e Fundo).
 */
export function PlayerSettings({ local }: { local: boolean }) {
  const p = usePlayer();
  const s = p.settings;
  const spot = useMarkSpot(s.eqPreset in EQ_PRESETS ? s.eqPreset : null); // mexer no gráfico ("manual") deixa sem escolha
  const off = !p.webAudio;
  const phone = usePhone();
  const [saving] = useEconomy();

  const note = off && (
    <p className="note small">
      <Icon name="alert" size={14} /> No iPhone e no iPad o som vai direto, sem equalizador, crossfade nem volume igualado: o
      Safari pararia a música com a tela bloqueada.
    </p>
  );
  const sound = (
    <>
      <Toggle
        label="Volume igualado"
        hint="Nenhuma música fica muito mais alta ou mais baixa que as outras."
        checked={s.normalize}
        disabled={off}
        onChange={(v) => p.setSettings({ normalize: v })}
      />
      <LoudnessScan local={local} />
      <div className="setting-block">
        <div className="setting-text">
          <span>Transição entre músicas</span>
          <span className="small faint">{s.crossfade ? `Crossfade de ${s.crossfade} s.` : "Sem pausa entre as faixas, sem crossfade."}</span>
        </div>
        <Slider label="Crossfade" value={s.crossfade} min={0} max={12} step={1} unit=" s" disabled={off} onChange={(v) => p.setSettings({ crossfade: v })} />
      </div>
      <div className="setting-block">
        <div className="setting-text">
          <span>Equalizador</span>
          <span className="small faint">Ajusta o som na hora, sem mexer nos arquivos.</span>
        </div>
        <div className="eq-presets" role="radiogroup" aria-label="Modos do equalizador">
          {Object.entries(EQ_PRESETS).map(([key, preset]) => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={s.eqPreset === key}
              className="menu-chip"
              disabled={off}
              onClick={() => p.setSettings({ eqPreset: key, eq: preset.eq })}
            >
              <ActiveMark on={spot.key === key} spot={spot} layoutId="eq-preset-active" className="seg-active" radius={10} />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
        <EqGraph value={s.eq} disabled={off} onChange={(eq) => p.setSettings({ eq, eqPreset: "manual" })} />
      </div>
    </>
  );
  // no modo economia a seda fica parada: o interruptor aparece desligado, e a escolha volta quando ele sair
  const reactive = (
    <Toggle
      label="Fundo reage à música"
      hint={saving ? "Desligado no modo economia (Ajustes > Geral)." : "A seda corre mais rápido no grave. Desligado com movimento reduzido."}
      checked={s.reactive && !saving}
      disabled={off || saving}
      onChange={(v) => p.setSettings({ reactive: v })}
    />
  );

  return phone ? (
    <section className="settings-section player-settings">
      <h2>Player</h2>
      {note}
      {sound}
      {reactive}
    </section>
  ) : (
    <section className="settings-section player-settings">
      {note}
      <SettingGroup title="Som">{sound}</SettingGroup>
      <SettingGroup title="Fundo">{reactive}</SettingGroup>
    </section>
  );
}
