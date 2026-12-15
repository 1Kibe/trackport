// Ajustes > Personalização > Fundo: a seda com as cores escolhidas, com as cores da capa ou com a capa. Cada opção
// abre só o que vale nela: as combinações de cores na primeira, as cores tiradas da capa na segunda e a intensidade
// na terceira. Muda na hora, sem botão de salvar.
import { AnimatePresence } from "motion/react";
import { useId, useSyncExternalStore } from "react";
import { ColorRow, Warning } from "../background/BackgroundColors";
import { rgbToHex } from "../background/color";
import { useCoverPalette } from "../background/CoverColors";
import { type MusicMode, musicBackground } from "../background/music";
import { type ChoiceId, PRESETS, resolve } from "../background/palette";
import { readingRisk } from "../background/readability";
import { background } from "../background/store";
import { Icon } from "../components/Icon";
import { Toggle } from "../components/PlayerSettings";
import { usePhone } from "../components/phone";
import { useEconomy } from "../economy";
import { Collapse } from "../motion/Collapse";
import { usePlayer } from "../player";
import type { Theme } from "../theme";
import { BackdropIcon, type BackdropIconName } from "./BackdropIcon";
import { Choice } from "./Choice";
import "./look.css";

const MODES: readonly { id: MusicMode; name: string; icon: BackdropIconName }[] = [
  { id: "off", name: "Só a seda", icon: "silk" },
  { id: "palette", name: "Cores da capa", icon: "colors" },
  { id: "cover", name: "Capa na seda", icon: "cover" },
];
const LAST = "Sem música aberta, fica a da última que tocou.";
const HINTS: Record<Exclude<MusicMode, "off">, string> = {
  palette: `A seda ganha as cores da capa da música. ${LAST}`,
  cover: `A capa da música aparece nas dobras da seda. ${LAST}`,
};

export function BackdropLook({ theme }: { theme: Theme }) {
  const { mode, intensity } = useSyncExternalStore(musicBackground.subscribe, musicBackground.get, musicBackground.get);
  const pref = useSyncExternalStore(background.subscribe, background.get, background.get)[theme];
  const group = useId();
  const phone = usePhone();
  const [saving] = useEconomy();
  const player = usePlayer();
  const still = saving || !player.webAudio;
  const cover = useCoverPalette(mode === "palette");
  const current = resolve(pref, theme);
  const percent = Math.round(intensity * 100);
  const name = theme === "dark" ? "escuro" : "claro";
  const choices: { id: ChoiceId; name: string; colors: readonly string[] }[] = [
    ...PRESETS.map((p) => ({ id: p.id, name: p.name, colors: p.hex[theme] })),
    { id: "custom", name: "Personalizada", colors: pref.custom ?? current.hex },
  ];

  return (
    <section className={`settings-section look-card${phone ? " soft-card" : ""}`} aria-labelledby={`${group}-title`}>
      <div>
        <h2 id={`${group}-title`}>Fundo</h2>
        <p className="faint small">A seda atrás do app inteiro. Pode acompanhar a capa da música.</p>
        {saving && (
          <p className="note small">
            <Icon name="leaf" size={14} /> Com o modo economia ligado (Ajustes &gt; Geral), o fundo fica parado nas cores do tema.
          </p>
        )}
      </div>
      <fieldset className="look-tiles">
        <legend className="sr-only">Fundo do app</legend>
        {MODES.map((m) => (
          <Choice
            key={m.id}
            group={`${group}-mode`}
            value={m.id}
            on={mode === m.id}
            mark="look-backdrop-active"
            radius={15}
            className="look-tile"
            onPick={() => musicBackground.setMode(m.id)}
          >
            <BackdropIcon name={m.icon} />
            <span className="look-name">{m.name}</span>
          </Choice>
        ))}
      </fieldset>
      <div className="look-more">
        <AnimatePresence initial={false}>
          {mode === "off" && (
            <Collapse key="colors">
              <div className="look-colors">
                <fieldset className="look-palettes">
                  <legend className="sr-only">Cores da seda no tema {name}</legend>
                  {choices.map((c) => (
                    <Choice
                      key={c.id}
                      group={`${group}-colors`}
                      value={c.id}
                      on={pref.choice === c.id}
                      mark="look-palette-active"
                      radius={11}
                      className={`look-palette${c.id === "custom" ? " is-custom" : ""}`}
                      onPick={() => background.select(theme, c.id)}
                    >
                      <span className="look-strip" aria-hidden="true">
                        {c.colors.map((color, i) => (
                          <i key={i} style={{ background: color }} />
                        ))}
                      </span>
                      <span className="look-name">{c.name}</span>
                    </Choice>
                  ))}
                </fieldset>
                <AnimatePresence initial={false}>
                  {pref.choice === "custom" && (
                    <Collapse key="custom">
                      <div className="bg-custom" role="group" aria-label="Cores da Personalizada">
                        {current.hex.map((code, i) => (
                          <ColorRow key={`${theme}-${i}`} theme={theme} index={i} code={code} />
                        ))}
                      </div>
                    </Collapse>
                  )}
                </AnimatePresence>
                <Warning risk={readingRisk(current, theme)} />
              </div>
            </Collapse>
          )}
          {mode === "palette" && cover && cover.length > 0 && (
            <Collapse key="cover-colors">
              <div className="look-cover" role="img" aria-label="Cores tiradas da capa">
                {cover.map((c, i) => (
                  <i key={i} style={{ background: rgbToHex(c) }} />
                ))}
              </div>
            </Collapse>
          )}
          {mode === "cover" && (
            <Collapse key="intensity">
              <div className="look-slider">
                <label htmlFor={`${group}-intensity`} className="look-name">
                  Intensidade
                </label>
                <input
                  id={`${group}-intensity`}
                  type="range"
                  className="player-range"
                  min={0}
                  max={100}
                  step={1}
                  value={percent}
                  style={{ "--fill": `${percent}%` } as React.CSSProperties}
                  onChange={(e) => musicBackground.setIntensity(Number(e.target.value) / 100)}
                />
                <span className="num small muted">{percent}%</span>
              </div>
            </Collapse>
          )}
        </AnimatePresence>
        <p className="look-hint small muted" aria-live="polite">
          {mode === "off" ? `As cores do tema ${name}. Cada tema guarda as suas neste aparelho.` : HINTS[mode]}
          {mode !== "off" && theme === "light" && " No tema claro, só os painéis ficam claros."}
        </p>
      </div>
      {/* vale para as três opções; no modo economia a seda fica parada e a escolha volta quando ele sair */}
      <div className="look-react">
        <Toggle
          label="Reage à música"
          hint={saving ? "Desligado no modo economia (Ajustes > Geral)." : "A seda corre mais rápido no grave. Desligado com movimento reduzido."}
          checked={player.settings.reactive && !saving}
          disabled={still}
          onChange={(v) => player.setSettings({ reactive: v })}
        />
      </div>
    </section>
  );
}
