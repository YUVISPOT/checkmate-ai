import type { PieceColor } from './types';

export interface BoardAnnotationArrow {
  from: string;
  to: string;
  color: string;
  opacity?: number;
}

export interface BoardAnnotationHighlight {
  square: string;
  color: string;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];

export function squareToViewCoords(square: string, orientation: PieceColor): [number, number] {
  const fIdx = FILES.indexOf(square[0]);
  const rIdx = RANKS.indexOf(square[1]);
  const col = orientation === 'w' ? fIdx : 7 - fIdx;
  const row = orientation === 'w' ? rIdx : 7 - rIdx;
  return [col * 100 + 50, row * 100 + 50];
}

export function getAnnotationColorFromModifiers(
  mods: { shiftKey?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  kind: 'arrow' | 'highlight'
): string {
  if (mods.shiftKey) return '#22c55e'; // Green
  if (mods.altKey) return '#38bdf8';   // Blue
  if (mods.ctrlKey || mods.metaKey) return '#ef4444'; // Red
  return kind === 'highlight' ? '#eb6150' : '#ffa500'; // Chess.com Coral-Red square / Amber-Orange arrow
}

export function toggleUserArrow(
  arrows: BoardAnnotationArrow[],
  from: string,
  to: string,
  color: string
): BoardAnnotationArrow[] {
  if (from === to) return arrows;
  const idx = arrows.findIndex((a) => a.from === from && a.to === to);
  if (idx >= 0) {
    if (arrows[idx].color === color) {
      return arrows.filter((_, i) => i !== idx);
    }
    return arrows.map((a, i) => (i === idx ? { ...a, color } : a));
  }
  return [...arrows, { from, to, color, opacity: 0.85 }];
}

export function toggleUserHighlight(
  highlights: BoardAnnotationHighlight[],
  square: string,
  color: string
): BoardAnnotationHighlight[] {
  const idx = highlights.findIndex((h) => h.square === square);
  if (idx >= 0) {
    if (highlights[idx].color === color) {
      return highlights.filter((_, i) => i !== idx);
    }
    return highlights.map((h, i) => (i === idx ? { ...h, color } : h));
  }
  return [...highlights, { square, color }];
}

export function computeArrowGeometry(
  from: string,
  to: string,
  orientation: PieceColor
): { pathD: string; polygonD: string; isKnight: boolean; endX: number; endY: number } | null {
  if (!from || !to || from.length < 2 || to.length < 2 || from === to) return null;
  const f1 = FILES.indexOf(from[0]);
  const r1 = RANKS.indexOf(from[1]);
  const f2 = FILES.indexOf(to[0]);
  const r2 = RANKS.indexOf(to[1]);
  if (f1 < 0 || r1 < 0 || f2 < 0 || r2 < 0) return null;

  const [x1, y1] = squareToViewCoords(from, orientation);
  const [x2, y2] = squareToViewCoords(to, orientation);

  const df = Math.abs(f2 - f1);
  const dr = Math.abs(r2 - r1);
  const isKnight = (df === 1 && dr === 2) || (df === 2 && dr === 1);

  const tailOffset = 22;
  const tipOffset = 10;
  const headLen = 38;
  const halfShaft = 9.5;
  const halfHead = 23;
  const fmt = (n: number) => Number(n.toFixed(1));

  if (isKnight) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    // Move along the longer axis first, then turn 90 degrees toward target square
    const bendX = Math.abs(dx) > Math.abs(dy) ? x2 : x1;
    const bendY = Math.abs(dx) > Math.abs(dy) ? y1 : y2;

    const d1x = bendX - x1;
    const d1y = bendY - y1;
    const l1 = Math.hypot(d1x, d1y) || 1;
    const u1x = d1x / l1;
    const u1y = d1y / l1;
    const p1x = -u1y;
    const p1y = u1x;

    const d2x = x2 - bendX;
    const d2y = y2 - bendY;
    const l2 = Math.hypot(d2x, d2y) || 1;
    const u2x = d2x / l2;
    const u2y = d2y / l2;
    const p2x = -u2y;
    const p2y = u2x;

    const sx = x1 + u1x * tailOffset;
    const sy = y1 + u1y * tailOffset;
    const tx = x2 - u2x * tipOffset;
    const ty = y2 - u2y * tipOffset;
    const nx = tx - u2x * headLen;
    const ny = ty - u2y * headLen;

    const polygonD = [
      `M ${fmt(sx + p1x * halfShaft)},${fmt(sy + p1y * halfShaft)}`,
      `L ${fmt(bendX + (p1x + p2x) * halfShaft)},${fmt(bendY + (p1y + p2y) * halfShaft)}`,
      `L ${fmt(nx + p2x * halfShaft)},${fmt(ny + p2y * halfShaft)}`,
      `L ${fmt(nx + p2x * halfHead)},${fmt(ny + p2y * halfHead)}`,
      `L ${fmt(tx)},${fmt(ty)}`,
      `L ${fmt(nx - p2x * halfHead)},${fmt(ny - p2y * halfHead)}`,
      `L ${fmt(nx - p2x * halfShaft)},${fmt(ny - p2y * halfShaft)}`,
      `L ${fmt(bendX - (p1x + p2x) * halfShaft)},${fmt(bendY - (p1y + p2y) * halfShaft)}`,
      `L ${fmt(sx - p1x * halfShaft)},${fmt(sy - p1y * halfShaft)}`,
      'Z',
    ].join(' ');

    return {
      pathD: `M ${x1},${y1} L ${bendX},${bendY} L ${nx},${ny}`,
      polygonD,
      isKnight: true,
      endX: tx,
      endY: ty,
    };
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const effTail = Math.min(tailOffset, len * 0.25);
  const effHead = Math.min(headLen, (len - effTail - tipOffset) * 0.65);

  const sx = x1 + ux * effTail;
  const sy = y1 + uy * effTail;
  const tx = x2 - ux * tipOffset;
  const ty = y2 - uy * tipOffset;
  const nx = tx - ux * effHead;
  const ny = ty - uy * effHead;

  const polygonD = [
    `M ${fmt(sx + px * halfShaft)},${fmt(sy + py * halfShaft)}`,
    `L ${fmt(nx + px * halfShaft)},${fmt(ny + py * halfShaft)}`,
    `L ${fmt(nx + px * halfHead)},${fmt(ny + py * halfHead)}`,
    `L ${fmt(tx)},${fmt(ty)}`,
    `L ${fmt(nx - px * halfHead)},${fmt(ny - py * halfHead)}`,
    `L ${fmt(nx - px * halfShaft)},${fmt(ny - py * halfShaft)}`,
    `L ${fmt(sx - px * halfShaft)},${fmt(sy - py * halfShaft)}`,
    'Z',
  ].join(' ');

  return {
    pathD: `M ${x1},${y1} L ${nx},${ny}`,
    polygonD,
    isKnight: false,
    endX: tx,
    endY: ty,
  };
}
