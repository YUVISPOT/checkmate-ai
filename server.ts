import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { Chess } from 'chess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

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
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const ai = getAiClient();
    res.json({ ok: true, aiConfigured: Boolean(ai) });
  });

  app.post('/api/coach/speak', async (req: Request, res: Response) => {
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
      const response = await ttsAi.models.generateContent({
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
      });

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
      const msg = err instanceof Error ? err.message : 'Gemini TTS request failed.';
      const status =
        msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : msg.includes('403') || msg.includes('PERMISSION_DENIED')
            ? 403
            : msg.includes('400') || msg.includes('API_KEY_INVALID')
              ? 400
              : 502;
      res.status(status).json({
        error: msg,
        code: status === 429 ? 'QUOTA_EXCEEDED' : 'GEMINI_TTS_ERROR',
      });
    }
  });

  app.post('/api/coach/explain', async (req: Request, res: Response) => {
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
      playedSan?: string;
      bestMoveSan?: string;
      classification?: string;
      cpBefore?: number;
      cpAfter?: number;
      cpLoss?: number;
      phase?: string;
      materialDiff?: number;
      topLines?: Array<{ pvSan: string[]; scoreCp: number | null; mateIn: number | null }>;
      tacticalMotifs?: Array<{ type: string; description: string }>;
      level?: string;
      question?: string;
      openingName?: string;
    };

    if (!body?.fen || typeof body.fen !== 'string') {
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
    const legalMovesList = chess.moves().slice(0, 30).join(', ');
    const linesText = (body.topLines || [])
      .slice(0, 3)
      .map(
        (l, idx) =>
          `Line ${idx + 1}: ${l.pvSan.slice(0, 6).join(' ')} (eval: ${
            l.mateIn !== null ? `M${l.mateIn}` : `${((l.scoreCp ?? 0) / 100).toFixed(2)}`
          })`
      )
      .join('\n');
    const motifsText = (body.tacticalMotifs || [])
      .map((m) => `${m.type}: ${m.description}`)
      .join('; ');

    const systemInstruction = `You are a Grandmaster Chess Coach inside Checkmate AI.
Your job is to explain Stockfish engine findings in clear human language tailored to a ${level} player.
STRICT RULES:
1. NEVER invent or hallucinate chess evaluations, classifications, or illegal moves. Treat Stockfish's evaluation and lines as absolute truth.
2. Only reference moves that appear in the Stockfish lines, the played move, or the legal moves list for the position.
3. For beginner: avoid deep jargon, explain core principles (king safety, piece development, hanging pieces, center control).
4. For intermediate: explain tactical motifs, tempo, pawn structure, and candidate move comparisons.
5. For advanced: discuss concrete calculation nuances, prophylaxis, imbalances, and endgame/positional plans.
6. Keep responses concise, practical, and directly grounded in the provided position.`;

    const userPrompt = `Position FEN (before move): ${body.fen}
Game Phase: ${body.phase || 'middlegame'}
Opening: ${body.openingName || 'Unknown'}
Material Balance (White - Black pawns): ${body.materialDiff ?? 0}
Played Move: ${body.playedSan || 'N/A'} (Classification: ${body.classification || 'Unknown'})
Stockfish Best Move: ${body.bestMoveSan || 'N/A'}
Evaluation Before (mover perspective): ${((body.cpBefore ?? 0) / 100).toFixed(2)} pawns
Evaluation After (mover perspective): ${((body.cpAfter ?? 0) / 100).toFixed(2)} pawns
Centipawn Loss: ${body.cpLoss ?? 0}
Detected Tactical Motifs: ${motifsText || 'None flagged'}
Stockfish Principal Variations:
${linesText || 'No PV lines provided'}
Sample Legal Moves in FEN: ${legalMovesList}
${body.question ? `\nPlayer's Specific Question: "${body.question}"` : '\nProvide a clear coaching explanation for this move.'}`;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: userPrompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description: 'Short 5-10 word coaching headline summarizing the move.',
              },
              explanation: {
                type: Type.STRING,
                description: '2-4 sentences explaining WHY the move worked or failed based on Stockfish.',
              },
              tacticalIdea: {
                type: Type.STRING,
                description: '1-2 sentences describing the concrete tactical or positional idea.',
              },
              suggestedFocus: {
                type: Type.STRING,
                description: '1 actionable habit or checklist item the player can apply in future games.',
              },
              recommendedMovesSan: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 3 legal SAN moves from the FEN position referenced in your advice.',
              },
            },
            required: ['headline', 'explanation', 'tacticalIdea', 'suggestedFocus', 'recommendedMovesSan'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        headline?: string;
        explanation?: string;
        tacticalIdea?: string;
        suggestedFocus?: string;
        recommendedMovesSan?: string[];
      };

      const validatedMoves = validateMentionedMoves(body.fen, parsed.recommendedMovesSan || []);

      res.json({
        headline: parsed.headline || `${body.playedSan} (${body.classification})`,
        explanation: parsed.explanation || 'Analysis complete.',
        tacticalIdea: parsed.tacticalIdea || '',
        suggestedFocus: parsed.suggestedFocus || '',
        validatedMoves,
        source: 'gemini',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini API request failed.';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
      res.status(status).json({
        error: msg,
        code: status === 429 ? 'QUOTA_EXCEEDED' : 'GEMINI_ERROR',
      });
    }
  });

  app.post('/api/coach/training-plan', async (req: Request, res: Response) => {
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

    if (!stats || typeof stats.analyzedGames !== 'number') {
      res.status(400).json({ error: 'Valid player statistics are required.' });
      return;
    }

    const prompt = `Build a personalized chess improvement plan from these real Stockfish-analyzed statistics:
Analyzed Games: ${stats.analyzedGames}
Average Accuracy: ${stats.avgAccuracy ?? 0}%
Average Centipawn Loss: ${stats.avgAcpl ?? 0}
Blunders/Game: ${stats.blundersPerGame ?? 0}, Mistakes/Game: ${stats.mistakesPerGame ?? 0}
Top Tactical Weaknesses: ${(stats.weaknesses?.tacticalWeaknesses || []).map((w) => `${w.name} (${w.count})`).join(', ') || 'None recorded yet'}
Errors by Phase: Opening=${stats.weaknesses?.openingIssues ?? 0}, Middlegame=${stats.weaknesses?.middlegameIssues ?? 0}, Endgame=${stats.weaknesses?.endgameIssues ?? 0}
Best Opening: ${stats.bestOpening ? `${stats.bestOpening.eco} ${stats.bestOpening.name} (${stats.bestOpening.winRate}%)` : 'N/A'}
Worst Opening: ${stats.worstOpening ? `${stats.worstOpening.eco} ${stats.worstOpening.name} (${stats.worstOpening.winRate}%)` : 'N/A'}`;

    try {
      const response = await ai.models.generateContent({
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
      });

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
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini API request failed.';
      res.status(502).json({ error: msg, code: 'GEMINI_ERROR' });
    }
  });

  app.post('/api/coach/game-lesson', async (req: Request, res: Response) => {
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

    const coachName = (body.coachName || 'Checkmate AI Coach').slice(0, 60);
    const level =
      body.coachLevel === 'beginner' || body.coachLevel === 'advanced'
        ? body.coachLevel
        : 'intermediate';

    const mistakesPrompt =
      validMistakes.length > 0
        ? validMistakes
            .map(
              (m) =>
                `- Ply ${m.ply} (Move ${m.moveNumber}${m.color === 'w' ? '.' : '...'}): Played ${m.playedSan} [${m.classification}, -${(m.cpLoss / 100).toFixed(2)} pawns]. Stockfish Best: ${m.bestMoveSan} (${m.pvLine || m.bestMoveSan}). Phase: ${m.phase || 'middlegame'}. Motifs: ${(m.motifs || []).join('; ') || 'None'}. FEN: ${m.fenBefore}`
            )
            .join('\n')
        : 'Zero inaccuracies, mistakes, or blunders were played!';

    const prompt = `You are ${coachName} (teaching specialty: ${body.coachSpecialty || 'complete chess improvement'}, level: ${level}).
You just finished reviewing a game where the student played ${body.playerColor === 'b' ? 'Black' : 'White'} (Result: ${body.result || '*'}, Opening: ${body.openingName || 'Unknown'}, Accuracy: ${body.accuracy ?? 0}%, ACPL: ${body.acpl ?? 0}).

Stockfish-verified mistakes to teach the student from:
${mistakesPrompt}

Write a warm, clear, Chess.com-coach-style post-game lesson explaining what went wrong on each flagged move and how to improve. Never invent moves outside Stockfish's best moves or the played moves.`;

    try {
      const response = await ai.models.generateContent({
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
              summary: {
                type: Type.STRING,
                description: '2-3 sentence overall review of how the student played this game.',
              },
              turningPoint: {
                type: Type.STRING,
                description: '1-2 sentences identifying the single biggest turning point of the game.',
              },
              keyTakeaway: {
                type: Type.STRING,
                description: '1 concrete habit for the student to practice next game.',
              },
              mistakeLessons: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    ply: { type: Type.INTEGER },
                    whatWentWrong: {
                      type: Type.STRING,
                      description: '1-2 plain-language sentences explaining why the played move hurt the position.',
                    },
                    betterPlan: {
                      type: Type.STRING,
                      description: '1-2 sentences explaining why Stockfish best move works.',
                    },
                    habitTip: {
                      type: Type.STRING,
                      description: '1 short actionable rule of thumb.',
                    },
                  },
                  required: ['ply', 'whatWentWrong', 'betterPlan', 'habitTip'],
                },
              },
            },
            required: ['summary', 'turningPoint', 'keyTakeaway', 'mistakeLessons'],
          },
        },
      });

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
      const msg = err instanceof Error ? err.message : 'Gemini API request failed.';
      const status = msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') ? 429 : 502;
      res.status(status).json({
        error: msg,
        code: status === 429 ? 'QUOTA_EXCEEDED' : 'GEMINI_ERROR',
      });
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
