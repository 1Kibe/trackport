// Configurações > Cores do fundo. O fundo muda na hora, sem botão de salvar. Só este cartão
// assina as cores: mexer no seletor não redesenha o resto da interface.
import { AnimatePresence, motion } from "motion/react";
import { useId, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { usePhone } from "../components/phone";
import { Collapse } from "../motion/Collapse";
import { DETAIL, pop } from "../motion/presence";
import type { Theme } from "../theme";
import { hexDraftError, normalizeHex } from "./color";
import { type ChoiceId, type Four, PRESETS, resolve, ROLES } from "./palette";
import { type ReadingRisk, readingRisk } from "./readability";
import { background } from "./store";

const THEME_NAME: Record<Theme, string> = { dark: "escuro", light: "claro" };

function Pencil() {
  return (
    <svg className="icon" width={18} height={18} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4L19.2 8.8a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4" />
    </svg>
  );
}

interface OptionProps {
  group: string;
  id: ChoiceId;
  name: string;
  colors: Four<string>;
  checked: boolean;
  onSelect: (id: ChoiceId) => void;
}

/**
 * Uma opção: o rádio de verdade fica escondido, e o cartão mostra as 4 cores e o nome. A marca da
 * escolhida aparece com um zoom curto; a da anterior some no mesmo ritmo, mais rápido.
 */
function Option({ group, id, name, colors, checked, onSelect }: OptionProps) {
  const phone = usePhone();
  if (phone) {
    // celular: amostra redonda de 36 px; a escolhida ganha anel e uma marca (não depende só da cor)
    const [a, b, c, d] = colors;
    return (
      <label className="bg-option bg-swatch-opt">
        <input type="radio" className="bg-radio" name={group} value={id} checked={checked} onChange={() => onSelect(id)} />
        <span className="bg-dot" aria-hidden="true" style={{ background: `conic-gradient(${a} 0 25%, ${b} 0 50%, ${c} 0 75%, ${d} 0)` }}>
          {checked && (
            <span className="bg-dot-mark">
              <Icon name="check" size={14} />
            </span>
          )}
        </span>
        <span className="bg-name">{name}</span>
      </label>
    );
  }
  return (
    <label className={`bg-option ${id === "custom" ? "is-custom" : ""}`}>
      <input type="radio" className="bg-radio" name={group} value={id} checked={checked} onChange={() => onSelect(id)} />
      <span className="bg-card">
        <span className="bg-strip" aria-hidden="true">
          {colors.map((color, i) => (
            <span key={i} style={{ background: color }} />
          ))}
        </span>
        <span className="bg-name">
          {id === "custom" && <Pencil />}
          <span>{name}</span>
        </span>
        <AnimatePresence initial={false}>
          {checked && (
            <motion.span key="check" className="bg-check" {...pop(DETAIL, 0.6)}>
              <Icon name="check" size={14} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </label>
  );
}

/** Uma das 4 cores da Personalizada: amostra, código que pode ser digitado e o botão Trocar. */
export function ColorRow({ theme, index, code }: { theme: Theme; index: number; code: string }) {
  const id = useId();
  const role = ROLES[index];
  const [draft, setDraft] = useState(code);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(code);
  // a cor mudou por fora do campo (seletor, outra aba do tema): o campo acompanha
  if (shown !== code) {
    setShown(code);
    if (normalizeHex(draft) !== code) {
      setDraft(code);
      setError(null);
    }
  }

  const type = (value: string) => {
    setDraft(value);
    setError(hexDraftError(value, false));
    background.setColor(theme, index, value); // só aceita código completo
  };
  const finish = () => {
    setError(hexDraftError(draft, true));
    const valid = normalizeHex(draft);
    if (valid) setDraft(valid);
  };
  const undo = () => {
    setDraft(code);
    setError(null);
  };

  return (
    <div className="bg-color">
      <span className="bg-swatch" style={{ background: code }} aria-hidden="true" />
      <label className="bg-role" htmlFor={id}>
        {role}
        <span className="sr-only">: código da cor</span>
      </label>
      <input
        id={id}
        type="text"
        className="field-input num bg-code"
        value={draft}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => type(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish();
          if (e.key === "Escape") undo();
        }}
      />
      <span className="bg-pick">
        <input
          type="color"
          className="bg-native"
          value={code}
          aria-label={`Trocar a cor ${role}`}
          title={`Trocar a cor ${role}`}
          onChange={(e) => background.setColor(theme, index, e.target.value)}
        />
        <span className="btn-ghost bg-pick-face" aria-hidden="true">
          Trocar
        </span>
      </span>
      {error && (
        <span id={`${id}-error`} className="bg-error small tone-danger" role="alert">
          <Icon name="alert" size={13} /> {error}
        </span>
      )}
    </div>
  );
}

const ratio = (v: number) => `${v.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}:1`;

/** Aviso de leitura: informa, mas não impede a escolha. */
export function Warning({ risk }: { risk: ReadingRisk | null }) {
  const between = risk ? `${ROLES[risk.colors[0]]} e ${ROLES[risk.colors[1]]}` : "";
  return (
    <>
      {/* o leitor de tela ouve só as cores: os números mudariam a cada movimento do seletor */}
      <p className="sr-only" role="status">
        {risk ? `Atenção à leitura entre ${between}. Dá para usar assim mesmo.` : ""}
      </p>
      {risk && (
        <div className="note bg-warning small">
          <Icon name="alert" size={16} />
          <p>
            Atenção à leitura: na parte do fundo entre {between}, o texto mais apagado pode ficar difícil de ler. Onde mais cai, o
            contraste é {ratio(risk.contrast)} (na Original, {ratio(risk.original)} no mesmo ponto). Dá para usar assim mesmo.
          </p>
        </div>
      )}
    </>
  );
}

export function BackgroundColors({ theme }: { theme: Theme }) {
  const prefs = useSyncExternalStore(background.subscribe, background.get, background.get);
  const group = useId();
  const phone = usePhone();
  const pref = prefs[theme];
  const current = resolve(pref, theme);
  const original = pref.choice === "original";
  const select = (id: ChoiceId) => background.select(theme, id);

  return (
    <section className={`settings-section bg-colors${phone ? " soft-card" : ""}`} aria-labelledby={`${group}-title`}>
      <div>
        <h2 id={`${group}-title`}>Cores do fundo</h2>
        <p className="faint small">
          Você está mudando o tema {THEME_NAME[theme]}. Cada tema guarda as próprias cores neste aparelho; para mudar o outro, troque
          o tema {phone ? "no botão lá de cima" : "na aba Geral, em Aparência"}.
        </p>
      </div>
      <fieldset className="bg-options">
        <legend className="sr-only">Combinação de cores do tema {THEME_NAME[theme]}</legend>
        {PRESETS.map((p) => (
          <Option key={p.id} group={group} id={p.id} name={p.name} colors={p.hex[theme]} checked={pref.choice === p.id} onSelect={select} />
        ))}
        <Option
          group={group}
          id="custom"
          name="Personalizada"
          colors={pref.custom ?? current.hex}
          checked={pref.choice === "custom"}
          onSelect={select}
        />
      </fieldset>
      {/* as 4 cores da Personalizada abrem pela altura; o que vem embaixo desce junto */}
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
      <div className="form-actions">
        {/* aria-disabled em vez de disabled: o foco continua no botão depois de restaurar */}
        <button type="button" className="btn-ghost bg-restore" aria-disabled={original} onClick={() => background.restore(theme)}>
          Restaurar cores originais
        </button>
        <span className="faint small">Vale só para o tema {THEME_NAME[theme]} e não apaga a Personalizada.</span>
      </div>
    </section>
  );
}
