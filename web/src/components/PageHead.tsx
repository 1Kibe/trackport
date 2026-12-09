import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ActiveMark } from "./ActiveMark";
import { ScrollContext, TopSlotContext } from "./collapseTitle";
import { Icon, type IconName } from "./Icon";
import { glass, usePhone } from "./phone";
import { type ChipItem, type ChipRow, menuKeyAction, selectorAria, selectorView } from "./pageHeadLogic";
import { TopBar } from "./TopBar";

export interface HeadAction {
  key: string;
  icon: IconName;
  /** nome acessível (e dica) do botão de ícone */
  label: string;
  onClick: () => void;
  /** a ação principal (Tocar): botão redondo cheio */
  primary?: boolean;
  disabled?: boolean;
  /** o ícone pulsa (algo em andamento) */
  busy?: boolean;
  title?: string;
}

export interface HeadSearch {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
}

interface Props {
  /** voltar: seta de 44 px acima do título */
  back?: { label: string; onClick: () => void };
  /** sobrelinha acima do título (ex.: "Playlist"); as telas principais não têm */
  eyebrow?: string;
  title: string;
  /** uma linha de informação (reticências se não couber) */
  info?: ReactNode;
  /** ações à direita: Tocar primeiro, depois ícones de 44 px */
  actions?: HeadAction[];
  /** outros botões de ícone (o menu ⋯, por exemplo), depois das ações */
  extraActions?: ReactNode;
  /** conteúdo entre o título e os atalhos (o campo do link em Downloads) */
  children?: ReactNode;
  /** celular: linha abaixo do título (resumo e botões grandes, como a Biblioteca) */
  below?: ReactNode;
  row?: ChipRow & { ariaLabel: string; onPick: (id: string) => void };
  search?: HeadSearch;
  id?: string;
}

/** O nome de um atalho e, se houver, a contagem depois dele ("Todas 8"), mais apagada. */
function ChipLabel({ label, count }: { label: string; count?: number | string }) {
  return (
    <>
      {label}
      {count !== undefined && (
        <>
          {" "}
          <span className="chip-count num">{count}</span>
        </>
      )}
    </>
  );
}

/**
 * O miolo do botão de um atalho. A contagem em texto (o andamento "12/40" de um download) fica fora
 * do nome: assim as reticências de um nome longo não a cortam.
 */
function ChipFace({ label, count }: { label: string; count?: number | string }) {
  const apart = typeof count === "string";
  return (
    <>
      <span className="chip-text">
        <ChipLabel label={label} count={apart ? undefined : count} />
      </span>
      {apart && <span className="chip-count num">{count}</span>}
    </>
  );
}

/** O botão de um atalho. `mark` é o grupo do destaque, que desliza até o atalho escolhido. */
function Chip({ item, on, mark, onClick }: { item: ChipItem; on: boolean; mark: string; onClick: () => void }) {
  return (
    <button type="button" className={`chip-btn${on ? " on" : ""}${item.fixedWidth ? " chip-fix" : ""}${item.shrink ? " chip-shrink" : ""}`} aria-pressed={on} onClick={onClick}>
      <ActiveMark on={on} layoutId={mark} className="chip-active" radius={999} />
      {item.icon && <Icon name={item.icon} size={14} className={item.spin ? "spin" : ""} />}
      <ChipFace label={item.label} count={item.count} />
    </button>
  );
}

/**
 * Atalhos numa linha só e o seletor com o menu do resto ("Filtrar ▾", "Mais ▾"). Quando o item
 * escolhido só existe no menu, o seletor mostra o nome dele em destaque.
 */
export function ChipsRow({ row }: { row: NonNullable<Props["row"]> }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  // um destaque por linha: o de outra tela (Downloads e Biblioteca) nunca vem deslizando para cá
  const mark = `chip-active-${useId()}`;
  const view = selectorView(row);
  const real = row.menu.filter((m): m is ChipItem => !!m);

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const items = () => Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    (items().find((el) => el.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const shut = () => setOpen(false);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("resize", shut);
    };
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []);
    const act = menuKeyAction(e.key, items.indexOf(document.activeElement as HTMLElement), items.length);
    if (act.stop) {
      // o player ouve as setas e o "m" na janela: a tecla que o menu tratou fica no menu
      e.preventDefault();
      e.stopPropagation();
    }
    if (act.focus !== undefined) items[act.focus]?.focus();
    if (act.close) close(act.close === "refocus");
  };

  return (
    <div className="chips" ref={wrap}>
      {row.fixed.map((f) => (
        <Chip key={f.id} item={f} on={f.id === row.selected} mark={mark} onClick={() => row.onPick(f.id)} />
      ))}
      {real.length > row.fixed.length && (
        <>
          <button
            ref={button}
            type="button"
            className={`chip-btn chip-select${view.on ? " on" : ""}`}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            aria-label={selectorAria(row.ariaLabel, view)}
            onClick={() => setOpen((o) => !o)}
          >
            {/* o escolhido que mora no menu: o destaque vem para o seletor */}
            <ActiveMark on={view.on} layoutId={mark} className="chip-active" radius={999} />
            {view.icon && <Icon name={view.icon} size={14} className={view.spin ? "chip-icon spin" : "chip-icon"} />}
            <ChipFace label={view.text} count={view.count} />
            <Icon name="chevronDown" size={16} className="chip-caret" />
          </button>
          <AnimatePresence>
            {open && (
              <motion.div
                id={menuId}
                className="chip-menu glass"
                role="menu"
                aria-label={row.ariaLabel}
                onKeyDown={onMenuKey}
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] } }}
                exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.1 } }}
              >
                {row.menu.map((m, i) =>
                  m ? (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={m.id === row.selected}
                      className={`chip-item${m.id === row.selected ? " on" : ""}`}
                      onClick={() => {
                        row.onPick(m.id);
                        close(true);
                      }}
                    >
                      {m.icon && <Icon name={m.icon} size={18} className={m.spin ? "spin" : ""} />}
                      <span className="chip-item-text">
                        <ChipLabel label={m.label} count={m.count} />
                      </span>
                      {m.note && <span className="chip-item-note small faint">{m.note}</span>}
                      {m.progress !== undefined && (
                        <span className="chip-item-bar" aria-hidden="true">
                          <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, m.progress))})` }} />
                        </span>
                      )}
                    </button>
                  ) : (
                    <div key={`sep-${i}`} className="chip-sep" role="separator" />
                  ),
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}

/**
 * Cabeçalho único das telas, dentro do card de cima: voltar, rótulo e título, uma linha de
 * informação, ações à direita, atalhos com o seletor e a busca.
 */
export function PageHead({ back, eyebrow, title, info, actions, extraActions, children, below, row, search, id }: Props) {
  const titleId = useId();
  const phone = usePhone();
  const { collapsed, toTop, present } = useContext(ScrollContext);
  const topSlot = useContext(TopSlotContext);
  // celular: a busca é uma lupa que abre o campo; com texto digitado o campo não se esconde
  const [searchOpen, setSearchOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const showField = !!search && (!phone || searchOpen || search.value !== "");
  useEffect(() => {
    if (phone && searchOpen) field.current?.focus({ preventScroll: true });
  }, [phone, searchOpen]);
  const openSearch = () => setSearchOpen(true);
  const closeEmpty = () => {
    if (search?.value === "") setSearchOpen(false);
  };
  return (
    <header className={`page-head ${glass(phone)}`} aria-labelledby={titleId} id={id}>
      {phone && collapsed && present && topSlot && createPortal(<TopBar title={title} back={back} onSearch={search ? () => { toTop(); openSearch(); } : undefined} />, topSlot)}
      {back && (
        <button type="button" className="head-back" onClick={back.onClick} aria-label={`Voltar para ${back.label}`} aria-hidden={(phone && collapsed) || undefined} tabIndex={phone && collapsed ? -1 : undefined}>
          <Icon name="back" size={18} />
          <span>{back.label}</span>
        </button>
      )}
      <div className="head-main">
        <div className="head-text">
          {eyebrow && <span className="eyebrow head-eyebrow">{eyebrow}</span>}
          <h1 className="head-title" id={titleId} title={title}>
            {title}
          </h1>
          {info !== undefined && info !== null && <p className="head-info small muted">{info}</p>}
        </div>
        {(actions?.length || extraActions || (phone && search && !showField)) && (
          <div className="head-actions">
            {actions?.map((a) => (
              <motion.button
                key={a.key}
                type="button"
                className={a.primary ? "act-btn act-primary" : "act-btn"}
                aria-label={a.label}
                title={a.title ?? a.label}
                disabled={a.disabled}
                onClick={a.onClick}
                whileTap={{ scale: 0.94 }}
              >
                <Icon name={a.icon} size={a.primary ? 18 : 19} className={a.busy ? "pulse" : ""} />
              </motion.button>
            ))}
            {phone && search && !showField && (
              <motion.button type="button" className="act-btn" aria-label="Buscar" title="Buscar" aria-hidden={collapsed || undefined} tabIndex={collapsed ? -1 : undefined} onClick={openSearch} whileTap={{ scale: 0.94 }}>
                <Icon name="search" size={19} />
              </motion.button>
            )}
            {extraActions}
          </div>
        )}
      </div>
      {phone && below}
      {children}
      {row && <ChipsRow row={row} />}
      {search && showField && (
        <label className="search-field">
          <Icon name="search" size={16} className="faint" />
          <span className="sr-only">Buscar</span>
          <input
            ref={field}
            enterKeyHint="search"
            value={search.value}
            onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.placeholder}
            spellCheck={false}
            autoComplete="off"
            onBlur={phone ? closeEmpty : undefined}
            onKeyDown={phone ? (e) => e.key === "Escape" && closeEmpty() : undefined}
          />
        </label>
      )}
    </header>
  );
}
