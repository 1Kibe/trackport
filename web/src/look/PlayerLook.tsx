// Ajustes > Personalização > Player: o que gira na tela Tocando agora. Muda na hora, como o fundo. Só
// aparece o que este app já desenha (AVAILABLE em look.ts).
import { AnimatePresence } from "motion/react";
import { useId } from "react";
import { Icon } from "../components/Icon";
import { usePhone } from "../components/phone";
import { useEconomy } from "../economy";
import { Collapse } from "../motion/Collapse";
import { Choice } from "./Choice";
import { AVAILABLE, type CdForm, type Drawing, drawingOf, type Look, lookStore, type PlayerId, type TapeStyle, useLook } from "./look";
import { PlayerIcon, type PlayerIconName } from "./PlayerIcon";
import "./look.css";

const PLAYERS: readonly { id: PlayerId; name: string }[] = [
  { id: "cd", name: "CD" },
  { id: "vinyl", name: "Vinil" },
  { id: "tape", name: "Fita cassete" },
];
const CD_FORMS: readonly { id: CdForm; name: string; icon: PlayerIconName; hint: string }[] = [
  { id: "loose", name: "Só o CD", icon: "cd", hint: "O disco solto girando sobre a seda, com a capa impressa na prata." },
  {
    id: "player",
    name: "CD player",
    icon: "cdPlayer",
    hint: "O disco dentro de um CD player de plástico na cor da capa. As teclas do aparelho funcionam.",
  },
];
const TAPES: readonly { id: TapeStyle; name: string; hint: string }[] = [
  { id: "auto", name: "Automático", hint: "A capa escolhe o estilo. A mesma música fica sempre com a mesma fita." },
  { id: "crystal", name: "Cristal", hint: "Plástico transparente e etiqueta escrita à mão." },
  { id: "smoke", name: "Fumê", hint: "Plástico escuro, com as letras na cor da capa." },
  { id: "neon", name: "Neon", hint: "As cores mais fortes da capa na fita e na etiqueta." },
  { id: "homemade", name: "Gravada em casa", hint: "Etiqueta de papel preenchida à caneta." },
];

const DRAWINGS: readonly { id: Drawing; name: string; hint: string }[] = [
  { id: "detailed", name: "Detalhado", hint: "Com volume, luz e sombra. Dá para girar e virar o player com o dedo." },
  { id: "simple", name: "Simples", hint: "Desenhado chapado, sem volume nem luz, e continua girando. Mais leve." },
  { id: "economy", name: "Econômico", hint: "O mesmo desenho, parado: nada gira até a próxima música. O que menos gasta." },
];

function hintOf(l: Look): string {
  if (l.player === "cd") return CD_FORMS.find((f) => f.id === l.cd)!.hint;
  if (l.player === "tape") return TAPES.find((t) => t.id === l.tape)!.hint;
  return "A arte da capa no disco inteiro, com o centro de uma cor só.";
}

export function PlayerLook() {
  const value = useLook();
  const group = useId();
  const phone = usePhone();
  const [saving] = useEconomy();
  // o Modo economia trava o Econômico sem mexer na escolha guardada
  const level = drawingOf(value, saving);

  return (
    <section className={`settings-section look-card${phone ? " soft-card" : ""}`} aria-labelledby={`${group}-title`}>
      <div>
        <h2 id={`${group}-title`}>Player</h2>
        <p className="faint small">O que gira na tela Tocando agora, com as cores da capa.</p>
      </div>
      <fieldset className="look-tiles">
        <legend className="sr-only">Player da tela Tocando agora</legend>
        {PLAYERS.filter((p) => AVAILABLE.players.includes(p.id)).map((p) => (
          <Choice
            key={p.id}
            group={`${group}-player`}
            value={p.id}
            on={value.player === p.id}
            mark="look-player-active"
            radius={15}
            className="look-tile"
            onPick={() => lookStore.set({ player: p.id })}
          >
            {p.id === "cd" ? (
              // o ícone do CD acompanha a escolha de baixo
              <span className="look-swap" data-player={value.cd === "player" || undefined}>
                <PlayerIcon name="cd" />
                <PlayerIcon name="cdPlayer" />
              </span>
            ) : (
              <PlayerIcon name={p.id} />
            )}
            <span className="look-name">{p.name}</span>
          </Choice>
        ))}
      </fieldset>
      <div className="look-more">
        <AnimatePresence initial={false}>
          {value.player === "cd" && AVAILABLE.cdForms.length > 1 && (
            <Collapse key="cd">
              <fieldset className="look-switch">
                <legend className="sr-only">Como o CD aparece</legend>
                {CD_FORMS.filter((f) => AVAILABLE.cdForms.includes(f.id)).map((f) => (
                  <Choice
                    key={f.id}
                    group={`${group}-cd`}
                    value={f.id}
                    on={value.cd === f.id}
                    mark="look-cd-active"
                    radius={10}
                    className="look-form"
                    onPick={() => lookStore.set({ cd: f.id })}
                  >
                    <PlayerIcon name={f.icon} size={22} />
                    <span className="look-name">{f.name}</span>
                  </Choice>
                ))}
              </fieldset>
            </Collapse>
          )}
          {value.player === "tape" && (
            <Collapse key="tape">
              <fieldset className="look-chips">
                <legend className="sr-only">Estilo da fita cassete</legend>
                {TAPES.filter((t) => AVAILABLE.tapeStyles.includes(t.id)).map((t) => (
                  <Choice
                    key={t.id}
                    group={`${group}-tape`}
                    value={t.id}
                    on={value.tape === t.id}
                    mark="look-tape-active"
                    radius={999}
                    className="look-chip"
                    onPick={() => lookStore.set({ tape: t.id })}
                  >
                    <span className="look-name">{t.name}</span>
                  </Choice>
                ))}
              </fieldset>
            </Collapse>
          )}
        </AnimatePresence>
        <p className="look-hint small muted" aria-live="polite">
          {hintOf(value)}
        </p>
        <div className="look-drawing">
          <h3 className="look-drawing-title">Desenho</h3>
          <fieldset className="look-levels">
            <legend className="sr-only">Desenho do player</legend>
            {DRAWINGS.filter((d) => AVAILABLE.drawings.includes(d.id)).map((d) => (
              <Choice
                key={d.id}
                group={`${group}-drawing`}
                value={d.id}
                on={level === d.id}
                mark="look-drawing-active"
                radius={10}
                className="look-form"
                disabled={saving && d.id !== "economy"}
                onPick={() => lookStore.set({ drawing: d.id })}
              >
                <span className="look-name">{d.name}</span>
              </Choice>
            ))}
          </fieldset>
          <p className="look-hint small muted" aria-live="polite">
            {DRAWINGS.find((d) => d.id === level)!.hint}
          </p>
          {saving && (
            <p className="note small">
              <Icon name="leaf" size={14} /> O Modo economia, em Geral, deixa o player no Econômico. Desligue lá para escolher outro.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
