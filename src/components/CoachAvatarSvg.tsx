import React, { useEffect, useId, useMemo, useState } from 'react';
import type { CoachPersona } from '../chess/types';

export type CoachMood =
  | 'neutral'
  | 'praise'
  | 'brilliant'
  | 'warning'
  | 'blunder'
  | 'thinking';

export type CoachGaze = 'auto' | 'user' | 'board' | 'up';

interface CoachAvatarSvgProps {
  className?: string;
  mood?: CoachMood;
  isSpeaking?: boolean;
  speechLevel?: number; // 0..1 live audio RMS
  gaze?: CoachGaze;
  coachId?: CoachPersona['id'];
  showSoundWave?: boolean;
}

interface PersonaLook {
  skin: string;
  skinShadow: string;
  hair: string;
  hairHighlight: string;
  iris: string;
  hasBeard: boolean;
  glassesStyle: 'rect' | 'round' | 'none';
  defaultHoodie: string;
  defaultHoodieShadow: string;
  hairStyle: 'short' | 'wavy' | 'bob' | 'slick' | 'crown';
}

const PERSONA_LOOKS: Record<CoachPersona['id'] | 'default', PersonaLook> = {
  default: {
    skin: '#f2c09e',
    skinShadow: '#cf936e',
    hair: '#3e2c23',
    hairHighlight: '#574034',
    iris: '#1e293b',
    hasBeard: true,
    glassesStyle: 'rect',
    defaultHoodie: '#881c24',
    defaultHoodieShadow: '#641319',
    hairStyle: 'short',
  },
  maya: {
    skin: '#e0a27a',
    skinShadow: '#bf7f58',
    hair: '#2a1d17',
    hairHighlight: '#4b342a',
    iris: '#2c1e16',
    hasBeard: false,
    glassesStyle: 'round',
    defaultHoodie: '#047857',
    defaultHoodieShadow: '#065f46',
    hairStyle: 'bob',
  },
  mateo: {
    skin: '#eab58e',
    skinShadow: '#c78c65',
    hair: '#261c18',
    hairHighlight: '#47362e',
    iris: '#1f2937',
    hasBeard: true,
    glassesStyle: 'rect',
    defaultHoodie: '#0369a1',
    defaultHoodieShadow: '#075985',
    hairStyle: 'wavy',
  },
  elena: {
    skin: '#f6ccb0',
    skinShadow: '#d49d7d',
    hair: '#5c3322',
    hairHighlight: '#7c4832',
    iris: '#334155',
    hasBeard: false,
    glassesStyle: 'round',
    defaultHoodie: '#6d28d9',
    defaultHoodieShadow: '#5b21b6',
    hairStyle: 'bob',
  },
  viktor: {
    skin: '#eec3a5',
    skinShadow: '#c99473',
    hair: '#475569',
    hairHighlight: '#94a3b8',
    iris: '#1e293b',
    hasBeard: true,
    glassesStyle: 'rect',
    defaultHoodie: '#b45309',
    defaultHoodieShadow: '#92400e',
    hairStyle: 'slick',
  },
  aria: {
    skin: '#f4c7aa',
    skinShadow: '#cf9574',
    hair: '#1e1b2e',
    hairHighlight: '#4338ca',
    iris: '#1e1b4b',
    hasBeard: false,
    glassesStyle: 'none',
    defaultHoodie: '#be123c',
    defaultHoodieShadow: '#9f1239',
    hairStyle: 'crown',
  },
};

export const CoachAvatarSvg: React.FC<CoachAvatarSvgProps> = ({
  className = 'h-14 w-14',
  mood = 'neutral',
  isSpeaking = false,
  speechLevel = 0,
  gaze = 'auto',
  coachId,
  showSoundWave = true,
}) => {
  const uid = useId().replace(/:/g, '');
  const leftEyeClipId = `coach-eye-l-${uid}`;
  const rightEyeClipId = `coach-eye-r-${uid}`;

  const [isBlinking, setIsBlinking] = useState(false);
  const [saccadeOffset, setSaccadeOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [speakPhase, setSpeakPhase] = useState(0);

  const look = PERSONA_LOOKS[coachId || 'default'] || PERSONA_LOOKS.default;

  // Natural blinking loop (randomized intervals + occasional double blink)
  useEffect(() => {
    let blinkTimeout: number | undefined;
    let openTimeout: number | undefined;
    let doubleTimeout: number | undefined;
    let active = true;

    const scheduleBlink = () => {
      if (!active) return;
      const delay = mood === 'thinking' ? 2200 + Math.random() * 2400 : 2800 + Math.random() * 2800;
      blinkTimeout = window.setTimeout(() => {
        if (!active) return;
        setIsBlinking(true);
        openTimeout = window.setTimeout(() => {
          if (!active) return;
          setIsBlinking(false);
          if (Math.random() < 0.22) {
            doubleTimeout = window.setTimeout(() => {
              if (!active) return;
              setIsBlinking(true);
              openTimeout = window.setTimeout(() => {
                if (active) setIsBlinking(false);
                scheduleBlink();
              }, 115);
            }, 130);
          } else {
            scheduleBlink();
          }
        }, 125);
      }, delay);
    };

    scheduleBlink();
    return () => {
      active = false;
      window.clearTimeout(blinkTimeout);
      window.clearTimeout(openTimeout);
      window.clearTimeout(doubleTimeout);
    };
  }, [mood]);

  // Expressive eye movements & micro-saccades
  useEffect(() => {
    let timer: number | undefined;
    let active = true;

    const pickTarget = (): { x: number; y: number } => {
      if (gaze === 'board') {
        return { x: -2.1 + (Math.random() - 0.5) * 0.4, y: 0.25 + (Math.random() - 0.5) * 0.3 };
      }
      if (gaze === 'up') {
        return { x: (Math.random() - 0.5) * 2.2, y: -1.5 };
      }
      if (gaze === 'user') {
        return { x: (Math.random() - 0.5) * 0.7, y: (Math.random() - 0.5) * 0.5 };
      }

      // Auto gaze driven by emotion & speaking state
      if (mood === 'thinking') {
        const spots = [
          { x: -2.0, y: -1.4 },
          { x: 1.9, y: -1.3 },
          { x: -2.2, y: 0.3 },
          { x: 0.2, y: -1.6 },
        ];
        return spots[Math.floor(Math.random() * spots.length)];
      }

      if (isSpeaking) {
        // Alternate eye contact with quick glances toward the chessboard
        return Math.random() < 0.7
          ? { x: (Math.random() - 0.5) * 0.8, y: (Math.random() - 0.5) * 0.5 }
          : { x: -2.0, y: 0.35 };
      }

      if (mood === 'warning' || mood === 'blunder') {
        return Math.random() < 0.55
          ? { x: -1.9, y: 0.45 }
          : { x: (Math.random() - 0.5) * 0.6, y: 0.1 };
      }

      if (mood === 'brilliant' || mood === 'praise') {
        return Math.random() < 0.75
          ? { x: (Math.random() - 0.5) * 0.8, y: -0.25 }
          : { x: -1.6, y: 0.15 };
      }

      const idleSpots = [
        { x: 0, y: 0 },
        { x: -1.5, y: 0.2 },
        { x: 0.8, y: -0.2 },
        { x: -0.4, y: 0.1 },
      ];
      return idleSpots[Math.floor(Math.random() * idleSpots.length)];
    };

    const loop = () => {
      if (!active) return;
      setSaccadeOffset(pickTarget());
      const nextDelay =
        mood === 'thinking'
          ? 900 + Math.random() * 1100
          : isSpeaking
            ? 1100 + Math.random() * 1400
            : 1800 + Math.random() * 2000;
      timer = window.setTimeout(loop, nextDelay);
    };

    loop();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mood, gaze, isSpeaking]);

  // Subtle syllable modulation phase while speaking so mouth shape feels articulated
  useEffect(() => {
    if (!isSpeaking) {
      setSpeakPhase(0);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      setSpeakPhase((now - start) * 0.018);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [isSpeaking]);

  const hoodieColor = useMemo(() => {
    if (coachId) return look.defaultHoodie;
    if (mood === 'brilliant') return '#059669';
    if (mood === 'praise') return '#0d9488';
    if (mood === 'warning') return '#b45309';
    if (mood === 'blunder') return '#b91c1c';
    if (mood === 'thinking') return '#0284c7';
    return look.defaultHoodie;
  }, [coachId, look.defaultHoodie, mood]);

  const hoodieShadow = useMemo(() => {
    if (coachId) return look.defaultHoodieShadow;
    if (mood === 'brilliant') return '#047857';
    if (mood === 'praise') return '#0f766e';
    if (mood === 'warning') return '#92400e';
    if (mood === 'blunder') return '#991b1b';
    if (mood === 'thinking') return '#0369a1';
    return look.defaultHoodieShadow;
  }, [coachId, look.defaultHoodieShadow, mood]);

  // Head tilt & subtle emphasis bounce
  const headTransform = useMemo(() => {
    if (isSpeaking) {
      const nodY = -Math.min(1.6, speechLevel * 2.2);
      const tilt =
        mood === 'brilliant'
          ? 2.2
          : mood === 'warning' || mood === 'blunder'
            ? -2.0
            : Math.sin(speakPhase * 0.35) * 1.4;
      return `translate(0, ${nodY.toFixed(2)}) rotate(${tilt.toFixed(2)} 50 56)`;
    }
    if (mood === 'thinking') return 'rotate(-3 50 56)';
    if (mood === 'brilliant') return 'translate(0, -1) rotate(2 50 56)';
    if (mood === 'blunder') return 'translate(0, -1.2) rotate(-2.5 50 56)';
    return 'rotate(0 50 56)';
  }, [isSpeaking, speechLevel, mood, speakPhase]);

  // Eyebrow transformations per emotion + conversational lift
  const browLift = isSpeaking ? -Math.min(1.8, speechLevel * 2.4) : 0;
  const leftBrowTransform = useMemo(() => {
    if (mood === 'brilliant') return `translate(0, ${(-2.2 + browLift * 0.5).toFixed(2)}) rotate(-5 40 34)`;
    if (mood === 'praise') return `translate(0, ${(-1.1 + browLift * 0.6).toFixed(2)}) rotate(-2 40 34)`;
    if (mood === 'thinking') return `translate(0, ${(-1.8 + browLift * 0.4).toFixed(2)}) rotate(-6 40 34)`;
    if (mood === 'warning') return `translate(0, ${(-0.6 + browLift * 0.4).toFixed(2)}) rotate(-9 40 34)`;
    if (mood === 'blunder') return `translate(0, ${(-2.5 + browLift * 0.4).toFixed(2)}) rotate(-11 40 34)`;
    return `translate(0, ${browLift.toFixed(2)})`;
  }, [mood, browLift]);

  const rightBrowTransform = useMemo(() => {
    if (mood === 'brilliant') return `translate(0, ${(-2.2 + browLift * 0.5).toFixed(2)}) rotate(5 60 34)`;
    if (mood === 'praise') return `translate(0, ${(-1.1 + browLift * 0.6).toFixed(2)}) rotate(2 60 34)`;
    if (mood === 'thinking') return `translate(0, ${(1.1 + browLift * 0.4).toFixed(2)}) rotate(6 60 34)`;
    if (mood === 'warning') return `translate(0, ${(-0.6 + browLift * 0.4).toFixed(2)}) rotate(9 60 34)`;
    if (mood === 'blunder') return `translate(0, ${(-2.5 + browLift * 0.4).toFixed(2)}) rotate(11 60 34)`;
    return `translate(0, ${browLift.toFixed(2)})`;
  }, [mood, browLift]);

  // Eye socket height & pupil scale per emotion
  const eyeScaleY = isBlinking
    ? 0.08
    : mood === 'thinking'
      ? 0.82
      : mood === 'warning'
        ? 0.9
        : mood === 'blunder'
          ? 1.18
          : mood === 'brilliant'
            ? 1.08
            : 1;

  const pupilRadius = mood === 'blunder' ? 1.85 : mood === 'brilliant' ? 2.45 : 2.15;

  // Dynamic mouth opening when speaking
  const clampedSpeech = Math.max(0, Math.min(1, speechLevel));
  const articulatedOpen = isSpeaking
    ? Math.max(0.18, Math.min(1, clampedSpeech * 0.95 + 0.14 * Math.abs(Math.sin(speakPhase))))
    : 0;
  const mouthOpenRy = 1.1 + articulatedOpen * 3.1;
  const mouthOpenRx = 4.2 + (mood === 'blunder' ? -0.9 : articulatedOpen * 1.4);

  return (
    <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
      <defs>
        <clipPath id={leftEyeClipId}>
          <ellipse cx="40.5" cy="40.5" rx="5.2" ry="3.7" />
        </clipPath>
        <clipPath id={rightEyeClipId}>
          <ellipse cx="59.5" cy="40.5" rx="5.2" ry="3.7" />
        </clipPath>
      </defs>

      {/* Subtle Speaking Sound-Wave Arcs */}
      {showSoundWave && isSpeaking && (
        <g opacity={0.45 + clampedSpeech * 0.5}>
          <path
            d="M 80,22 Q 86,28 80,34"
            fill="none"
            stroke="#34d399"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {clampedSpeech > 0.2 && (
            <path
              d="M 84,18 Q 93,28 84,38"
              fill="none"
              stroke="#34d399"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          )}
        </g>
      )}

      {/* Shoulders / Hoodie */}
      <path
        d="M 12,98 C 14,76 28,67 50,67 C 72,67 86,76 88,98 Z"
        fill={hoodieColor}
        style={{ transition: 'fill 260ms ease' }}
      />
      <path
        d="M 28,71 Q 50,83 72,71 L 68,98 H 32 Z"
        fill={hoodieShadow}
        opacity="0.45"
        style={{ transition: 'fill 260ms ease' }}
      />

      {/* Neck */}
      <rect x="41" y="57" width="18" height="16" rx="7" fill={look.skinShadow} />
      <path d="M 41,62 Q 50,67 59,62 V 57 H 41 Z" fill="#a86f4c" opacity="0.4" />

      {/* Animated Head Group */}
      <g
        transform={headTransform}
        style={{ transition: isSpeaking ? 'transform 90ms linear' : 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)' }}
      >
        {/* Back Hair for longer hair styles */}
        {look.hairStyle === 'bob' && (
          <path
            d="M 25,35 C 24,52 25,65 32,70 H 68 C 75,65 76,52 75,35 C 74,20 62,13 50,13 C 38,13 26,20 25,35 Z"
            fill={look.hair}
          />
        )}
        {look.hairStyle === 'crown' && (
          <path
            d="M 24,38 C 22,55 24,69 32,72 H 68 C 76,69 78,55 76,38 C 75,18 63,11 50,11 C 37,11 25,18 24,38 Z"
            fill={look.hair}
          />
        )}

        {/* Ears */}
        <circle cx="29" cy="44" r="5.3" fill={look.skinShadow} />
        <circle cx="71" cy="44" r="5.3" fill={look.skinShadow} />

        {/* Face */}
        <path
          d="M 30,36 C 30,21 70,21 70,36 V 47 C 70,60 60,67 50,67 C 40,67 30,60 30,47 Z"
          fill={look.skin}
        />

        {/* Warm Cheek Blush when praising / brilliant */}
        {(mood === 'praise' || mood === 'brilliant') && (
          <g opacity={mood === 'brilliant' ? 0.35 : 0.22}>
            <ellipse cx="35.5" cy="47.5" rx="4.2" ry="2.2" fill="#fb7185" />
            <ellipse cx="64.5" cy="47.5" rx="4.2" ry="2.2" fill="#fb7185" />
          </g>
        )}

        {/* Front Hair */}
        {look.hairStyle === 'wavy' ? (
          <path
            d="M 28,37 C 27,19 39,10 52,11 C 66,12 74,22 72,37 C 68,28 61,24 53,25 C 45,26 39,22 35,28 C 32,31 30,34 28,37 Z"
            fill={look.hair}
          />
        ) : look.hairStyle === 'slick' ? (
          <path
            d="M 29,36 C 28,19 40,12 51,12 C 63,12 72,20 71,36 C 68,26 60,22 50,22 C 40,22 32,26 29,36 Z"
            fill={look.hair}
          />
        ) : look.hairStyle === 'bob' || look.hairStyle === 'crown' ? (
          <path
            d="M 28,37 C 28,18 40,12 52,12 C 64,12 72,20 72,37 C 66,26 57,24 47,26 C 39,28 32,31 28,37 Z"
            fill={look.hair}
          />
        ) : (
          <path
            d="M 29,37 C 28,20 40,12 53,13 C 66,14 73,24 71,37 C 68,28 60,24 51,24 C 41,24 33,28 29,37 Z"
            fill={look.hair}
          />
        )}
        <path
          d="M 38,17 Q 50,14 62,19"
          fill="none"
          stroke={look.hairHighlight}
          strokeWidth="2.4"
          strokeLinecap="round"
        />

        {/* Beard & Mustache */}
        {look.hasBeard && (
          <>
            <path
              d="M 31,47 C 32,59 41,66 50,66 C 59,66 68,59 69,47 C 66,53 60,57 50,57 C 40,57 34,53 31,47 Z"
              fill={look.hair}
              opacity="0.88"
            />
            <path
              d="M 42,51 Q 50,48 58,51 Q 54,54 50,53 Q 46,54 42,51 Z"
              fill={look.hair}
            />
          </>
        )}

        {/* Mouth: Real-time lip-sync when speaking, emotional expression when silent */}
        {isSpeaking ? (
          <g>
            {/* Outer lip shadow */}
            <ellipse
              cx="50"
              cy="56"
              rx={mouthOpenRx + 0.7}
              ry={mouthOpenRy + 0.6}
              fill={look.hasBeard ? '#2d1c16' : '#c97b6b'}
              opacity="0.7"
            />
            {/* Mouth cavity */}
            <ellipse cx="50" cy="56" rx={mouthOpenRx} ry={mouthOpenRy} fill="#4a161b" />
            {/* Upper teeth highlight when mouth opens */}
            {mouthOpenRy > 1.7 && (
              <path
                d={`M ${(50 - mouthOpenRx * 0.65).toFixed(2)},${(56 - mouthOpenRy * 0.45).toFixed(2)} Q 50,${(56 - mouthOpenRy * 0.25).toFixed(2)} ${(50 + mouthOpenRx * 0.65).toFixed(2)},${(56 - mouthOpenRy * 0.45).toFixed(2)}`}
                fill="none"
                stroke="#fff7f0"
                strokeWidth="1.2"
                strokeLinecap="round"
              />
            )}
            {/* Subtle tongue */}
            {mouthOpenRy > 2.2 && (
              <ellipse
                cx="50"
                cy={56 + mouthOpenRy * 0.48}
                rx={mouthOpenRx * 0.55}
                ry={mouthOpenRy * 0.35}
                fill="#d4626c"
              />
            )}
          </g>
        ) : mood === 'brilliant' ? (
          <g>
            <path
              d="M 43,53.5 Q 50,61.5 57,53.5 Z"
              fill="#4a161b"
              stroke={look.hasBeard ? '#fff4ec' : '#9f473f'}
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path d="M 44.5,54.2 H 55.5" stroke="#fff7f0" strokeWidth="1.3" strokeLinecap="round" />
          </g>
        ) : mood === 'praise' ? (
          <path
            d="M 43.5,54 Q 50,60 56.5,54"
            fill="none"
            stroke={look.hasBeard ? '#fff4ec' : '#8f3f38'}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        ) : mood === 'blunder' ? (
          <ellipse
            cx="50"
            cy="56.5"
            rx="2.6"
            ry="3.1"
            fill="#4a161b"
            stroke={look.hasBeard ? '#fff4ec' : '#9f473f'}
            strokeWidth="1.2"
          />
        ) : mood === 'warning' ? (
          <path
            d="M 44.5,57 Q 50,53.8 55.5,57"
            fill="none"
            stroke={look.hasBeard ? '#fff4ec' : '#8f3f38'}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        ) : mood === 'thinking' ? (
          <path
            d="M 45.5,55.8 Q 50,55.2 54.5,56.5"
            fill="none"
            stroke={look.hasBeard ? '#fff4ec' : '#8f3f38'}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M 44.5,54.5 Q 50,58.5 55.5,54.5"
            fill="none"
            stroke={look.hasBeard ? '#fff4ec' : '#8f3f38'}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        )}

        {/* Expressive Eyebrows */}
        <g
          transform={leftBrowTransform}
          style={{ transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          <path
            d="M 35,34 Q 40,31.8 45,34"
            fill="none"
            stroke={look.hair}
            strokeWidth="2.15"
            strokeLinecap="round"
          />
        </g>
        <g
          transform={rightBrowTransform}
          style={{ transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        >
          <path
            d="M 55,34 Q 60,31.8 65,34"
            fill="none"
            stroke={look.hair}
            strokeWidth="2.15"
            strokeLinecap="round"
          />
        </g>

        {/* Expressive Eyes with Sclera, Saccading Pupils & Natural Blinking */}
        {/* Left Eye */}
        <g
          transform={`translate(40.5, 40.5) scale(1, ${eyeScaleY}) translate(-40.5, -40.5)`}
          style={{ transition: 'transform 110ms ease-out' }}
        >
          <ellipse cx="40.5" cy="40.5" rx="5.1" ry="3.5" fill="#fdfaf7" />
          <g clipPath={`url(#${leftEyeClipId})`}>
            <g
              transform={`translate(${saccadeOffset.x.toFixed(2)}, ${saccadeOffset.y.toFixed(2)})`}
              style={{ transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <circle cx="40.5" cy="40.5" r={pupilRadius + 0.55} fill={look.iris} />
              <circle cx="40.5" cy="40.5" r={pupilRadius - 0.35} fill="#0f172a" />
              <circle cx="41.4" cy="39.5" r="0.9" fill="#ffffff" />
              {mood === 'brilliant' && <circle cx="39.5" cy="41.4" r="0.5" fill="#ffffff" opacity="0.85" />}
            </g>
          </g>
          {/* Upper eyelid crease */}
          <path
            d="M 35.4,40.2 Q 40.5,36.6 45.6,40.2"
            fill="none"
            stroke={look.skinShadow}
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </g>

        {/* Right Eye */}
        <g
          transform={`translate(59.5, 40.5) scale(1, ${eyeScaleY}) translate(-59.5, -40.5)`}
          style={{ transition: 'transform 110ms ease-out' }}
        >
          <ellipse cx="59.5" cy="40.5" rx="5.1" ry="3.5" fill="#fdfaf7" />
          <g clipPath={`url(#${rightEyeClipId})`}>
            <g
              transform={`translate(${saccadeOffset.x.toFixed(2)}, ${saccadeOffset.y.toFixed(2)})`}
              style={{ transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            >
              <circle cx="59.5" cy="40.5" r={pupilRadius + 0.55} fill={look.iris} />
              <circle cx="59.5" cy="40.5" r={pupilRadius - 0.35} fill="#0f172a" />
              <circle cx="60.4" cy="39.5" r="0.9" fill="#ffffff" />
              {mood === 'brilliant' && <circle cx="58.5" cy="41.4" r="0.5" fill="#ffffff" opacity="0.85" />}
            </g>
          </g>
          {/* Upper eyelid crease */}
          <path
            d="M 54.4,40.2 Q 59.5,36.6 64.6,40.2"
            fill="none"
            stroke={look.skinShadow}
            strokeWidth="0.9"
            strokeLinecap="round"
          />
        </g>

        {/* Happy lower-lid squint curves on praise/brilliant */}
        {(mood === 'praise' || mood === 'brilliant') && !isBlinking && (
          <g opacity="0.55">
            <path d="M 36,44 Q 40.5,42.5 45,44" fill="none" stroke={look.skinShadow} strokeWidth="0.95" strokeLinecap="round" />
            <path d="M 55,44 Q 59.5,42.5 64,44" fill="none" stroke={look.skinShadow} strokeWidth="0.95" strokeLinecap="round" />
          </g>
        )}

        {/* Crisp Modern Glasses */}
        {look.glassesStyle === 'rect' && (
          <g>
            <rect
              x="33.5"
              y="35.5"
              width="13.5"
              height="9.5"
              rx="2.5"
              fill="#ffffff"
              fillOpacity="0.14"
              stroke="#f8fafc"
              strokeWidth="1.9"
            />
            <rect
              x="53"
              y="35.5"
              width="13.5"
              height="9.5"
              rx="2.5"
              fill="#ffffff"
              fillOpacity="0.14"
              stroke="#f8fafc"
              strokeWidth="1.9"
            />
            <path d="M 47,40 H 53" stroke="#f8fafc" strokeWidth="1.9" />
            <path d="M 30,39.5 H 33.5 M 66.5,39.5 H 70" stroke="#f8fafc" strokeWidth="1.5" />
          </g>
        )}

        {look.glassesStyle === 'round' && (
          <g>
            <circle
              cx="40.5"
              cy="40.5"
              r="6.4"
              fill="#ffffff"
              fillOpacity="0.12"
              stroke="#f8fafc"
              strokeWidth="1.7"
            />
            <circle
              cx="59.5"
              cy="40.5"
              r="6.4"
              fill="#ffffff"
              fillOpacity="0.12"
              stroke="#f8fafc"
              strokeWidth="1.7"
            />
            <path d="M 46.9,40.2 H 53.1" stroke="#f8fafc" strokeWidth="1.7" />
            <path d="M 30,39.8 H 34.1 M 65.9,39.8 H 70" stroke="#f8fafc" strokeWidth="1.4" />
          </g>
        )}
      </g>
    </svg>
  );
};
