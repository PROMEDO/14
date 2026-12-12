import React from 'react';
import '../styles/mascot.css';

/** «مينو»: an original MenuPlus menu-card character. Pure SVG, animated with CSS. */
export const MenuMascot: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={`mp-hp-mascot ${className || ''}`} viewBox="0 0 220 220" aria-hidden="true">
    <g className="mp-hp-mascot-burst">
      <polygon
        points={Array.from({ length: 32 }, (_, i) => {
          const r = i % 2 === 0 ? 100 : 82;
          const a = (Math.PI * 2 * i) / 32;
          return `${110 + r * Math.cos(a)},${110 + r * Math.sin(a)}`;
        }).join(' ')}
        className="mp-hp-burst-shape"
      />
    </g>
    <ellipse className="mp-hp-mascot-shadow" cx="110" cy="196" rx="36" ry="6" />
    <g className="mp-hp-mascot-body">
      {/* legs */}
      <path d="M92 168 v14" className="mp-hp-line" />
      <path d="M128 168 v14" className="mp-hp-line" />
      <ellipse cx="88" cy="184" rx="9" ry="5" className="mp-hp-ink-fill" />
      <ellipse cx="132" cy="184" rx="9" ry="5" className="mp-hp-ink-fill" />
      {/* left arm holding a fork */}
      <path d="M62 118 q-16 6 -20 22" className="mp-hp-line" />
      <path d="M40 146 v-22 M35 128 v-8 M40 128 v-8 M45 128 v-8 M35 128 q5 6 10 0" className="mp-hp-line mp-hp-thin" />
      {/* waving right arm */}
      <g className="mp-hp-mascot-wave">
        <path d="M158 112 q18 -8 22 -30" className="mp-hp-line" />
        <circle cx="181" cy="78" r="7" className="mp-hp-hand" />
      </g>
      {/* body = menu card */}
      <rect x="60" y="44" width="100" height="126" rx="24" className="mp-hp-card-body" />
      <rect x="72" y="56" width="76" height="16" rx="8" className="mp-hp-card-top" />
      <text x="110" y="68" textAnchor="middle" className="mp-hp-card-label">MENU</text>
      {/* face */}
      <g className="mp-hp-mascot-eyes">
        <ellipse cx="92" cy="98" rx="7" ry="9" className="mp-hp-ink-fill" />
        <ellipse cx="128" cy="98" rx="7" ry="9" className="mp-hp-ink-fill" />
        <circle cx="94.5" cy="94.5" r="2.4" fill="#fff" />
        <circle cx="130.5" cy="94.5" r="2.4" fill="#fff" />
      </g>
      <circle cx="80" cy="116" r="7" className="mp-hp-cheek" />
      <circle cx="140" cy="116" r="7" className="mp-hp-cheek" />
      <path d="M94 114 q16 20 32 0 z" className="mp-hp-mouth" />
      <path d="M103 121 q7 6 14 0" className="mp-hp-tongue" />
      {/* menu lines on the belly */}
      <path d="M80 140 h40 M80 152 h28" className="mp-hp-line mp-hp-thin mp-hp-soft-line" />
      <circle cx="138" cy="140" r="3" className="mp-hp-dot" />
      <circle cx="138" cy="152" r="3" className="mp-hp-dot" />
    </g>
  </svg>
);
