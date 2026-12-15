import React from 'react';
import { BookOpen, Check, Star, ThumbsUp, X } from 'lucide-react';
import type { MoveClassification } from '../chess/types';

export const CLASSIFICATION_META: Record<
  MoveClassification,
  { symbol: string; color: string; fg: string; bg: string; text: string; border: string }
> = {
  Brilliant: {
    symbol: '!!',
    color: '#1baaa1',
    fg: '#ffffff',
    bg: 'bg-cyan-500/15',
    text: 'text-cyan-300',
    border: 'border-cyan-500/40',
  },
  Great: {
    symbol: '!',
    color: '#5b8bb4',
    fg: '#ffffff',
    bg: 'bg-blue-500/15',
    text: 'text-blue-300',
    border: 'border-blue-500/40',
  },
  Best: {
    symbol: '★',
    color: '#81b64c',
    fg: '#ffffff',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-300',
    border: 'border-emerald-500/40',
  },
  Excellent: {
    symbol: '✓',
    color: '#81b64c',
    fg: '#ffffff',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-200',
    border: 'border-emerald-500/30',
  },
  Good: {
    symbol: '✓',
    color: '#95af82',
    fg: '#ffffff',
    bg: 'bg-lime-500/15',
    text: 'text-lime-200',
    border: 'border-lime-500/30',
  },
  Book: {
    symbol: 'B',
    color: '#b88b5a',
    fg: '#ffffff',
    bg: 'bg-amber-700/20',
    text: 'text-amber-300',
    border: 'border-amber-600/35',
  },
  Inaccuracy: {
    symbol: '?!',
    color: '#f7c631',
    fg: '#111827',
    bg: 'bg-yellow-500/15',
    text: 'text-yellow-300',
    border: 'border-yellow-500/40',
  },
  Mistake: {
    symbol: '?',
    color: '#e68d30',
    fg: '#ffffff',
    bg: 'bg-orange-500/15',
    text: 'text-orange-300',
    border: 'border-orange-500/40',
  },
  Blunder: {
    symbol: '??',
    color: '#ca3431',
    fg: '#ffffff',
    bg: 'bg-red-500/15',
    text: 'text-red-300',
    border: 'border-red-500/40',
  },
  'Missed Win': {
    symbol: '×',
    color: '#ff7769',
    fg: '#ffffff',
    bg: 'bg-rose-500/15',
    text: 'text-rose-300',
    border: 'border-rose-500/40',
  },
};

export const ClassificationCircleIcon: React.FC<{
  classification: MoveClassification;
  size?: 'sm' | 'md' | 'board';
}> = ({ classification, size = 'md' }) => {
  const meta = CLASSIFICATION_META[classification];
  const sizeClass =
    size === 'board'
      ? 'h-6 w-6 text-[11px] ring-[1.5px] ring-white/90 shadow-[0_2px_6px_rgba(0,0,0,0.55)]'
      : size === 'sm'
        ? 'h-5 w-5 text-[10px] shadow-sm'
        : 'h-6 w-6 text-[11px] shadow-sm';
  const iconDim = size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5';

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-mono font-extrabold leading-none tracking-tighter ${sizeClass}`}
      style={{ backgroundColor: meta.color, color: meta.fg }}
      title={classification}
    >
      {classification === 'Book' ? (
        <BookOpen className={`${iconDim} stroke-[2.4]`} />
      ) : classification === 'Best' ? (
        <Star className={`${iconDim} fill-current stroke-[1.8]`} />
      ) : classification === 'Excellent' ? (
        <ThumbsUp className={`${iconDim} stroke-[2.4]`} />
      ) : classification === 'Good' ? (
        <Check className={`${iconDim} stroke-[3]`} />
      ) : classification === 'Missed Win' ? (
        <X className={`${iconDim} stroke-[3]`} />
      ) : (
        meta.symbol
      )}
    </span>
  );
};

export const ClassificationMarker: React.FC<{
  classification: MoveClassification;
  showLabel?: boolean;
}> = ({ classification, showLabel = true }) => {
  const meta = CLASSIFICATION_META[classification];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.text}`}>
      <ClassificationCircleIcon classification={classification} size="sm" />
      {showLabel && <span>{classification}</span>}
    </span>
  );
};
