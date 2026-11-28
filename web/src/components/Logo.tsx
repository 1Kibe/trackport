import { motion, useReducedMotion } from "motion/react";

/** Plugue P2 com ponta de seta (assets/brand/trackport-icon.svg). Na entrada, a seta "encaixa" uma vez. */
export function Logo({ size = 32 }: { size?: number }) {
  const reduce = useReducedMotion();
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="logo">
      <defs>
        <linearGradient id="tp-logo-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFD95E" />
          <stop offset="1" stopColor="#F2AE2A" />
        </linearGradient>
        <clipPath id="tp-logo-shape">
          <rect width="100" height="100" rx="22" />
        </clipPath>
      </defs>
      <g clipPath="url(#tp-logo-shape)">
        <rect width="100" height="100" fill="url(#tp-logo-tile)" />
        <rect x="46" y="-2" width="8" height="24" fill="#10133F" />
      </g>
      <motion.g
        initial={reduce ? false : { y: -10 }}
        animate={{ y: 0 }}
        transition={{ type: "spring", stiffness: 520, damping: 18, delay: 0.25 }}
      >
        <rect x="38" y="20" width="24" height="24" rx="6" fill="#10133F" />
        <rect x="44" y="44" width="12" height="5" fill="#FFF6DA" />
        <rect x="45.5" y="49" width="9" height="22" rx="1" fill="#FFF6DA" />
        <rect x="45.5" y="55" width="9" height="2.6" fill="#10133F" />
        <rect x="45.5" y="62" width="9" height="2.6" fill="#10133F" />
        <polygon
          points="41,71 59,71 50,84"
          fill="#10133F"
          stroke="#10133F"
          strokeWidth="2"
          strokeLinejoin="round"
        />
      </motion.g>
    </svg>
  );
}
