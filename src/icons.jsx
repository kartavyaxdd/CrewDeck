// Original glyphs for agent avatars and UI controls (no third-party logos).

export function AgentGlyph({ icon, color, size = 46 }) {
  const s = { width: size, height: size, display: 'block' };
  if (icon === 'hex') {
    return (
      <svg viewBox="0 0 48 48" style={s} fill="none" stroke={color} strokeWidth="2.6" strokeLinejoin="round">
        <path d="M24 6 39.6 15v18L24 42 8.4 33V15z" />
        <path d="M24 6v12M39.6 15 29 21M39.6 33 29 27M24 42V30M8.4 33 19 27M8.4 15 19 21" opacity=".75" />
        <circle cx="24" cy="24" r="5" />
      </svg>
    );
  }
  if (icon === 'star') {
    return (
      <svg viewBox="0 0 48 48" style={s}>
        <path d="M24 4c1.6 10.4 9.6 18.4 20 20-10.4 1.6-18.4 9.6-20 20-1.6-10.4-9.6-18.4-20-20 10.4-1.6 18.4-9.6 20-20z" fill={color} />
      </svg>
    );
  }
  if (icon === 'ring') {
    return (
      <svg viewBox="0 0 48 48" style={s} fill="none" stroke={color} strokeWidth="3">
        <circle cx="24" cy="24" r="15" /><circle cx="24" cy="24" r="6" fill={color} />
      </svg>
    );
  }
  // 'burst' (default): radiating strokes
  const rays = Array.from({ length: 11 }, (_, i) => (i * 360) / 11);
  return (
    <svg viewBox="0 0 48 48" style={s} stroke={color} strokeWidth="3.6" strokeLinecap="round">
      {rays.map((deg) => (
        <line key={deg} x1="24" y1="24" x2="24" y2="5" transform={`rotate(${deg} 24 24)`} />
      ))}
    </svg>
  );
}

export function Logo({ size = 22 }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} fill="none" stroke="var(--accent)" strokeWidth="2.6">
      <circle cx="11" cy="12" r="7" />
      <circle cx="21" cy="12" r="7" />
      <circle cx="16" cy="21" r="7" fill="var(--accent)" fillOpacity=".25" />
    </svg>
  );
}

const I = ({ d, size = 18, fill = 'none' }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill={fill} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {[].concat(d).map((p, i) => <path key={i} d={p} />)}
  </svg>
);

export const Icon = {
  plus: (p) => <I {...p} d="M12 5v14M5 12h14" />,
  brief: (p) => <I {...p} d={['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h7M9 17h5']} />,
  folder: (p) => <I {...p} d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  hand: (p) => <I {...p} d={['M8 13V5.5a1.5 1.5 0 0 1 3 0V12', 'M11 11V4.5a1.5 1.5 0 0 1 3 0V12', 'M14 11V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3 14.5a1.5 1.5 0 0 1 2.4-1.8L8 15']} />,
  zoomIn: (p) => <I {...p} d={['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-5-5', 'M8 11h6M11 8v6']} />,
  zoomOut: (p) => <I {...p} d={['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-5-5', 'M8 11h6']} />,
  fit: (p) => <I {...p} d={['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5']} />,
  sun: (p) => <I {...p} d={['M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4']} />,
  moon: (p) => <I {...p} d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  chat: (p) => <I {...p} d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />,
  send: (p) => <I {...p} d={['M12 19V5', 'M5 12l7-7 7 7']} />,
  stop: (p) => <I {...p} fill="currentColor" d="M7 7h10v10H7z" />,
  check: (p) => <I {...p} d="M5 12l5 5 9-10" />,
  x: (p) => <I {...p} d="M6 6l12 12M18 6 6 18" />,
  star: (p) => <I {...p} fill="currentColor" d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
  trash: (p) => <I {...p} d={['M4 7h16', 'M10 11v6M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3']} />,
};
