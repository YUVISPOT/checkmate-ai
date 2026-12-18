import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  computeArrowGeometry,
  getAnnotationColorFromModifiers,
  toggleUserArrow,
  toggleUserHighlight,
  type BoardAnnotationArrow,
  type BoardAnnotationHighlight,
} from '../chess/boardArrows';
import { getBoardTheme, WOOD_GRAIN_OVERLAY } from '../chess/boardThemes';
import type { BoardThemeId, MoveClassification, PieceColor, PieceStyleId } from '../chess/types';
import { ChessPieceSvg } from './ChessPieceSvg';
import { ClassificationCircleIcon } from './ClassificationBadge';

export type BoardArrow = BoardAnnotationArrow;

interface ChessboardProps {
  fen: string;
  orientation?: PieceColor;
  interactive?: boolean;
  showCoordinates?: boolean;
  theme?: BoardThemeId;
  pieceStyle?: PieceStyleId;
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  badge?: { square: string; classification: MoveClassification } | null;
  highlightSquares?: string[];
  onMove?: (move: { from: string; to: string; promotion?: PieceSymbol }) => boolean | void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'];
export const DRAG_THRESHOLD_PX = 6;

export function hasExceededDragThreshold(
  startX: number,
  startY: number,
  currentX: number,
  currentY: number,
  threshold = DRAG_THRESHOLD_PX
): boolean {
  return Math.hypot(currentX - startX, currentY - startY) >= threshold;
}

export const Chessboard: React.FC<ChessboardProps> = ({
  fen,
  orientation = 'w',
  interactive = true,
  showCoordinates = true,
  theme = 'emerald',
  pieceStyle = 'neo',
  lastMove = null,
  arrows = [],
  badge = null,
  highlightSquares = [],
  onMove,
}) => {
  const boardRef = useRef<HTMLDivElement>(null);
  const pointerSessionRef = useRef<{
    pointerId: number;
    from: Square;
    piece: { type: PieceSymbol; color: PieceColor };
    startX: number;
    startY: number;
    isDragging: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [dragState, setDragState] = useState<{
    from: Square;
    piece: { type: PieceSymbol; color: PieceColor };
    x: number;
    y: number;
  } | null>(null);
  const [userArrows, setUserArrows] = useState<BoardAnnotationArrow[]>([]);
  const [userHighlights, setUserHighlights] = useState<BoardAnnotationHighlight[]>([]);
  const [rightDrag, setRightDrag] = useState<{
    from: Square;
    current: Square;
    arrowColor: string;
    highlightColor: string;
  } | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square; color: PieceColor } | null>(null);

  useEffect(() => {
    setSelectedSquare(null);
    setDragState(null);
    setPendingPromotion(null);
    pointerSessionRef.current = null;
    suppressNextClickRef.current = false;
    setUserArrows([]);
    setUserHighlights([]);
    setRightDrag(null);
  }, [fen]);

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const colors = getBoardTheme(theme);
  const turn = chess.turn();
  const inCheck = chess.inCheck();

  const kingInCheckSquare = useMemo(() => {
    if (!inCheck) return null;
    const b = chess.board();
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const cell = b[r][f];
        if (cell && cell.type === 'k' && cell.color === turn) {
          return `${FILES[f]}${RANKS[r]}`;
        }
      }
    }
    return null;
  }, [chess, inCheck, turn]);

  const legalTargets = useMemo(() => {
    if (!selectedSquare || !interactive) return new Map<string, boolean>();
    const moves = chess.moves({ square: selectedSquare, verbose: true });
    const map = new Map<string, boolean>();
    for (const m of moves) {
      map.set(m.to, Boolean(m.captured));
    }
    return map;
  }, [chess, selectedSquare, interactive]);

  const userHighlightMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of userHighlights) {
      map.set(h.square, h.color);
    }
    return map;
  }, [userHighlights]);

  const combinedArrows = useMemo(() => {
    const list: BoardAnnotationArrow[] = [...arrows, ...userArrows];
    if (rightDrag && rightDrag.current !== rightDrag.from) {
      list.push({
        from: rightDrag.from,
        to: rightDrag.current,
        color: rightDrag.arrowColor,
        opacity: 0.55,
      });
    }
    return list;
  }, [arrows, userArrows, rightDrag]);

  const displayFiles = orientation === 'w' ? FILES : [...FILES].reverse();
  const displayRanks = orientation === 'w' ? RANKS : [...RANKS].reverse();

  const tryExecuteMove = (from: Square, to: Square) => {
    if (!onMove || !interactive) return;
    const legalMoves = chess.moves({ square: from, verbose: true });
    const candidates = legalMoves.filter((m) => m.to === to);
    if (candidates.length === 0) return;

    const needsPromo = candidates.some((m) => Boolean(m.promotion));
    if (needsPromo) {
      setPendingPromotion({ from, to, color: chess.turn() });
      setSelectedSquare(null);
      return;
    }

    onMove({ from, to });
    setSelectedSquare(null);
  };

  const getSquareFromPointer = (clientX: number, clientY: number): Square | null => {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    if (relX < 0 || relY < 0 || relX > rect.width || relY > rect.height) return null;
    const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
    const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
    return `${displayFiles[col]}${displayRanks[row]}` as Square;
  };

  const handleSquareClick = (sq: Square) => {
    if (!interactive) return;
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (selectedSquare === sq) {
      setSelectedSquare(null);
      return;
    }

    if (selectedSquare && legalTargets.has(sq)) {
      tryExecuteMove(selectedSquare, sq);
      return;
    }

    const piece = chess.get(sq);
    if (piece && piece.color === turn) {
      setSelectedSquare(sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const handleBoardPointerDown = (e: React.PointerEvent) => {
    if (e.button === 0) {
      if (userArrows.length > 0) setUserArrows([]);
      if (userHighlights.length > 0) setUserHighlights([]);
      return;
    }

    if (e.button === 2) {
      e.preventDefault();
      const sq = getSquareFromPointer(e.clientX, e.clientY);
      if (!sq) return;
      setRightDrag({
        from: sq,
        current: sq,
        arrowColor: getAnnotationColorFromModifiers(e, 'arrow'),
        highlightColor: getAnnotationColorFromModifiers(e, 'highlight'),
      });
      try {
        boardRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events may not have an active pointerId
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent, sq: Square) => {
    if (!interactive || e.button !== 0) return;
    const piece = chess.get(sq);
    if (!piece || piece.color !== turn) return;

    // Defer selection/drag activation until either click completes (<6px) or drag threshold (>=6px) is crossed
    pointerSessionRef.current = {
      pointerId: e.pointerId,
      from: sq,
      piece: { type: piece.type, color: piece.color },
      startX: e.clientX,
      startY: e.clientY,
      isDragging: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (rightDrag) {
      const sq = getSquareFromPointer(e.clientX, e.clientY);
      if (sq && sq !== rightDrag.current) {
        setRightDrag((prev) => (prev ? { ...prev, current: sq } : null));
      }
    }
    const session = pointerSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    if (!session.isDragging) {
      if (!hasExceededDragThreshold(session.startX, session.startY, e.clientX, e.clientY)) {
        return;
      }
      session.isDragging = true;
      setSelectedSquare(session.from);
      setDragState({
        from: session.from,
        piece: session.piece,
        x: e.clientX,
        y: e.clientY,
      });
      try {
        boardRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events may not have an active pointerId
      }
      return;
    }

    setDragState((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (rightDrag && (e.button === 2 || e.buttons === 0)) {
      const targetSq = getSquareFromPointer(e.clientX, e.clientY) ?? rightDrag.current;
      if (targetSq === rightDrag.from) {
        setUserHighlights((prev) => toggleUserHighlight(prev, targetSq, rightDrag.highlightColor));
      } else {
        setUserArrows((prev) => toggleUserArrow(prev, rightDrag.from, targetSq, rightDrag.arrowColor));
      }
      setRightDrag(null);
      try {
        if (boardRef.current?.hasPointerCapture(e.pointerId)) {
          boardRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore capture release errors
      }
    }

    const session = pointerSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    pointerSessionRef.current = null;

    if (!session.isDragging) {
      return;
    }

    suppressNextClickRef.current = true;
    window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, 50);

    try {
      if (boardRef.current?.hasPointerCapture(session.pointerId)) {
        boardRef.current.releasePointerCapture(session.pointerId);
      }
    } catch {
      // Ignore capture release errors
    }

    const targetSq = getSquareFromPointer(e.clientX, e.clientY);
    if (targetSq && targetSq !== session.from) {
      tryExecuteMove(session.from, targetSq);
    }
    setDragState(null);
  };

  const handlePointerCancel = (e: React.PointerEvent) => {
    if (rightDrag) {
      setRightDrag(null);
    }
    const session = pointerSessionRef.current;
    if (session && session.pointerId === e.pointerId) {
      pointerSessionRef.current = null;
      setDragState(null);
    }
    try {
      if (boardRef.current?.hasPointerCapture(e.pointerId)) {
        boardRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors
    }
  };

  return (
    <div
      className="relative aspect-square w-full select-none"
      data-testid="chessboard"
      data-board-theme={colors.id}
      data-user-arrows={userArrows.length}
      data-user-highlights={userHighlights.length}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (userArrows.length > 0 || userHighlights.length > 0)) {
          setUserArrows([]);
          setUserHighlights([]);
        }
      }}
    >
      <div
        ref={boardRef}
        className="grid h-full w-full touch-none grid-cols-8 grid-rows-8 overflow-hidden rounded-md border border-[#2c353d] shadow-lg"
        onPointerDown={handleBoardPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      >
        {displayRanks.map((rank, rIdx) =>
          displayFiles.map((file, fIdx) => {
            const sq = `${file}${rank}` as Square;
            const isLight = (FILES.indexOf(file) + RANKS.indexOf(rank)) % 2 === 0;
            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isSelected = selectedSquare === sq;
            const isTarget = legalTargets.has(sq);
            const isCaptureTarget = legalTargets.get(sq) === true;
            const isHighlighted = highlightSquares.includes(sq);
            const userHlColor = userHighlightMap.get(sq);
            const isKingCheck = kingInCheckSquare === sq;
            const piece = chess.get(sq);
            const isDraggingOrigin = dragState?.from === sq;
            const showBadge = badge && badge.square === sq;

            const bgColor = isSelected
              ? '#b9ca52'
              : isLast
                ? isLight
                  ? colors.lastLight
                  : colors.lastDark
                : isLight
                  ? colors.light
                  : colors.dark;

            return (
              <button
                key={sq}
                type="button"
                aria-label={`Square ${sq}${piece ? ` ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}` : ''}`}
                onClick={() => handleSquareClick(sq)}
                onPointerDown={(e) => handlePointerDown(e, sq)}
                style={{
                  backgroundColor: bgColor,
                  backgroundImage: colors.woodGrain ? WOOD_GRAIN_OVERLAY : undefined,
                }}
                className="relative flex items-center justify-center p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
              >
                {isKingCheck && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    style={{
                      background: 'radial-gradient(circle, rgba(239,68,68,0.85) 0%, rgba(239,68,68,0.35) 55%, transparent 78%)',
                    }}
                  />
                )}

                {isHighlighted && (
                  <div className="pointer-events-none absolute inset-0 ring-2 ring-inset ring-amber-400/90 bg-amber-400/20" />
                )}

                {userHlColor && (
                  <div
                    className="pointer-events-none absolute inset-0"
                    data-testid={`highlight-${sq}`}
                    style={{ backgroundColor: userHlColor, opacity: 0.62 }}
                  />
                )}

                {/* Coordinates */}
                {showCoordinates && fIdx === 0 && (
                  <span
                    style={{ color: isLight ? colors.coordOnLight : colors.coordOnDark }}
                    className="pointer-events-none absolute top-0.5 left-1 font-mono text-[10px] font-bold leading-none opacity-85"
                  >
                    {rank}
                  </span>
                )}
                {showCoordinates && rIdx === 7 && (
                  <span
                    style={{ color: isLight ? colors.coordOnLight : colors.coordOnDark }}
                    className="pointer-events-none absolute right-1 bottom-0.5 font-mono text-[10px] font-bold leading-none opacity-85"
                  >
                    {file}
                  </span>
                )}

                {/* Piece + Classification Symbol on Piece */}
                {piece && !isDraggingOrigin && (
                  <div className="relative z-10 h-[86%] w-[86%] transition-transform duration-75">
                    <ChessPieceSvg type={piece.type} color={piece.color} styleId={pieceStyle} />
                    {showBadge && badge && (
                      <div
                        data-testid={`piece-badge-${sq}`}
                        className="pointer-events-none absolute -top-1 -right-1 z-30"
                      >
                        <ClassificationCircleIcon classification={badge.classification} size="board" />
                      </div>
                    )}
                  </div>
                )}

                {!piece && showBadge && badge && (
                  <div
                    data-testid={`piece-badge-${sq}`}
                    className="pointer-events-none absolute top-0.5 right-0.5 z-30"
                  >
                    <ClassificationCircleIcon classification={badge.classification} size="board" />
                  </div>
                )}

                {/* Legal Move Indicators */}
                {isTarget && !isCaptureTarget && (
                  <div className="pointer-events-none absolute z-20 h-[28%] w-[28%] rounded-full bg-black/25" />
                )}
                {isTarget && isCaptureTarget && (
                  <div className="pointer-events-none absolute z-20 h-[84%] w-[84%] rounded-full border-[5px] border-black/25" />
                )}
              </button>
            );
          })
        )}
      </div>

      {/* SVG Arrows Overlay */}
      {combinedArrows.length > 0 && (
        <svg
          viewBox="0 0 800 800"
          className="pointer-events-none absolute inset-0 z-20 h-full w-full"
          aria-hidden="true"
          data-testid="board-arrows-svg"
        >
          {combinedArrows.map((arrow, idx) => {
            const geom = computeArrowGeometry(arrow.from, arrow.to, orientation);
            if (!geom) return null;
            return (
              <path
                key={`${arrow.from}_${arrow.to}_${arrow.color}_${idx}`}
                d={geom.polygonD}
                fill={arrow.color}
                opacity={arrow.opacity ?? 0.88}
              />
            );
          })}
        </svg>
      )}

      {/* Dragging Piece Ghost */}
      {dragState && (
        <div
          className="pointer-events-none fixed z-50 h-14 w-14 -translate-x-1/2 -translate-y-1/2"
          style={{ left: dragState.x, top: dragState.y }}
        >
          <ChessPieceSvg type={dragState.piece.type} color={dragState.piece.color} styleId={pieceStyle} />
        </div>
      )}

      {/* Promotion Picker Overlay */}
      {pendingPromotion && (
        <div
          className="absolute inset-0 z-40 flex items-center justify-center rounded-md bg-black/65 backdrop-blur-[2px]"
          role="dialog"
          aria-label="Choose promotion piece"
        >
          <div className="flex items-center gap-2 rounded-lg border border-[#2f3942] bg-[#161b20] p-3 shadow-2xl">
            {(['q', 'r', 'b', 'n'] as PieceSymbol[]).map((p) => (
              <button
                key={p}
                type="button"
                aria-label={`Promote to ${p}`}
                onClick={() => {
                  onMove?.({ from: pendingPromotion.from, to: pendingPromotion.to, promotion: p });
                  setPendingPromotion(null);
                }}
                className="flex h-14 w-14 items-center justify-center rounded-md border border-[#2c353d] bg-[#1f262c] p-1.5 transition-colors hover:border-emerald-500 hover:bg-[#27313a]"
              >
                <ChessPieceSvg type={p} color={pendingPromotion.color} styleId={pieceStyle} />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPendingPromotion(null)}
              className="ml-1 rounded px-2 py-1 text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
