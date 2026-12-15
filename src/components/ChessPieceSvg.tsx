import React, { useId } from 'react';
import type { PieceColor, PieceStyleId } from '../chess/types';

interface ChessPieceSvgProps {
  type: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  color: PieceColor;
  styleId?: PieceStyleId;
  className?: string;
}

export const PIECE_STYLE_META: Record<PieceStyleId, { label: string; description: string; license?: string }> = {
  neo: {
    label: 'Tournament Neo',
    description: 'Sculpted modern Staunton proportions with soft depth shading',
  },
  cburnett: {
    label: 'Cburnett (Lichess)',
    description: 'Iconic open-source Lichess & Wikipedia tournament SVG pieces',
    license: 'GPLv2+ · Colin M.L. Burnett',
  },
  merida: {
    label: 'Merida (Classic Print)',
    description: 'Timeless book-style tournament silhouettes with bold contrast',
    license: 'GPLv2+ · A. H. Marroquin',
  },
  chessnut: {
    label: 'Chessnut (Modern)',
    description: 'Bold clean vector tournament outlines built for rapid clarity',
    license: 'Apache 2.0 · Alexis Luengas',
  },
  classic: {
    label: 'Classic Vector',
    description: 'Clean crisp flat-vector tournament silhouettes with inner collar lines',
  },
  minimal: {
    label: 'Minimal Geometric',
    description: 'Streamlined high-contrast modern shapes for rapid calculation',
  },
};

export const ChessPieceSvg: React.FC<ChessPieceSvgProps> = ({
  type,
  color,
  styleId = 'neo',
  className = 'w-full h-full',
}) => {
  const uid = useId().replace(/:/g, '');
  const isWhite = color === 'w';

  if (styleId === 'cburnett' || styleId === 'merida' || styleId === 'chessnut') {
    const src = `/pieces/${styleId}/${color}${type.toUpperCase()}.svg`;
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        aria-hidden="true"
        className={`${className} pointer-events-none select-none object-contain drop-shadow-[0_2px_2px_rgba(0,0,0,0.28)]`}
      />
    );
  }

  if (styleId === 'minimal') {
    const fill = isWhite ? '#f8fafc' : '#23272c';
    const stroke = isWhite ? '#1e242a' : '#0b0e11';
    const inner = isWhite ? '#64748b' : '#cbd5e1';

    return (
      <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
        {type === 'p' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <circle cx="50" cy="28" r="11" />
            <path d="M 38,44 Q 50,40 62,44 L 68,72 L 32,72 Z" />
            <rect x="26" y="74" width="48" height="11" rx="5.5" />
          </g>
        )}
        {type === 'r' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <path d="M 27,20 H 36 V 28 H 44 V 20 H 56 V 28 H 64 V 20 H 73 V 38 L 67,44 V 73 H 33 V 44 L 27,38 Z" />
            <rect x="24" y="74" width="52" height="11" rx="5" />
          </g>
        )}
        {type === 'n' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <path d="M 33,74 C 33,57 42,48 45,42 C 37,43 29,48 25,44 C 21,40 23,33 32,27 L 43,19 L 47,12 L 56,19 C 69,24 75,38 72,74 Z" />
            <circle cx="41" cy="30" r="2.6" fill={inner} stroke="none" />
            <rect x="24" y="74" width="52" height="11" rx="5" />
          </g>
        )}
        {type === 'b' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <circle cx="50" cy="17" r="5" />
            <path d="M 50,23 C 64,31 66,47 59,60 L 64,73 H 36 L 41,60 C 34,47 36,31 50,23 Z" />
            <path d="M 44,39 L 56,31" fill="none" stroke={inner} strokeWidth="3.2" strokeLinecap="round" />
            <rect x="24" y="74" width="52" height="11" rx="5" />
          </g>
        )}
        {type === 'q' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <circle cx="22" cy="28" r="4.5" />
            <circle cx="36" cy="21" r="4.5" />
            <circle cx="50" cy="18" r="4.5" />
            <circle cx="64" cy="21" r="4.5" />
            <circle cx="78" cy="28" r="4.5" />
            <path d="M 24,34 L 35,54 L 37,27 L 46,52 L 50,24 L 54,52 L 63,27 L 65,54 L 76,34 L 68,73 H 32 Z" />
            <rect x="24" y="74" width="52" height="11" rx="5" />
          </g>
        )}
        {type === 'k' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.5" strokeLinejoin="round">
            <path d="M 50,11 V 25 M 43,17 H 57" fill="none" stroke={stroke} strokeWidth="4" strokeLinecap="round" />
            <path d="M 33,73 L 24,42 C 22,31 35,24 50,33 C 65,24 78,31 76,42 L 67,73 Z" />
            <path d="M 37,62 H 63" fill="none" stroke={inner} strokeWidth="3" strokeLinecap="round" />
            <rect x="24" y="74" width="52" height="11" rx="5" />
          </g>
        )}
      </svg>
    );
  }

  if (styleId === 'classic') {
    const fill = isWhite ? '#ffffff' : '#26292e';
    const stroke = isWhite ? '#1b1e22' : '#0f1215';
    const detail = isWhite ? '#1b1e22' : '#e2e8f0';

    return (
      <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
        {type === 'p' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="50" cy="25" r="10.5" />
            <path d="M 39,38 C 39,34 61,34 61,38 C 61,42 56,43 56,43 C 61,51 64,61 65,68 H 35 C 36,61 39,51 44,43 C 44,43 39,42 39,38 Z" />
            <path d="M 27,82 C 27,73 35,68 50,68 C 65,68 73,73 73,82 Z" />
            <path d="M 34,74 H 66" fill="none" stroke={detail} strokeWidth="2.2" />
          </g>
        )}

        {type === 'r' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 26,18 H 35 V 26 H 44 V 18 H 56 V 26 H 65 V 18 H 74 V 33 L 67,39 V 66 L 72,73 H 28 L 33,66 V 39 L 26,33 Z" />
            <rect x="23" y="73" width="54" height="11" rx="3" />
            <path d="M 28,33 H 72 M 33,39 H 67 M 33,66 H 67" fill="none" stroke={detail} strokeWidth="2.2" />
          </g>
        )}

        {type === 'n' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 48,17 C 66,19 77,34 75,72 H 31 C 32,57 49,56 49,38" />
            <path d="M 50,36 C 48,44 37,51 31,52 C 25,53 20,52 19,46 C 18,41 25,31 30,27 L 34,20 L 38,14 L 44,19 L 49,13 L 53,18" />
            <circle cx="35.5" cy="29.5" r="2.4" fill={detail} stroke="none" />
            <circle cx="24" cy="44.5" r="1.7" fill={detail} stroke="none" />
            <path d="M 55,25 C 63,31 67,44 67,65" fill="none" stroke={detail} strokeWidth="2.2" />
            <rect x="23" y="73" width="54" height="11" rx="3.5" />
          </g>
        )}

        {type === 'b' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="50" cy="15" r="5" />
            <path d="M 50,21 C 68,29 70,49 58,61 L 63,68 H 37 L 42,61 C 30,49 32,29 50,21 Z" />
            <path d="M 44,39 L 57,28 M 50,34 L 50,49 M 43,43 H 57" fill="none" stroke={detail} strokeWidth="2.4" />
            <path d="M 38,61 H 62" fill="none" stroke={detail} strokeWidth="2.2" />
            <path d="M 21,82 C 28,74 39,71 50,74 C 61,71 72,74 79,82 C 72,85 59,83 50,79 C 41,83 28,85 21,82 Z" />
          </g>
        )}

        {type === 'q' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="19" cy="27" r="4.3" />
            <circle cx="34" cy="19" r="4.3" />
            <circle cx="50" cy="16" r="4.3" />
            <circle cx="66" cy="19" r="4.3" />
            <circle cx="81" cy="27" r="4.3" />
            <path d="M 27,63 L 21,32 L 36,55 L 35,24 L 46,53 L 50,21 L 54,53 L 65,24 L 64,55 L 79,32 L 73,63 Z" />
            <path d="M 27,63 C 27,69 29,72 26,77 C 24,81 26,84 31,84 H 69 C 74,84 76,81 74,77 C 71,72 73,69 73,63 C 58,59 42,59 27,63 Z" />
            <path d="M 29,69 C 42,66 58,66 71,69 M 29,76 C 42,74 58,74 71,76" fill="none" stroke={detail} strokeWidth="2.2" />
          </g>
        )}

        {type === 'k' && (
          <g fill={fill} stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M 50,10 V 25 M 43,16 H 57" fill="none" stroke={stroke} strokeWidth="3.6" />
            <path d="M 50,27 C 56,27 59,33 56,39 L 50,51 L 44,39 C 41,33 44,27 50,27 Z" />
            <path d="M 28,78 L 28,63 C 16,55 15,37 28,32 C 40,28 48,40 50,50 C 52,40 60,28 72,32 C 85,37 84,55 72,63 V 78 C 58,85 42,85 28,78 Z" />
            <path d="M 28,64 C 41,58 59,58 72,64 M 28,71 C 41,65 59,65 72,71" fill="none" stroke={detail} strokeWidth="2.2" />
          </g>
        )}
      </svg>
    );
  }

  // Default: 'neo' — Tournament Neo (Original sculpted Staunton silhouettes with gradient depth)
  const gradId = `neo_fill_${uid}`;
  const baseGradId = `neo_base_${uid}`;
  const shadowId = `neo_shadow_${uid}`;

  const stroke = isWhite ? '#262421' : '#141311';
  const accent = isWhite ? '#b8ae99' : '#c8c3b8';
  const shine = isWhite ? '#ffffff' : '#63605b';

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="18%" y1="10%" x2="85%" y2="92%">
          {isWhite ? (
            <>
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="52%" stopColor="#f4efe4" />
              <stop offset="100%" stopColor="#ddd4c2" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#524f4b" />
              <stop offset="50%" stopColor="#312f2c" />
              <stop offset="100%" stopColor="#1b1a18" />
            </>
          )}
        </linearGradient>
        <linearGradient id={baseGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          {isWhite ? (
            <>
              <stop offset="0%" stopColor="#faf7f0" />
              <stop offset="65%" stopColor="#ece5d5" />
              <stop offset="100%" stopColor="#d4cab5" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#43403c" />
              <stop offset="55%" stopColor="#292724" />
              <stop offset="100%" stopColor="#171614" />
            </>
          )}
        </linearGradient>
        <filter id={shadowId} x="-15%" y="-10%" width="130%" height="130%">
          <feDropShadow dx="0" dy="2.2" stdDeviation="1.6" floodColor="#000000" floodOpacity="0.34" />
        </filter>
      </defs>

      <g filter={`url(#${shadowId})`}>
        {type === 'p' && (
          <g stroke={stroke} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            {/* Stem & collar */}
            <path
              d="M 37,39 C 35,36 39,33 50,33 C 61,33 65,36 63,39 C 62,42 57,43 57,43 C 60,52 63,60 66,68 H 34 C 37,60 40,52 43,43 C 43,43 38,42 37,39 Z"
              fill={`url(#${gradId})`}
            />
            {/* Head */}
            <circle cx="50" cy="24.5" r="10.5" fill={`url(#${gradId})`} />
            {/* Specular highlight */}
            <path d="M 44,19 A 6,6 0 0 1 50,16" fill="none" stroke={shine} strokeWidth="2.1" opacity="0.65" />
            {/* Pedestal */}
            <path
              d="M 27,82 C 27,73 33,68 50,68 C 67,68 73,73 73,82 Z"
              fill={`url(#${baseGradId})`}
            />
            <rect x="24" y="81" width="52" height="6.5" rx="3.2" fill={`url(#${baseGradId})`} />
            <path d="M 35,74.5 H 65" fill="none" stroke={accent} strokeWidth="2" opacity="0.7" />
          </g>
        )}

        {type === 'r' && (
          <g stroke={stroke} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            {/* Tower & Battlements */}
            <path
              d="M 26,18 H 35 V 25.5 H 44 V 18 H 56 V 25.5 H 65 V 18 H 74 V 33 L 67,39 V 66 L 72,72 H 28 L 33,66 V 39 L 26,33 Z"
              fill={`url(#${gradId})`}
            />
            {/* Inner bevel lines */}
            <path d="M 30,33.5 H 70 M 34,39.5 H 66 M 34,65.5 H 66" fill="none" stroke={accent} strokeWidth="2.1" opacity="0.8" />
            <path d="M 43,44 V 61 M 57,44 V 61" fill="none" stroke={accent} strokeWidth="1.8" opacity="0.4" />
            {/* Weighted base */}
            <rect x="25" y="72" width="50" height="7" rx="2.5" fill={`url(#${baseGradId})`} />
            <rect x="21.5" y="79" width="57" height="8.5" rx="3.5" fill={`url(#${baseGradId})`} />
          </g>
        )}

        {type === 'n' && (
          <g stroke={stroke} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            {/* Sculpted mane & neck */}
            <path
              d="M 30,72 C 32,57 44,54 47,42 C 41,46 34,51 28,51 C 22,51 18,48 18,43 C 18,39 24,31 29,26 C 32,23 33,18 35,14 C 37,13 40,16 42,18 C 44,15 47,11 50,11 C 52,11 53,15 53,16 C 69,20 77,35 76,72 Z"
              fill={`url(#${gradId})`}
            />
            {/* Bridle / ear & nostril details */}
            <circle cx="34.5" cy="27.5" r="2.4" fill={accent} stroke="none" />
            <circle cx="23.5" cy="43.5" r="1.7" fill={accent} stroke="none" />
            <path d="M 55,23 C 64,30 68,45 68,65" fill="none" stroke={accent} strokeWidth="2.3" opacity="0.75" />
            <path d="M 40,21 C 36,24 31,29 27,34" fill="none" stroke={shine} strokeWidth="1.8" opacity="0.45" />
            {/* Base */}
            <rect x="24.5" y="72" width="51" height="7" rx="2.5" fill={`url(#${baseGradId})`} />
            <rect x="21" y="79" width="58" height="8.5" rx="3.5" fill={`url(#${baseGradId})`} />
          </g>
        )}

        {type === 'b' && (
          <g stroke={stroke} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
            {/* Mitre body */}
            <path
              d="M 50,21 C 68,28 70,48 59,60 L 64,68 H 36 L 41,60 C 30,48 32,28 50,21 Z"
              fill={`url(#${gradId})`}
            />
            {/* Top finial orb */}
            <circle cx="50" cy="14.5" r="5.2" fill={`url(#${gradId})`} />
            {/* Mitre slash & cross mark */}
            <path d="M 43,39 L 58,28" fill="none" stroke={accent} strokeWidth="2.8" />
            <path d="M 50,35 V 49 M 43.5,42 H 56.5" fill="none" stroke={accent} strokeWidth="2.4" opacity="0.85" />
            <path d="M 38,60.5 H 62" fill="none" stroke={accent} strokeWidth="2.1" opacity="0.8" />
            {/* Ribbon pedestal */}
            <path
              d="M 20,82 C 28,74 39,71 50,74.5 C 61,71 72,74 80,82 C 72,86 59,84.5 50,80.5 C 41,84.5 28,86 20,82 Z"
              fill={`url(#${baseGradId})`}
            />
            <path d="M 36,68 H 64" fill="none" stroke={stroke} strokeWidth="3" />
          </g>
        )}

        {type === 'q' && (
          <g stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            {/* Coronet spikes */}
            <path
              d="M 27,63 L 19,31 L 35,54 L 34,23 L 45,52 L 50,20 L 55,52 L 66,23 L 65,54 L 81,31 L 73,63 Z"
              fill={`url(#${gradId})`}
            />
            {/* Royal jewel orbs */}
            <circle cx="18" cy="26.5" r="4.2" fill={`url(#${gradId})`} />
            <circle cx="33.5" cy="18.5" r="4.2" fill={`url(#${gradId})`} />
            <circle cx="50" cy="15.5" r="4.4" fill={`url(#${gradId})`} />
            <circle cx="66.5" cy="18.5" r="4.2" fill={`url(#${gradId})`} />
            <circle cx="82" cy="26.5" r="4.2" fill={`url(#${gradId})`} />
            {/* Waist & pedestal */}
            <path
              d="M 27,63 C 26,68 29,71 27,76 C 25,80 27,84 31,84 H 69 C 73,84 75,80 73,76 C 71,71 74,68 73,63 C 58,59 42,59 27,63 Z"
              fill={`url(#${baseGradId})`}
            />
            <path
              d="M 29,69.5 C 42,66.5 58,66.5 71,69.5 M 29,76.5 C 42,74 58,74 71,76.5"
              fill="none"
              stroke={accent}
              strokeWidth="2.1"
              opacity="0.82"
            />
          </g>
        )}

        {type === 'k' && (
          <g stroke={stroke} strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round">
            {/* Royal cross */}
            <path d="M 50,9.5 V 25 M 43,15.5 H 57" fill="none" stroke={stroke} strokeWidth="4.2" />
            {!isWhite && <path d="M 50,10.5 V 24 M 44,15.5 H 56" fill="none" stroke={accent} strokeWidth="1.6" opacity="0.6" />}
            {/* Center mitre dome */}
            <path
              d="M 50,25.5 C 57,25.5 60,32.5 56,39.5 L 50,51 L 44,39.5 C 40,32.5 43,25.5 50,25.5 Z"
              fill={`url(#${gradId})`}
            />
            {/* Broad crown shoulders */}
            <path
              d="M 28,77 V 62 C 15,54 14,36 27,31 C 39,27 48,39 50,49 C 52,39 61,27 73,31 C 86,36 85,54 72,62 V 77 C 58,84 42,84 28,77 Z"
              fill={`url(#${gradId})`}
            />
            {/* Double royal collar & base arcs */}
            <path
              d="M 29,63.5 C 42,57.5 58,57.5 71,63.5 M 29,70.5 C 42,64.5 58,64.5 71,70.5 M 29,77 C 42,72 58,72 71,77"
              fill="none"
              stroke={accent}
              strokeWidth="2.1"
              opacity="0.82"
            />
          </g>
        )}
      </g>
    </svg>
  );
};
