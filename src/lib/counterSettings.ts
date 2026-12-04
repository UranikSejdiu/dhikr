import { getPreference, setPreference } from "./preferences";
import { setHapticsEnabled } from "../hooks/useHaptics";

/**
 * How the counter vibrates:
 * - off: no vibration anywhere in the app.
 * - tap: a light tick on every tap and a stronger buzz every 33.
 * - every33: silent taps, a buzz only every 33.
 * Reaching the daily goal has its own pattern in every mode except off.
 */
export type CounterVibration = "off" | "tap" | "every33";

// Counter-screen preferences. The screen re-reads them on every focus, so a
// change made in Settings applies the next time the counter is shown.
export interface CounterSettings {
  /** Keep the display on while the counter is in front. On by default. */
  keepAwake: boolean;
  vibration: CounterVibration;
}

export const DEFAULT_COUNTER_SETTINGS: CounterSettings = { keepAwake: true, vibration: "tap" };

/** Today's-count interval for the milestone vibration. */
export const VIBRATION_INTERVAL = 33;

// "off" lives in the app-wide haptics_enabled switch, so buttons elsewhere go
// quiet too. counter_vibration keeps the tap/every33 choice across an off/on.
// Older installs only have haptics_enabled and session_cue_enabled; they map
// to "every33" when the cue was on and "tap" otherwise.
export async function getCounterSettings(): Promise<CounterSettings> {
  const [keepAwake, haptics, pattern, legacyCue] = await Promise.all([
    getPreference("keep_awake_enabled"),
    getPreference("haptics_enabled"),
    getPreference("counter_vibration"),
    getPreference("session_cue_enabled"),
  ]);
  const vibration: CounterVibration = haptics === "false" ? "off"
    : pattern === "tap" || pattern === "every33" ? pattern
      : legacyCue === "true" ? "every33" : "tap";
  return { keepAwake: keepAwake !== "false", vibration };
}

export async function setKeepAwakeEnabled(enabled: boolean): Promise<void> {
  await setPreference("keep_awake_enabled", String(enabled));
}

export async function setCounterVibration(mode: CounterVibration): Promise<void> {
  if (mode !== "off") await setPreference("counter_vibration", mode);
  await setHapticsEnabled(mode !== "off");
}
