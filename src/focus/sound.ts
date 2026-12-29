// Synthesized chime via Web Audio — no audio asset required.
// The AudioContext is only created after an explicit user gesture (unlock()).

let ctx: AudioContext | null = null;

export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') void ctx.resume();
  } catch {
    ctx = null;
  }
}

export function playChime() {
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = now + i * 0.18;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0);
      osc.stop(t0 + 1);
    });
    return true;
  } catch {
    return false;
  }
}

import { isDesktopNotificationSupported, sendDesktopNotification } from '../lib/notifications';

export const notificationsSupported = () => isDesktopNotificationSupported();

export function notify(title: string, body: string) {
  void sendDesktopNotification({ title, body, tag: 'orbit-focus' });
}
