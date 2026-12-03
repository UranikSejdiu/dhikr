import { getPreference, setPreference } from "./preferences";

// Counter-screen preferences. The screen re-reads them on every focus, so a
// change made in Settings applies the next time the counter is shown.
export interface CounterSettings {
  /** Keep the display on while the counter is in front. On by default. */
  keepAwake: boolean;
  /** A distinct vibration every 33 taps of the session count. Off by default. */
  sessionCue: boolean;
}

export const DEFAULT_COUNTER_SETTINGS: CounterSettings = { keepAwake: true, sessionCue: false };

/** Session-count interval for the optional vibration cue. */
export const SESSION_CUE_INTERVAL = 33;

export async function getCounterSettings(): Promise<CounterSettings> {
  const [keepAwake, sessionCue] = await Promise.all([
    getPreference("keep_awake_enabled"),
    getPreference("session_cue_enabled"),
  ]);
  return { keepAwake: keepAwake !== "false", sessionCue: sessionCue === "true" };
}

export async function setKeepAwakeEnabled(enabled: boolean): Promise<void> {
  await setPreference("keep_awake_enabled", String(enabled));
}

export async function setSessionCueEnabled(enabled: boolean): Promise<void> {
  await setPreference("session_cue_enabled", String(enabled));
}
