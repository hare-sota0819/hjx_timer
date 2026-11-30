// In-app alert sounds, synthesised so the app ships no audio files.
// Each note is [frequency Hz, start s, length s].
const PATTERNS: Record<string, [number, number, number][]> = {
  chime: [
    [880, 0, 0.22],
    [1320, 0.2, 0.38],
  ],
  bell: [
    [660, 0, 0.7],
    [1320, 0, 0.35],
  ],
  soft: [
    [440, 0, 0.4],
    [554, 0.3, 0.5],
  ],
};
let context: AudioContext | null = null;

export function playSound(sound: string, volume: number) {
  const pattern = PATTERNS[sound];
  if (!pattern || volume <= 0) return;
  try {
    context ??= new AudioContext();
    const start = context.currentTime + 0.02,
      level = Math.min(1, volume / 100) * 0.35;
    for (const [frequency, offset, length] of pattern) {
      const oscillator = context.createOscillator(),
        gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      // A quick attack and a smooth decay avoid clicks at the edges.
      gain.gain.setValueAtTime(0, start + offset);
      gain.gain.linearRampToValueAtTime(level, start + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + offset);
      oscillator.stop(start + offset + length + 0.05);
    }
  } catch {
    /* No audio device: the notification still shows. */
  }
}
