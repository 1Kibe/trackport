// Configurações > Cores do fundo > Fundo conforme a música. Muda na hora, como as cores.
import { AnimatePresence, motion } from "motion/react";
import { useId, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { usePhone } from "../components/phone";
import { Collapse } from "../motion/Collapse";
import { DETAIL, pop } from "../motion/presence";
import { useEconomy } from "../economy";
import { CoverColors, useCoverPalette } from "./CoverColors";
import { type MusicMode, musicBackground } from "./music";

const OPTIONS: readonly { id: MusicMode; name: string; hint: string }[] = [
  { id: "off", name: "Desligado", hint: "A seda de sempre, com as cores escolhidas." },
  { id: "palette", name: "Cores da capa", hint: "A seda ganha as cores da capa da música." },
  { id: "cover", name: "Capa na seda", hint: "A capa aparece nas dobras da seda." },
];

export function MusicBackground() {
  const prefs = useSyncExternalStore(musicBackground.subscribe, musicBackground.get, musicBackground.get);
  const group = useId();
  const slider = useId();
  const percent = Math.round(prefs.intensity * 100);
  const phone = usePhone();
  const palette = useCoverPalette(phone);
  const [saving] = useEconomy();

  return (
    <section className={`settings-section music-bg${phone ? " soft-card" : ""}`} aria-labelledby={`${group}-title`}>
      <div>
        <h2 id={`${group}-title`}>Fundo conforme a música</h2>
        <p className="faint small">
          O fundo do app inteiro acompanha a música aberta no player; sem música, fica o da última que tocou. Com isto ligado, as cores
          abaixo não valem e a seda fica a do tema escuro; no claro, só os painéis ficam claros.
        </p>
        {saving && (
          <p className="note small">
            <Icon name="leaf" size={14} /> Com o modo economia ligado (Ajustes &gt; Geral), o fundo fica parado nas cores do tema e não acompanha a música.
          </p>
        )}
      </div>
      <fieldset className="bg-options music-options">
        <legend className="sr-only">Fundo conforme a música</legend>
        {OPTIONS.map((o) => (
          <label key={o.id} className="bg-option">
            <input
              type="radio"
              className="bg-radio"
              name={group}
              value={o.id}
              checked={prefs.mode === o.id}
              onChange={() => musicBackground.setMode(o.id)}
            />
            <span className="bg-card">
              <span className="bg-name">{o.name}</span>
              <span className="faint small">{o.hint}</span>
              <AnimatePresence initial={false}>
                {prefs.mode === o.id && (
                  <motion.span key="check" className="bg-check" {...pop(DETAIL, 0.6)}>
                    <Icon name="check" size={14} />
                  </motion.span>
                )}
              </AnimatePresence>
            </span>
          </label>
        ))}
      </fieldset>
      <CoverColors palette={palette} />
      <AnimatePresence initial={false}>
        {prefs.mode === "cover" && (
          <Collapse key="intensity">
            <div className="setting-slider">
              <label htmlFor={slider} className="small muted">
                Intensidade da capa
              </label>
              <input
                id={slider}
                type="range"
                className="player-range"
                min={0}
                max={100}
                step={1}
                value={percent}
                style={{ "--fill": `${percent}%` } as React.CSSProperties}
                onChange={(e) => musicBackground.setIntensity(Number(e.target.value) / 100)}
              />
              <span className="num small faint">{percent}%</span>
            </div>
          </Collapse>
        )}
      </AnimatePresence>
    </section>
  );
}
