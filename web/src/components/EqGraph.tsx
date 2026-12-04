import { useEffect, useId, useRef, useState } from "react";
import { EQ_BANDS, EQ_MAX, EQ_MIN, clampDb, curvePath, eqKeyAction, formatDb, type Eq } from "../audio/eq";

const PAD = { l: 50, r: 26, t: 22, b: 30 };
// celular: rótulos curtos ("2,4k", "+12") e margens menores, para nada encostar com 6 faixas em ~300 px
const COMPACT_W = 480;
const PAD_COMPACT = { l: 30, r: 10, t: 22, b: 30 };
const POINT_R = 7; // círculo de 14px

interface Props {
  value: Eq;
  disabled?: boolean;
  onChange: (eq: Eq) => void;
}

/** Gráfico do equalizador: 6 pontos para arrastar (±12 dB) ligados por uma curva suave. */
export function EqGraph({ value, disabled, onChange }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const pointRefs = useRef<(SVGGElement | null)[]>([]);
  const [size, setSize] = useState({ w: 600, h: 180 });
  const [active, setActive] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const gradId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w, h } = size;
  const compact = w < COMPACT_W;
  const pad = compact ? PAD_COMPACT : PAD;
  const plotW = Math.max(1, w - pad.l - pad.r);
  const plotH = Math.max(1, h - pad.t - pad.b);
  const n = EQ_BANDS.length;
  const colW = plotW / n;
  const xOf = (i: number) => pad.l + colW * (i + 0.5);
  const yOf = (db: number) => pad.t + ((EQ_MAX - db) / (EQ_MAX - EQ_MIN)) * plotH;
  const zeroY = yOf(0);
  const pts = value.map((db, i) => ({ x: xOf(i), y: yOf(db) }));
  const line = curvePath(pts);
  // área sob a curva: fecha até a linha de 0 dB, assim o preenchimento sai do centro
  const area = line ? `${line}L${pts[n - 1].x} ${zeroY}L${pts[0].x} ${zeroY}Z` : "";

  const dbFromEvent = (e: React.PointerEvent<SVGRectElement>) => {
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return 0;
    const box = svg.getBoundingClientRect();
    const y = e.clientY - box.top;
    const db = EQ_MAX - ((y - pad.t) / plotH) * (EQ_MAX - EQ_MIN);
    return clampDb(Math.round(db * 2) / 2);
  };

  const set = (i: number, db: number) => {
    if (value[i] === db) return;
    const next = value.slice();
    next[i] = db;
    onChange(next);
  };

  const onDown = (i: number) => (e: React.PointerEvent<SVGRectElement>) => {
    if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setActive(i);
    pointRefs.current[i]?.focus({ preventScroll: true });
    set(i, dbFromEvent(e));
  };
  const onMove = (i: number) => (e: React.PointerEvent<SVGRectElement>) => {
    if (active !== i || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    set(i, dbFromEvent(e));
  };
  const onUp = () => setActive(null);

  const onKey = (i: number) => (e: React.KeyboardEvent) => {
    if (disabled) return;
    const next = eqKeyAction(e.key, value[i]);
    if (next === null) return;
    e.preventDefault();
    set(i, next);
  };

  const shown = active ?? focused;

  return (
    <div className={`eq-graph${disabled ? " is-disabled" : ""}`} ref={wrap} aria-disabled={disabled || undefined}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="group" aria-label="Equalizador de 6 faixas">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.35" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {EQ_BANDS.map((b, i) => (
          <line key={b.hz} className="eq-grid" x1={xOf(i)} x2={xOf(i)} y1={pad.t} y2={pad.t + plotH} />
        ))}
        <line className="eq-zero" x1={pad.l - 6} x2={w - pad.r + 6} y1={zeroY} y2={zeroY} />
        <text className="eq-axis" x={pad.l - 10} y={pad.t} dy="0.35em" textAnchor="end">
          {compact ? "+12" : "+12 dB"}
        </text>
        <text className="eq-axis" x={pad.l - 10} y={pad.t + plotH} dy="0.35em" textAnchor="end">
          {compact ? "−12" : "−12 dB"}
        </text>

        <path className="eq-area" d={area} fill={`url(#${gradId})`} />
        <path className="eq-curve" d={line} />

        {EQ_BANDS.map((b, i) => (
          <text key={b.hz} className="eq-axis eq-band-label" x={xOf(i)} y={h - 8} textAnchor="middle">
            {compact ? b.short : b.label}
          </text>
        ))}

        {EQ_BANDS.map((b, i) => (
          <g
            key={b.hz}
            ref={(el) => {
              pointRefs.current[i] = el;
            }}
            className={`eq-point${active === i ? " is-active" : ""}${hover === i ? " is-hover" : ""}`}
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label={b.label}
            aria-orientation="vertical"
            aria-valuemin={EQ_MIN}
            aria-valuemax={EQ_MAX}
            aria-valuenow={value[i]}
            aria-valuetext={formatDb(value[i])}
            aria-disabled={disabled || undefined}
            onKeyDown={onKey(i)}
            onFocus={() => setFocused(i)}
            onBlur={() => setFocused((f) => (f === i ? null : f))}
          >
            <circle className="eq-focus-ring" cx={pts[i].x} cy={pts[i].y} r={POINT_R + 5} />
            <circle className="eq-dot" cx={pts[i].x} cy={pts[i].y} r={POINT_R} />
          </g>
        ))}

        {shown !== null && !disabled && (
          <text
            className="eq-value"
            x={Math.min(w - pad.r, Math.max(pad.l, pts[shown].x))}
            y={pts[shown].y < pad.t + 22 ? pts[shown].y + 26 : pts[shown].y - 16}
            textAnchor="middle"
          >
            {formatDb(value[shown])}
          </text>
        )}

        {EQ_BANDS.map((b, i) => (
          <rect
            key={b.hz}
            className="eq-hit"
            x={pad.l + colW * i}
            y={0}
            width={colW}
            height={h - pad.b + 8}
            fill="transparent"
            onPointerDown={onDown(i)}
            onPointerMove={onMove(i)}
            onPointerEnter={(e) => e.pointerType === "mouse" && setHover(i)}
            onPointerLeave={() => setHover((x) => (x === i ? null : x))}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onLostPointerCapture={onUp}
          />
        ))}
      </svg>
    </div>
  );
}
