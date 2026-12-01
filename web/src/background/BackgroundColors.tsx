// Configurações > Cores do fundo. O fundo muda na hora, sem botão de salvar. Só este cartão
// assina as cores: mexer no seletor não redesenha o resto da interface.
import { useId, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import type { Theme } from "../theme";
import { hexDraftError, normalizeHex } from "./color";
import { type ChoiceId, type Four, PRESETS, resolve, ROLES } from "./palette";
import { type ReadingRisk, readingRisks } from "./readability";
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

/** Uma opção: o rádio de verdade fica escondido, e o cartão mostra as 4 cores e o nome. */
function Option({ group, id, name, colors, checked, onSelect }: OptionProps) {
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
        {checked && (
          <span className="bg-check">
            <Icon name="check" size={14} />
          </span>
        )}
      </span>
    </label>
  );
}

/** Uma das 4 cores da Personalizada: amostra, código que pode ser digitado e o botão Trocar. */
function ColorRow({ theme, index, code }: { theme: Theme; index: number; code: string }) {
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
        className="field-input mono bg-code"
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
function Warning({ risks }: { risks: ReadingRisk[] }) {
  const names = risks.map((r) => ROLES[r.index]).join(", ");
  return (
    <>
      {/* o leitor de tela ouve só os nomes: os números mudariam a cada movimento do seletor */}
      <p className="sr-only" role="status">
        {risks.length ? `Atenção à leitura nas cores: ${names}. Dá para usar assim mesmo.` : ""}
      </p>
      {risks.length > 0 && (
        <div className="note bg-warning small">
          <Icon name="alert" size={16} />
          <div>
            <p>Onde o fundo usa estas cores, o texto mais apagado pode ficar difícil de ler. Dá para usar assim mesmo.</p>
            <ul>
              {risks.map((r) => (
                <li key={r.index}>
                  {ROLES[r.index]}: contraste {ratio(r.contrast)} (na Original, {ratio(r.original)})
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

export function BackgroundColors({ theme }: { theme: Theme }) {
  const prefs = useSyncExternalStore(background.subscribe, background.get);
  const group = useId();
  const pref = prefs[theme];
  const current = resolve(pref, theme);
  const original = pref.choice === "original";
  const select = (id: ChoiceId) => background.select(theme, id);

  return (
    <section className="panel glass pane bg-colors" aria-labelledby={`${group}-title`}>
      <div>
        <h2 id={`${group}-title`}>Cores do fundo</h2>
        <p className="faint small">
          Você está mudando o tema {THEME_NAME[theme]}. Cada tema guarda as próprias cores neste aparelho; para mudar o outro, troque
          o tema no botão lá de cima.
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
      {pref.choice === "custom" && (
        <div className="bg-custom" role="group" aria-label="Cores da Personalizada">
          {current.hex.map((code, i) => (
            <ColorRow key={`${theme}-${i}`} theme={theme} index={i} code={code} />
          ))}
        </div>
      )}
      <Warning risks={readingRisks(current, theme)} />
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
