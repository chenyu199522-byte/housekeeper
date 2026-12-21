import React, { useId } from 'react';
import {
  Sprout, Footprints, Sunrise, Mountain, MoonStar, Shield, Layers, Gem,
  Target, Flame, Heart, Trophy,
} from 'lucide-react';

// Keep the historical IDs used by the progress and translation tables.
export const habitRewards = [
  ['ach_1', Sprout, '#79e6b3'], ['ach_2', Footprints, '#81dace'],
  ['ach_3', Sunrise, '#ffbd7a'], ['ach_4', Mountain, '#8ccafa'],
  ['ach_5', MoonStar, '#beb2ff'], ['ach_6', Shield, '#a1bcf4'],
  ['ach_7', Layers, '#76d3f7'], ['ach_8', Gem, '#d6a9ff'],
  ['ach_9', Target, '#ffd772'], ['ach_10', Flame, '#ffa17b'],
  ['ach_11', Heart, '#ffa2b3'], ['ach_12', Trophy, '#ffcf74'],
] as const;

export function HabitMedallion({ reward }: { reward: typeof habitRewards[number] }) {
  const [, Icon, tint] = reward;
  const paint = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
      <defs>
        <linearGradient id={paint} x1="0" y1="0" x2="0.45" y2="1">
          <stop stopColor="#fff" />
          <stop offset=".32" stopColor={tint} />
          <stop offset="1" stopColor={tint} stopOpacity=".45" />
        </linearGradient>
      </defs>
      <path d="M22 48 13 75 26 70 34 78 41 55 48 78 56 70 69 75 59 48" fill={tint} opacity=".72" />
      <circle cx="40" cy="34" r="31" fill="#192231" stroke={`url(#${paint})`} strokeWidth="4" />
      <circle cx="40" cy="34" r="25" fill={tint} fillOpacity=".12" stroke={tint} strokeOpacity=".5" />
      <Icon x="23" y="17" size={34} color={tint} strokeWidth={1.9} />
    </svg>
  );
}

// Two short, generated sine tones. Sound availability never affects a saved log.
export function playHabitChime() {
  if (typeof AudioContext !== 'function') return;
  let context: AudioContext | undefined;
  const close = () => { void context?.close().catch(() => {}); };
  try {
    const audio = context = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime;
    tone.connect(volume);
    volume.connect(audio.destination);
    tone.frequency.setValueAtTime(659.25, start);
    tone.frequency.setValueAtTime(987.77, start + 0.09);
    for (const [offset, level] of [[0,0],[0.008,0.055],[0.09,0],[0.098,0.047],[0.34,0]]) {
      volume.gain.linearRampToValueAtTime(level, start + offset);
    }
    const expiry = setTimeout(close, 1500);
    tone.onended = () => { clearTimeout(expiry); close(); };
    tone.start(start);
    tone.stop(start + 0.35);
    if (audio.state === 'suspended') void audio.resume().catch(close);
  } catch {
    close();
  }
}
