import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { Chess } from 'chess.js';
import {
  buildGroundedMoveSet,
  filterInventedMovesFromProse,
  normalizeSanToken,
  validateVariationAgainstStockfish,
} from './src/chess/coachGrounding';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const GEMINI_TIMEOUT_MS = 22_000;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedTtsKey = '';
let cachedTtsClient: GoogleGenAI | null = null;

function getTtsAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedTtsClient || cachedTtsKey !== apiKey) {
    cachedTtsKey = apiKey;
    cachedTtsClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedTtsClient;
}

/**
 * Sliding-window per-IP rate limiter to protect Express routes and Gemini quota.
 */
function createRateLimiter(opts: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, number[]>();

  // Prune stale IP buckets every 5 minutes
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - opts.windowMs;
    for (const [ip, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) buckets.delete(ip);
      else buckets.set(ip, fresh);
    }
  }, 5 * 60_000);
  cleanupTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - opts.windowMs;
    const history = (buckets.get(ip) || []).filter((t) => t > cutoff);

    if (history.length >= opts.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((history[0] + opts.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
        code: 'RATE_LIMITED',
      });
      return;
    }

    history.push(now);
    buckets.set(ip, history);
    next();
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('AI_TIMEOUT'));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function sanitizeGeminiError(err: unknown, fallbackLabel: string): { status: number; error: string; code: string } {
  const raw = err instanceof Error ? err.message : '';
  if (raw === 'AI_TIMEOUT') {
    return {
      status: 504,
      error: 'AI Coach timed out. Deterministic Stockfish explanation remains available.',
      code: 'AI_TIMEOUT',
    };
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      error: 'AI Coach quota limit reached. Please wait briefly or use Engine-only mode.',
      code: 'QUOTA_EXCEEDED',
    };
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      error: 'AI service permission denied. Engine-based coaching remains available.',
      code: 'GEMINI_PERMISSION_DENIED',
    };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('API key not valid')) {
    return {
      status: 400,
      error: 'Configured Gemini API key was rejected. Engine-based coaching remains available.',
      code: 'API_KEY_INVALID',
    };
  }
  return {
    status: 502,
    error: `${fallbackLabel} Engine-based coaching remains available.`,
    code: 'GEMINI_ERROR',
  };
}

const COACH_VOICE_MAP: Record<string, 'Puck' | 'Charon' | 'Kore' | 'Fenrir' | 'Zephyr'> = {
  maya: 'Kore',
  mateo: 'Puck',
  elena: 'Zephyr',
  viktor: 'Charon',
  aria: 'Kore',
  default: 'Fenrir',
};

const MOOD_STYLE_MAP: Record<string, string> = {
  brilliant: 'Enthusiastic, delighted chess coach praising a brilliant move',
  praise: 'Warm, encouraging, confident chess coach commending a solid move',
  warning: 'Gentle, concerned, instructive chess coach pointing out an inaccuracy or mistake',
  blunder: 'Empathetic, expressive chess coach reacting to a major blunder and guiding the correction',
  thinking: 'Calm, thoughtful, analytical chess coach evaluating candidate moves',
  neutral: 'Clear, friendly, conversational chess coach explaining a move',
};

function validateMentionedMoves(fen: string, candidates: string[]): string[] {
  const valid: string[] = [];
  try {
    const chess = new Chess(fen);
    const legalSan = new Set(chess.moves());
    for (const m of candidates) {
      if (typeof m !== 'string') continue;
      const cleaned = m.replace(/^\d+\.+\s*/, '').trim();
      if (legalSan.has(cleaned) && !valid.includes(cleaned)) {
        valid.push(cleaned);
      }
    }
  } catch {
    return [];
  }
  return valid;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '512kb' }));

  const coachLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  const ttsLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 40 });

  app.get('/api/health', (_req: Request, res: Response) => {
    const ai = getAiClient();
    res.json({ ok: true, aiConfigured: Boolean(ai) });
  });

  app.post('/api/coach/speak', ttsLimiter, async (req: Request, res: Response) => {
    const ttsAi = getTtsAiClient();
    if (!ttsAi) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server for voice narration.',
        code: 'AI_NOT_CONFIGURED',
      });
      return;
    }

    const body = req.body as {
      text?: string;
      mood?: string;
      coachId?: string;
      voiceName?: string;
    };

    const rawText = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!rawText) {
      res.status(400).json({ error: 'Non-empty narration text is required.' });
      return;
    }

    const spokenText = rawText.slice(0, 1200);
    const allowedVoices = new Set(['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr']);
    const mappedVoice = COACH_VOICE_MAP[body.coachId || 'default'] || 'Fenrir';
    const voiceName =
      body.voiceName && allowedVoices.has(body.voiceName) ? body.voiceName : mappedVoice;
    const style = MOOD_STYLE_MAP[body.mood || 'neutral'] || MOOD_STYLE_MAP.neutral;

    try {
      const response = await withTimeout(
        ttsAi.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: spokenText,
                  speechMetadata: {
                    style,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        }),
        GEMINI_TIMEOUT_MS
      );

      const audioPart = response.candidates?.[0]?.content?.parts?.find(
        (part) => part.inlineData?.data
      );
      const base64Audio = audioPart?.inlineData?.data;

      if (!base64Audio) {
        res.status(502).json({
          error: 'Voice narration model returned an empty audio response.',
          code: 'EMPTY_AUDIO',
        });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: audioPart?.inlineData?.mimeType || 'audio/wav',
        voiceName,
      });
    } catch (err) {
      const safe = sanitizeGeminiError(err, 'Voice narration service failed.');
      res.status(safe.status).json({ error: safe.error, code: safe.code });
    }
  });

  app.post('/api/coach/explain', coachLimiter, async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server. Engine-based coaching remains available.',
        code: 'AI_NOT_CONFIGURED',
      });
      return;
    }

    const body = req.body as {
      fen?: string;
      fenAfter?: string;
      playedSan?: string;
      bestMoveSan?: string;
      classification?: string;
      cpBefore?: number;
      cpAfter?: number;
      cpLoss?: number;
      topLines?: Array<{ pvSan: string[]; scoreCp: number | null; mateIn: number | null }>;
      refutationPv?: string[];
      opponentReplyLine?: string[];
      detectedTactics?: Array<{ type: string; description: string }>;
      tacticalMotifs?: Array<{ type: string; description: string }>;
      level?: string;
      question?: string;
    };

    if (!body?.fen || typeof body.fen !== 'string' || body.fen.length > 140) {
      res.status(400).json({ error: 'Valid FEN position is required.' });
      return;
    }

    let chess: Chess;
    try {
      chess = new Chess(body.fen);
    } catch {
      res.status(400).json({ error: 'Invalid FEN position supplied.' });
      return;
    }

    const level =
      body.level === 'beginner' || body.level === 'advanced' ? body.level : 'intermediate';
    const safeQuestion =
      typeof body.question === 'string' ? body.question.trim().slice(0, 400) : '';
    const topLines = (Array.isArray(body.topLines) ? body.topLines : []).slice(0, 3);
    const refutationPv = (
      Array.isArray(body.refutationPv)
        ? body.refutationPv
        : Array.isArray(body.opponentReplyLine)
          ? body.opponentReplyLine
          : []
    )
      .slice(0, 8)
      .map((s) => String(s).trim())
      .filter(Boolean);
    const tactics = (
      Array.isArray(body.detectedTactics)
        ? body.detectedTactics
        : Array.isArray(body.tacticalMotifs)
          ? body.tacticalMotifs
          : []
    ).slice(0, 6);

    const grounded = buildGroundedMoveSet({
      playedSan: body.playedSan,
      bestMoveSan: body.bestMoveSan,
      topLines,
      refutationPv,
    });

    const linesText = topLines
      .map(
        (l, idx) =>
          `Line ${idx + 1}: ${(l.pvSan || []).slice(0, 8).join(' ')} (eval: ${
            l.mateIn !== null ? `M${l.mateIn}` : `${((l.scoreCp ?? 0) / 100).toFixed(2)}`
          })`
      )
      .join('\n');
    const motifsText = tactics
      .map((m) => `${String(m.type).slice(0, 40)}: ${String(m.description).slice(0, 160)}`)
      .join('; ');
    const refutationText = refutationPv.length > 0 ? refutationPv.join(' ') : 'None provided';

    const systemInstruction = `You are a Grandmaster Chess Coach inside Checkmate AI explaining a position to a ${level} player.
STRICT GROUNDING RULES:
1. Rely EXCLUSIVELY on the Stockfish-proven facts provided in the prompt: Top 3 Lines, Refutation PV, Move Classification, and Detected Tactic.
2. NEVER invent, guess, or mention ANY chess move or variation that does not appear verbatim inside the supplied Stockfish Top 3 Lines, Played Move, or Refutation PV.
3. If explaining general board concepts without naming a Stockfish PV move, describe pieces and squares conceptually rather than writing new move notation.
4. Tailor depth to ${level}: beginner (clear everyday language), intermediate (motifs and concrete lines), advanced (precise Stockfish PV comparisons).`;

    const userPrompt = `Position FEN (before move): ${body.fen}
Played Move: ${String(body.playedSan || 'N/A').slice(0, 16)}
Classification: ${String(body.classification || 'Unknown').slice(0, 20)}
Centipawn Eval Before -> After: ${((Number(body.cpBefore) || 0) / 100).toFixed(2)} -> ${((Number(body.cpAfter) || 0) / 100).toFixed(2)} (CP Loss: ${Number(body.cpLoss) || 0})
Detected Tactic: ${motifsText || 'None detected'}
Stockfish Refutation PV (after played move): ${refutationText}
Stockfish Top 3 Lines (before move):
${linesText || 'No PV lines provided'}
${safeQuestion ? `\nPlayer's Specific Question: "${safeQuestion}"` : '\nExplain why the classification happened, the tactical idea, the refutation PV, and compare only the provided top 3 Stockfish lines.'}`;

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: userPrompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                headline: { type: Type.STRING },
                explanation: { type: Type.STRING },
                tacticalIdea: { type: Type.STRING },
                opponentThreats: {
                  type: Type.STRING,
                  description: '1-2 sentences explaining the Stockfish refutation PV without inventing moves.',
                },
                positionalPlan: {
                  type: Type.STRING,
                  description: '1-2 sentences explaining the plan shown in the Stockfish top 3 lines.',
                },
                candidateComparisons: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      moveSan: { type: Type.STRING },
                      evalLabel: { type: Type.STRING },
                      summary: { type: Type.STRING },
                    },
                    required: ['moveSan', 'evalLabel', 'summary'],
                  },
                },
                variations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      movesSan: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: ['label', 'movesSan'],
                  },
                },
                suggestedFocus: { type: Type.STRING },
                recommendedMovesSan: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'headline',
                'explanation',
                'tacticalIdea',
                'opponentThreats',
                'positionalPlan',
                'suggestedFocus',
                'recommendedMovesSan',
              ],
            },
          },
        }),
        GEMINI_TIMEOUT_MS
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        headline?: string;
        explanation?: string;
        tacticalIdea?: string;
        opponentThreats?: string;
        positionalPlan?: string;
        candidateComparisons?: Array<{ moveSan: string; evalLabel: string; summary: string }>;
        variations?: Array<{ label: string; movesSan: string[] }>;
        suggestedFocus?: string;
        recommendedMovesSan?: string[];
      };

      const legalBeforeSet = new Set(chess.moves());
      const validatedMoves = validateMentionedMoves(body.fen, parsed.recommendedMovesSan || []).filter((m) =>
        grounded.topLineFirstMoves.has(normalizeSanToken(m)) || grounded.normalizedSans.has(normalizeSanToken(m))
      );

      const validatedCandidates = (parsed.candidateComparisons || [])
        .filter((c) => {
          if (!c || typeof c.moveSan !== 'string') return false;
          const cleaned = c.moveSan.trim();
          const norm = normalizeSanToken(cleaned);
          return legalBeforeSet.has(cleaned) && grounded.topLineFirstMoves.has(norm);
        })
        .slice(0, 3)
        .map((c) => ({
          moveSan: c.moveSan.trim(),
          evalLabel: String(c.evalLabel || '').slice(0, 20),
          summary: filterInventedMovesFromProse(String(c.summary || '').slice(0, 200), grounded),
        }));

      const validatedVariations = (parsed.variations || [])
        .slice(0, 3)
        .map((v) => {
          const check = validateVariationAgainstStockfish({
            fen: body.fen!,
            fenAfter: body.fenAfter,
            rawMovesSan: v.movesSan || [],
            grounded,
          });
          return {
            label: filterInventedMovesFromProse(String(v.label || 'Stockfish Line').slice(0, 60), grounded),
            movesSan: check.movesSan,
            movesUci: check.movesUci,
          };
        })
        .filter((v) => v.movesUci.length > 0);

      res.json({
        headline: filterInventedMovesFromProse(
          parsed.headline || `${body.playedSan} (${body.classification})`,
          grounded
        ),
        explanation: filterInventedMovesFromProse(parsed.explanation || 'Analysis complete.', grounded),
        tacticalIdea: filterInventedMovesFromProse(parsed.tacticalIdea || '', grounded),
        opponentThreats: filterInventedMovesFromProse(parsed.opponentThreats || '', grounded),
        positionalPlan: filterInventedMovesFromProse(parsed.positionalPlan || '', grounded),
        candidateComparisons: validatedCandidates,
        validatedVariations,
        suggestedFocus: filterInventedMovesFromProse(parsed.suggestedFocus || '', grounded),
        validatedMoves,
        source: 'gemini',
      });
    } catch (err) {
      const safe = sanitizeGeminiError(err, 'AI Coach explanation request failed.');
      res.status(safe.status).json({ error: safe.error, code: safe.code });
    }
  });

  app.post('/api/coach/training-plan', coachLimiter, async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        code: 'AI_NOT_CONFIGURED',
      });
      return;
    }

    const stats = req.body as {
      analyzedGames?: number;
      avgAccuracy?: number;
      avgAcpl?: number;
      blundersPerGame?: number;
      mistakesPerGame?: number;
      bestOpening?: { eco: string; name: string; winRate: number } | null;
      worstOpening?: { eco: string; name: string; winRate: number } | null;
      weaknesses?: {
        tacticalWeaknesses?: Array<{ name: string; count: number }>;
        openingIssues?: number;
        middlegameIssues?: number;
        endgameIssues?: number;
      };
    };

    if (!stats || typeof stats.analyzedGames !== 'number' || !Number.isFinite(stats.analyzedGames)) {
      res.status(400).json({ error: 'Valid player statistics are required.' });
      return;
    }

    const prompt = `Build a personalized chess improvement plan from these real Stockfish-analyzed statistics:
Analyzed Games: ${stats.analyzedGames}
Average Accuracy: ${stats.avgAccuracy ?? 0}%
Average Centipawn Loss: ${stats.avgAcpl ?? 0}
Blunders/Game: ${stats.blundersPerGame ?? 0}, Mistakes/Game: ${stats.mistakesPerGame ?? 0}
Top Tactical Weaknesses: ${(stats.weaknesses?.tacticalWeaknesses || []).slice(0, 6).map((w) => `${w.name} (${w.count})`).join(', ') || 'None recorded yet'}
Errors by Phase: Opening=${stats.weaknesses?.openingIssues ?? 0}, Middlegame=${stats.weaknesses?.middlegameIssues ?? 0}, Endgame=${stats.weaknesses?.endgameIssues ?? 0}
Best Opening: ${stats.bestOpening ? `${stats.bestOpening.eco} ${stats.bestOpening.name} (${stats.bestOpening.winRate}%)` : 'N/A'}
Worst Opening: ${stats.worstOpening ? `${stats.worstOpening.eco} ${stats.worstOpening.name} (${stats.worstOpening.winRate}%)` : 'N/A'}`;

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are a Grandmaster Chess Coach. Create a concrete, encouraging, data-grounded daily training plan strictly based on the player stats provided.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                primaryWeakness: { type: Type.STRING },
                openingRecommendation: { type: Type.STRING },
                tasks: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      category: { type: Type.STRING },
                      description: { type: Type.STRING },
                      targetCount: { type: Type.INTEGER },
                    },
                    required: ['title', 'category', 'description', 'targetCount'],
                  },
                },
              },
              required: ['summary', 'primaryWeakness', 'openingRecommendation', 'tasks'],
            },
          },
        }),
        GEMINI_TIMEOUT_MS
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        summary?: string;
        primaryWeakness?: string;
        openingRecommendation?: string;
        tasks?: Array<{
          title: string;
          category: string;
          description: string;
          targetCount: number;
        }>;
      };

      const allowedCats = new Set(['Tactics', 'Opening', 'Endgame', 'Calculation']);
      const allowedThemes = new Set([
        'hangingPiece',
        'fork',
        'pin',
        'skewer',
        'discoveredAttack',
        'backRankMate',
        'mateIn1',
        'mateIn2',
        'sacrifice',
        'deflection',
        'endgame',
        'opening',
        'short',
      ]);
      res.json({
        id: `plan_${Date.now()}`,
        generatedAt: Date.now(),
        source: 'gemini',
        summary: parsed.summary || 'Custom training plan generated from your analyzed games.',
        primaryWeakness: parsed.primaryWeakness || 'Tactical awareness',
        openingRecommendation: parsed.openingRecommendation || 'Consolidate your main repertoire lines.',
        tasks: (parsed.tasks || []).slice(0, 5).map((t, i) => ({
          id: `task_${Date.now()}_${i}`,
          title: t.title,
          category: allowedCats.has(t.category) ? t.category : 'Tactics',
          description: t.description,
          targetCount: Math.max(1, Math.min(20, t.targetCount || 3)),
          completed: false,
          puzzleTheme: allowedThemes.has((t as { puzzleTheme?: string }).puzzleTheme || '')
            ? (t as { puzzleTheme?: string }).puzzleTheme
            : undefined,
          progressCount: 0,
        })),
      });
    } catch (err) {
      const safe = sanitizeGeminiError(err, 'AI training plan generation failed.');
      res.status(safe.status).json({ error: safe.error, code: safe.code });
    }
  });

  app.post('/api/coach/game-lesson', coachLimiter, async (req: Request, res: Response) => {
    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        code: 'AI_NOT_CONFIGURED',
      });
      return;
    }

    const body = req.body as {
      coachName?: string;
      coachSpecialty?: string;
      coachLevel?: string;
      openingName?: string;
      playerColor?: 'w' | 'b';
      result?: string;
      accuracy?: number;
      acpl?: number;
      mistakes?: Array<{
        ply: number;
        moveNumber: number;
        color: 'w' | 'b';
        playedSan: string;
        bestMoveSan: string;
        classification: string;
        cpLoss: number;
        fenBefore: string;
        phase?: string;
        pvLine?: string;
        motifs?: string[];
      }>;
    };

    if (!body || !Array.isArray(body.mistakes)) {
      res.status(400).json({ error: 'Valid analyzed mistakes array is required.' });
      return;
    }

    const validMistakes = body.mistakes.slice(0, 8).filter((m) => {
      if (!m || typeof m.fenBefore !== 'string' || typeof m.ply !== 'number') return false;
      try {
        new Chess(m.fenBefore);
        return true;
      } catch {
        return false;
      }
    });

    const coachName = String(body.coachName || 'Checkmate AI Coach').slice(0, 60);
    const level =
      body.coachLevel === 'beginner' || body.coachLevel === 'advanced'
        ? body.coachLevel
        : 'intermediate';

    const mistakesPrompt =
      validMistakes.length > 0
        ? validMistakes
            .map(
              (m) =>
                `- Ply ${m.ply} (Move ${m.moveNumber}${m.color === 'w' ? '.' : '...'}): Played ${String(m.playedSan).slice(0, 16)} [${String(m.classification).slice(0, 20)}, -${(Number(m.cpLoss) / 100).toFixed(2)} pawns]. Stockfish Best: ${String(m.bestMoveSan).slice(0, 16)} (${String(m.pvLine || m.bestMoveSan).slice(0, 80)}). Phase: ${String(m.phase || 'middlegame').slice(0, 20)}. Motifs: ${(m.motifs || []).slice(0, 3).join('; ') || 'None'}. FEN: ${m.fenBefore}`
            )
            .join('\n')
        : 'Zero inaccuracies, mistakes, or blunders were played!';

    const prompt = `You are ${coachName} (teaching specialty: ${String(body.coachSpecialty || 'complete chess improvement').slice(0, 80)}, level: ${level}).
You just finished reviewing a game where the student played ${body.playerColor === 'b' ? 'Black' : 'White'} (Result: ${String(body.result || '*').slice(0, 10)}, Opening: ${String(body.openingName || 'Unknown').slice(0, 80)}, Accuracy: ${Number(body.accuracy ?? 0)}%, ACPL: ${Number(body.acpl ?? 0)}).

Stockfish-verified mistakes to teach the student from:
${mistakesPrompt}

Write a warm, clear post-game lesson explaining what went wrong on each flagged move and how to improve. Never invent moves outside Stockfish's best moves or the played moves.`;

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              'You are an encouraging chess coach reviewing a student game strictly grounded in Stockfish facts. Be concrete, clear, and concise.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                summary: { type: Type.STRING },
                turningPoint: { type: Type.STRING },
                keyTakeaway: { type: Type.STRING },
                mistakeLessons: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      ply: { type: Type.INTEGER },
                      whatWentWrong: { type: Type.STRING },
                      betterPlan: { type: Type.STRING },
                      habitTip: { type: Type.STRING },
                    },
                    required: ['ply', 'whatWentWrong', 'betterPlan', 'habitTip'],
                  },
                },
              },
              required: ['summary', 'turningPoint', 'keyTakeaway', 'mistakeLessons'],
            },
          },
        }),
        GEMINI_TIMEOUT_MS
      );

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        summary?: string;
        turningPoint?: string;
        keyTakeaway?: string;
        mistakeLessons?: Array<{
          ply: number;
          whatWentWrong: string;
          betterPlan: string;
          habitTip: string;
        }>;
      };

      const lessonByPly = new Map((parsed.mistakeLessons || []).map((l) => [l.ply, l]));

      res.json({
        coachName,
        summary: parsed.summary || 'Game review ready.',
        turningPoint: parsed.turningPoint || '',
        keyTakeaway: parsed.keyTakeaway || 'Check for undefended pieces and opponent threats before every move.',
        mistakes: validMistakes.map((m) => {
          const item = lessonByPly.get(m.ply);
          return {
            ply: m.ply,
            moveNumber: m.moveNumber,
            color: m.color,
            playedSan: m.playedSan,
            bestMoveSan: m.bestMoveSan,
            classification: m.classification,
            cpLoss: m.cpLoss,
            fenBefore: m.fenBefore,
            whatWentWrong:
              item?.whatWentWrong ||
              `${m.playedSan} conceded ${(m.cpLoss / 100).toFixed(1)} pawns of evaluation.`,
            betterPlan:
              item?.betterPlan || `${m.bestMoveSan} was the strongest continuation (${m.pvLine || m.bestMoveSan}).`,
            habitTip: item?.habitTip || 'Pause to scan checks, captures, and threats before moving.',
          };
        }),
        source: 'gemini',
      });
    } catch (err) {
      const safe = sanitizeGeminiError(err, 'AI lesson generation failed.');
      res.status(safe.status).json({ error: safe.error, code: safe.code });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Checkmate AI server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
