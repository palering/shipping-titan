/** 船型侧视缩略图：统一视角、比例与光照 */
const HULL = '#7d8b92';
const HULL_D = '#5b686f';
const DECK = '#93a2a9';
const ACCENT = '#2dd4bf';

export function ShipIcon({ typeId, width = 120 }: { typeId: string; width?: number }) {
  const h = width * 0.32;
  return (
    <svg width={width} height={h} viewBox="0 0 120 38" fill="none" aria-hidden="true" style={{ display: 'block' }}>
      {/* 统一船体 */}
      <path d="M4 26 L14 26 L16 30 L104 30 L114 21 L118 21 L118 26 L112 33 L12 33 Z" fill={HULL} />
      <path d="M4 26 L14 26 L16 30 L104 30 L114 21 L118 21 L118 23 L104 31 L16 31 Z" fill={HULL_D} opacity={0.55} />
      {typeId === 'container' && (
        <>
          <rect x="20" y="18" width="8" height="8" fill={ACCENT} opacity={0.85} />
          <rect x="30" y="18" width="8" height="8" fill="#e8956b" opacity={0.9} />
          <rect x="40" y="18" width="8" height="8" fill="#6fa8dc" opacity={0.9} />
          <rect x="50" y="18" width="8" height="8" fill={ACCENT} opacity={0.7} />
          <rect x="24" y="10" width="8" height="8" fill="#6fa8dc" opacity={0.85} />
          <rect x="34" y="10" width="8" height="8" fill={ACCENT} opacity={0.75} />
          <rect x="44" y="10" width="8" height="8" fill="#e8956b" opacity={0.85} />
          <rect x="88" y="12" width="12" height="14" fill={DECK} />
          <rect x="90" y="8" width="8" height="4" fill={DECK} />
        </>
      )}
      {typeId === 'feeder' && (
        <>
          <rect x="30" y="18" width="7" height="8" fill={ACCENT} opacity={0.85} />
          <rect x="39" y="18" width="7" height="8" fill="#e8956b" opacity={0.85} />
          <rect x="48" y="18" width="7" height="8" fill="#6fa8dc" opacity={0.85} />
          <rect x="70" y="12" width="14" height="14" fill={DECK} />
          <rect x="72" y="8" width="9" height="4" fill={DECK} />
          <rect x="92" y="22" width="10" height="2" fill={DECK} />
        </>
      )}
      {typeId === 'bulk' && (
        <>
          {[24, 40, 56, 72].map((x) => (
            <g key={x}>
              <rect x={x} y="20" width="12" height="6" fill="#4c595f" />
              <rect x={x} y="18" width="12" height="2" fill={DECK} />
            </g>
          ))}
          <rect x="90" y="10" width="13" height="16" fill={DECK} />
          <rect x="93" y="6" width="7" height="4" fill={DECK} />
        </>
      )}
      {typeId === 'tanker' && (
        <>
          <rect x="18" y="22" width="72" height="4" fill="#4c595f" />
          <path d="M18 22 h72 v-2 h-72 Z" fill={DECK} />
          <path d="M22 21 v-3 h4 v3 M34 21 v-3 h4 v3 M46 21 v-3 h4 v3 M58 21 v-3 h4 v3 M70 21 v-3 h4 v3" stroke={DECK} strokeWidth="1.6" />
          <rect x="94" y="10" width="13" height="16" fill={DECK} />
          <rect x="97" y="6" width="7" height="4" fill={DECK} />
          <rect x="24" y="24" width="60" height="2" fill={ACCENT} opacity={0.5} />
        </>
      )}
      {typeId === 'lng' && (
        <>
          {[28, 46, 64, 82].map((x) => (
            <circle key={x} cx={x} cy="19" r="8.5" fill={DECK} stroke="#b6c3c9" strokeWidth="1" />
          ))}
          <rect x="96" y="12" width="12" height="14" fill={DECK} />
          <rect x="99" y="8" width="6" height="4" fill={DECK} />
        </>
      )}
      {typeId === 'roro' && (
        <>
          <rect x="20" y="12" width="72" height="14" fill={DECK} />
          <rect x="20" y="12" width="72" height="3" fill="#b6c3c9" />
          <path d="M92 26 L104 16 L104 26 Z" fill="#b6c3c9" />
          <rect x="24" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="32" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="40" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="48" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="56" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="64" y="17" width="4" height="3" fill="#4c595f" />
          <rect x="100" y="8" width="9" height="8" fill={DECK} />
        </>
      )}
      {/* 水线 */}
      <rect x="2" y="33" width="116" height="1.5" fill={ACCENT} opacity={0.35} />
    </svg>
  );
}

export const SHIP_TYPE_ORDER = ['container', 'bulk', 'tanker', 'lng', 'roro', 'feeder'];
