// Getting the human's attention when a challenge arrives (SPEC §13, U9): a buzz where the browser
// has `navigator.vibrate` (Android Chrome), a short sound once a tap has unlocked audio, and a tab
// title that flashes while the page is hidden.

let audio: AudioContext | null = null;

/** Called from a tap: browsers allow sound and vibration only after the page got one. */
export function arm(): boolean {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    chirp(0.04);
  } catch {
    audio = null;
  }
  navigator.vibrate?.(30);
  return audio !== null;
}

/** Two short falling tones. */
function chirp(volume = 0.12) {
  if (!audio || audio.state !== "running") return;
  const t = audio.currentTime;
  for (const [i, freq] of [988, 740].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "triangle";
    osc.frequency.value = freq;
    const start = t + i * 0.13;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
    osc.connect(gain).connect(audio.destination);
    osc.start(start);
    osc.stop(start + 0.13);
  }
}

/** A new challenge is on screen. */
export function buzz() {
  navigator.vibrate?.([180, 90, 180]);
  chirp();
}

const TITLE = "I'm Not a Robot";

/** Flashes the tab title while a challenge waits and the page is hidden; returns the stop. */
export function flashTitle(text: string): () => void {
  let on = false;
  const tick = setInterval(() => {
    on = document.visibilityState === "hidden" && !on;
    document.title = on ? text : TITLE;
  }, 1000);
  return () => {
    clearInterval(tick);
    document.title = TITLE;
  };
}
