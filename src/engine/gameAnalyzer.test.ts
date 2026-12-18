import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { DEFAULT_THRESHOLDS } from '../chess/classification';
import type { AnalysisSettings, EngineEvaluation, GameRecord } from '../chess/types';
import { analyzeFullGame } from './gameAnalyzer';
import { stockfishService, type BatchPositionItem } from './stockfishService';

test('analyzeFullGame respects settings.multiPV up to 4 instead of capping at 2', async () => {
  const chess = new Chess();
  const m1 = chess.move('e4');
  const m2 = chess.move('e5');
  const game: GameRecord = {
    id: 'multipv_test',
    source: 'pgn',
    pgn: '1. e4 e5 *',
    playerPerspective: 'w',
    headers: {
      event: 'Test',
      site: 'Local',
      date: '2026-03-01',
      white: 'White',
      black: 'Black',
      result: '*',
    },
    moves: [
      {
        ply: 1,
        moveNumber: 1,
        color: 'w',
        san: m1.san,
        uci: 'e2e4',
        from: 'e2',
        to: 'e4',
        fenBefore: m1.before,
        fenAfter: m1.after,
        isCapture: false,
        isCheck: false,
        isCheckmate: false,
      },
      {
        ply: 2,
        moveNumber: 1,
        color: 'b',
        san: m2.san,
        uci: 'e7e5',
        from: 'e7',
        to: 'e5',
        fenBefore: m2.before,
        fenAfter: m2.after,
        isCapture: false,
        isCheck: false,
        isCheckmate: false,
      },
    ],
    importedAt: 1000,
  };

  const settings: AnalysisSettings = {
    defaultDepth: 12,
    multiPV: 4,
    threads: 1,
    hashSizeMb: 16,
    adaptiveDepth: true,
    thresholds: DEFAULT_THRESHOLDS,
    boardTheme: 'emerald',
    pieceStyle: 'neo',
    showCoordinates: true,
    showBestMoveArrow: true,
    showThreatArrows: true,
    soundEnabled: false,
    playerUsernames: { chesscom: '', lichess: '' },
  };

  const origBatch = stockfishService.analyzePositionsBatch.bind(stockfishService);
  let capturedItems: BatchPositionItem[] = [];

  stockfishService.analyzePositionsBatch = async (items) => {
    capturedItems = items;
    return items.map(
      (item): EngineEvaluation => ({
        fen: item.fen,
        depth: item.depth,
        nodes: 1000,
        nps: 10000,
        bestMoveUci: 'g1f3',
        bestMoveSan: 'Nf3',
        scoreCp: 20,
        mateIn: null,
        lines: Array.from({ length: item.multiPV }, (_, idx) => ({
          multipv: idx + 1,
          depth: item.depth,
          nodes: 1000,
          nps: 10000,
          scoreCp: 20 - idx * 5,
          mateIn: null,
          pvUci: ['g1f3'],
          pvSan: ['Nf3'],
        })),
        engineName: 'Stockfish 19 WASM',
        timestamp: 0,
      })
    );
  };

  try {
    const { analyzedGame } = await analyzeFullGame({ game, settings });
    assert.equal(analyzedGame.analysis?.multiPV, 4);
    assert.equal(capturedItems[capturedItems.length - 1]?.multiPV, 4);
  } finally {
    stockfishService.analyzePositionsBatch = origBatch;
  }
});
