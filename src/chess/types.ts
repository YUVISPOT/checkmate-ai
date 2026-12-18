import type { BoardThemeId } from './boardThemes';

export type PieceColor = 'w' | 'b';

export type MoveClassification =
  | 'Brilliant'
  | 'Great'
  | 'Best'
  | 'Excellent'
  | 'Good'
  | 'Book'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder'
  | 'Missed Win';

export interface EngineLine {
  multipv: number;
  depth: number;
  nodes: number;
  nps: number;
  scoreCp: number | null; // From side-to-move perspective in UCI, normalized to White perspective in EngineEvaluation
  mateIn: number | null;  // Positive = White mates, Negative = Black mates (normalized to White perspective)
  wdl?: [number, number, number]; // [win, draw, loss] permille from White perspective
  pvUci: string[];
  pvSan: string[];
}

export interface EngineConfigSnapshot {
  flavor: string;
  threads: number;
  hashMb: number;
  simd: boolean;
  wdlEnabled: boolean;
}

export interface EngineEvaluation {
  fen: string;
  depth: number;
  nodes: number;
  nps: number;
  bestMoveUci: string;
  bestMoveSan: string;
  scoreCp: number; // Normalized to White perspective (clamped +/- 10000 for mate)
  mateIn: number | null; // Positive = White mates in N, Negative = Black mates in N
  wdl?: [number, number, number]; // White win/draw/loss out of 1000
  lines: EngineLine[];
  engineName: string;
  timestamp: number;
  configUsed?: EngineConfigSnapshot;
  timedOut?: boolean;
}

export type TacticalMotifType =
  | 'Checkmate Threat'
  | 'Missed Mate'
  | 'Hanging Piece'
  | 'Fork'
  | 'Pin'
  | 'Skewer'
  | 'Discovered Attack'
  | 'Missed Capture'
  | 'Material Sacrifice'
  | 'Back Rank Weakness';

export interface TacticalMotif {
  type: TacticalMotifType;
  description: string;
  squares: string[];
  severity: 'info' | 'warning' | 'critical';
}

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface MaterialBalance {
  white: number;
  black: number;
  diff: number; // positive = white ahead
}

export interface AnalyzedMove {
  ply: number; // 1-indexed half-move
  moveNumber: number;
  color: PieceColor;
  san: string;
  uci: string;
  from: string;
  to: string;
  fenBefore: string;
  fenAfter: string;
  evalBefore: EngineEvaluation;
  evalAfter: EngineEvaluation;
  bestMoveUci: string;
  bestMoveSan: string;
  cpBefore: number; // from mover's perspective
  cpAfter: number;  // from mover's perspective
  cpLoss: number;   // >= 0
  winPctBefore: number; // 0-100 from mover's perspective
  winPctAfter: number;  // 0-100 from mover's perspective
  winPctLoss: number;
  wdlBefore?: [number, number, number]; // [win, draw, loss] permille from mover's perspective
  wdlAfter?: [number, number, number];  // [win, draw, loss] permille from mover's perspective
  accuracy: number;     // 0-100
  classification: MoveClassification;
  isBook: boolean;
  isSacrifice?: boolean;
  isCapture: boolean;
  isCheck: boolean;
  isCheckmate: boolean;
  phase: GamePhase;
  materialBefore: MaterialBalance;
  materialAfter: MaterialBalance;
  tacticalMotifs: TacticalMotif[];
  shortExplanation: string;
  suggestedImprovement: string;
}

export interface OpeningInfo {
  eco: string;
  name: string;
  bookPly: number; // Last ply matching known ECO theory
  bookPlies?: number[]; // 1-indexed plies matching known theory
  departurePly: number | null; // First ply leaving known theory
  firstInaccuracyPly: number | null;
  alternatives: string[];
}

export interface GameHeaders {
  event: string;
  site: string;
  date: string;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination?: string;
  timeControl?: string;
  timeCategory?: 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence' | 'unknown';
  eco?: string;
  opening?: string;
  url?: string;
  variant?: string;
  startFen?: string;
}

export type GameSource = 'pgn' | 'upload' | 'chesscom' | 'lichess' | 'sample' | 'coach';

export interface GameRecord {
  id: string;
  source: GameSource;
  importedAt: number;
  analyzedAt?: number;
  pgn: string;
  headers: GameHeaders;
  playerPerspective: PieceColor; // Which side the user identifies with
  moves: Array<{
    ply: number;
    moveNumber: number;
    color: PieceColor;
    san: string;
    uci: string;
    from: string;
    to: string;
    fenBefore: string;
    fenAfter: string;
    isCapture: boolean;
    isCheck: boolean;
    isCheckmate: boolean;
  }>;
  analysis?: {
    depth: number;
    multiPV: number;
    engineName: string;
    engineConfig?: EngineConfigSnapshot;
    whiteAccuracy: number;
    blackAccuracy: number;
    whiteAcpl: number;
    blackAcpl: number;
    opening: OpeningInfo;
    moves: AnalyzedMove[];
    counts: {
      white: Record<MoveClassification, number>;
      black: Record<MoveClassification, number>;
    };
  };
}

export type PuzzleTheme =
  | 'Missed Checkmate'
  | 'Blunder Punish'
  | 'Winning Tactic'
  | 'Hanging Piece'
  | 'Defensive Resource'
  | 'Fork & Double Attack';

export interface PuzzleAttemptRecord {
  timestamp: number;
  solved: boolean;
  solveTimeMs: number;
}

export interface ChessPuzzle {
  id: string;
  gameId: string;
  sourceLabel: string;
  ply: number;
  fen: string;
  playerColor: PieceColor;
  opponentLastMove?: { from: string; to: string; san: string };
  solutionUci: string[]; // Alternating player move, opponent response, player move...
  solutionSan: string[];
  /** Alternative winning first moves (UCI) verified by Stockfish */
  acceptedMovesUci?: string[];
  /** Optional Stockfish re-verification depth */
  verifiedDepth?: number;
  theme: PuzzleTheme;
  evalGainCp: number;
  mateIn: number | null;
  explanation: string;
  hints: string[];
  status: 'unsolved' | 'solved' | 'failed';
  attempts: number;
  solvedCount?: number;
  failedCount?: number;
  totalSolveTimeMs?: number;
  bestSolveTimeMs?: number;
  lastSolveTimeMs?: number;
  solveHistory?: PuzzleAttemptRecord[];
  /** Spaced repetition (SM-2) fields */
  easeFactor?: number;
  intervalDays?: number;
  repetitions?: number;
  nextReviewAt?: number;
  createdAt: number;
  lastPracticedAt?: number;
  isStarter?: boolean;
}

export interface ClassificationThresholds {
  inaccuracyCp: number; // default 50
  mistakeCp: number;    // default 120
  blunderCp: number;    // default 250
}

export type { BoardThemeId };
export type PieceStyleId = 'neo' | 'classic' | 'minimal' | 'cburnett' | 'merida' | 'chessnut';

export interface AnalysisSettings {
  defaultDepth: number; // 18 default, 22, 25, 28
  multiPV: number;      // 1-4 (default 3)
  threads: number;
  hashSizeMb?: number;
  adaptiveDepth?: boolean;
  thresholds: ClassificationThresholds;
  boardTheme: BoardThemeId;
  pieceStyle: PieceStyleId;
  showCoordinates: boolean;
  showBestMoveArrow: boolean;
  showThreatArrows: boolean;
  soundEnabled: boolean;
  playerUsernames: {
    chesscom: string;
    lichess: string;
  };
}

export type CoachLevel = 'beginner' | 'intermediate' | 'advanced';

export interface CoachCandidateComparison {
  moveSan: string;
  evalLabel: string;
  summary: string;
}

export interface CoachValidatedVariation {
  label: string;
  movesSan: string[];
  movesUci: string[];
}

export interface CoachExplanationResponse {
  headline: string;
  explanation: string;
  tacticalIdea: string;
  opponentThreats?: string;
  positionalPlan?: string;
  candidateComparisons?: CoachCandidateComparison[];
  suggestedFocus: string;
  validatedMoves: string[];
  validatedVariations?: CoachValidatedVariation[];
  source: 'gemini' | 'engine-fallback';
  warning?: string;
}

export interface TrainingTask {
  id: string;
  title: string;
  category: 'Tactics' | 'Opening' | 'Endgame' | 'Calculation';
  description: string;
  targetCount: number;
  completed: boolean;
  puzzleTheme?: string;
  progressCount?: number;
}

export interface TrainingPlan {
  id: string;
  generatedAt: number;
  source: 'gemini' | 'engine-fallback';
  summary: string;
  primaryWeakness: string;
  openingRecommendation: string;
  tasks: TrainingTask[];
}

export interface CoachPersona {
  id: 'maya' | 'mateo' | 'elena' | 'viktor' | 'aria';
  name: string;
  title: string;
  elo: number;
  levelLabel: 'Beginner' | 'Intermediate' | 'Club' | 'Advanced' | 'Master';
  coachLevel: CoachLevel;
  specialty: string;
  tagline: string;
  accentHex: string;
  searchDepth: number;
  multiPV: number;
  /** UCI Skill Level (0-20) sent to Stockfish when playing this persona */
  skillLevel: number;
  /** Target UCI_Elo when engine UCI_LimitStrength is supported and >= engine minimum */
  uciElo?: number;
  /** Probability weights across top-k Stockfish lines [1st, 2nd, 3rd, 4th, 5th] */
  pvWeights: number[];
  /** Maximum centipawn drop from best move allowed when picking non-top moves */
  maxSlipCp: number;
  /** Probability of overlooking a >=2-move tactical combination */
  missTwoMoveTacticRate?: number;
  /** Probability of making a mild human-style inaccuracy when lines are too uniform */
  humanErrorRate?: number;
}

export interface GameLessonItem {
  ply: number;
  moveNumber: number;
  color: PieceColor;
  playedSan: string;
  bestMoveSan: string;
  classification: MoveClassification;
  cpLoss: number;
  fenBefore: string;
  whatWentWrong: string;
  betterPlan: string;
  habitTip: string;
}

export interface GameLessonResponse {
  coachName: string;
  summary: string;
  turningPoint: string;
  keyTakeaway: string;
  mistakes: GameLessonItem[];
  source: 'gemini' | 'engine-fallback';
  warning?: string;
}

