import React from 'react';
import type { PieceSymbol } from 'chess.js';
import type { PieceColor, PieceStyleId } from '../chess/types';
import { ChessPieceSvg } from './ChessPieceSvg';

interface CapturedPiecesStripProps {
  pieces: PieceSymbol[];
  capturedColor: PieceColor;
  advantage: number;
  pieceStyle: PieceStyleId;
}

export const CapturedPiecesStrip: React.FC<CapturedPiecesStripProps> = ({
  pieces,
  capturedColor,
  advantage,
  pieceStyle,
}) => {
  if (pieces.length === 0 && advantage <= 0) return null;

  return (
    <div className="flex items-center gap-1.5" data-testid={`captured-strip-${capturedColor}`}>
      {pieces.length > 0 && (
        <div className="flex items-center">
          {pieces.map((p, idx) => (
            <div key={`${p}_${idx}`} className="-ml-1 h-4 w-4 first:ml-0">
              <ChessPieceSvg type={p} color={capturedColor} styleId={pieceStyle} />
            </div>
          ))}
        </div>
      )}
      {advantage > 0 && (
        <span className="font-mono text-xs font-semibold text-slate-300 tabular-nums">
          +{advantage}
        </span>
      )}
    </div>
  );
};
