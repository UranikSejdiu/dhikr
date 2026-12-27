import { actionErrorOptions } from "../../src/lib/actionErrorOptions";
import { useCallback, useRef, useState } from "react";
import { ScrollView, View, Switch, Pressable, Linking, Platform } from "react-native";
import { useFocusEffect } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as Application from "expo-application";
import { toast } from "sonner-native";
import { Text } from "../../src/components/ui/Typography";
import { Button } from "../../src/components/ui/Button";
import { ChevronRight, Settings } from "../../src/components/AppIcons";
import { ConfirmDialog } from "../../src/components/ConfirmDialog";
import { UpdateCard } from "../../src/components/UpdateCard";
import { useNavigationBarSpace } from "../../src/lib/navigationBarSpace";
import { useTheme, useThemeColors } from "../../src/lib/theme";
import {
  DEFAULT_COUNTER_SETTINGS, VIBRATION_INTERVAL, getCounterSettings, setCounterVibration, setKeepAwakeEnabled,
  type CounterVibration,
} from "../../src/lib/counterSettings";
import { exportBackupToFile, readBackupFile, parseBackup, importBackup, turnOnWeeklyExport } from "../../src/lib/backup";
import { BackupStatus } from "../../src/components/BackupStatus";

const VIBRATION_OPTIONS: { value: CounterVibration; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "tap", label: "Every tap" },
  { value: "every33", label: `Every ${VIBRATION_INTERVAL}` },
];

const VIBRATION_HINTS: Record<CounterVibration, string> = {
  off: "No vibration",
  tap: `A light tick on each tap, a stronger buzz every ${VIBRATION_INTERVAL}`,
  every33: `Silent taps, a buzz every ${VIBRATION_INTERVAL}`,
};

export default function SettingsScreen() {
  const { preference, setTheme } = useTheme();
  const colors = useThemeColors();
  const navigationSpace = useNavigationBarSpace();
  const [keepAwake, setKeepAwake] = useState(DEFAULT_COUNTER_SETTINGS.keepAwake);
  const [vibration, setVibration] = useState(DEFAULT_COUNTER_SETTINGS.vibration);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [pendingImport, setPendingImport] = useState<{ json: string; count: number } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let active = true;
    void getCounterSettings().then(counter => {
      if (!active) return;
      setKeepAwake(counter.keepAwake);
      setVibration(counter.vibration);
    }).catch(() => toast.error("Failed to load data.", actionErrorOptions));
    return () => { active = false; };
  }, []));

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const result = await action();
      if (result !== null) toast.success(success);
      return result !== null;
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // A setting shows its new value at once and saves quietly; the rest of the screen stays as it is.
  // Saves of one setting run in order, so quick taps store the last choice, and only the
  // latest change may undo itself if its save fails.
  const saveSequence = useRef(new Map<string, number>());
  const saveQueue = useRef(new Map<string, Promise<void>>());
  const saveSetting = <T,>(key: string, save: (value: T) => Promise<void>, apply: (value: T) => void, previous: T, value: T) => {
    if (busyRef.current) return;
    const sequence = (saveSequence.current.get(key) ?? 0) + 1;
    saveSequence.current.set(key, sequence);
    apply(value);
    const saving = (saveQueue.current.get(key) ?? Promise.resolve()).then(() => save(value));
    saveQueue.current.set(key, saving.catch(() => {}));
    void saving.catch(() => {
      if (saveSequence.current.get(key) !== sequence) return;
      apply(previous);
      toast.error("Failed to save.", actionErrorOptions);
    });
  };

  const pickImport = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
      if (result.canceled) return;
      const json = await readBackupFile(result.assets[0].uri);
      const rows = parseBackup(json);
      setPendingImport({ json, count: rows.length });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <ScrollView className="flex-1 bg-background" contentContainerStyle={{ paddingBottom: navigationSpace }}>
        <View className="w-full max-w-md self-center gap-4 px-5 pt-4">
          <View className="min-h-[48px] justify-center">
            <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Settings</Text>
          </View>
          <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
            <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Appearance</Text>
            <View className="flex-row gap-1 rounded-[24px] border border-border bg-background p-1" accessibilityRole="radiogroup" accessibilityLabel="Appearance">
              {(["system", "light", "dark"] as const).map(value => (
                <Pressable key={value} onPress={() => setTheme(value)}
                  className={`min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-[20px] px-2 py-1 active:opacity-70 ${preference === value ? "bg-secondary-container" : ""}`}
                  accessible accessibilityRole="radio" accessibilityState={{ checked: preference === value }}
                  accessibilityLabel={value === "system" ? "System" : value === "light" ? "Light" : "Dark"}>
                  <Text className={`text-label-large ${preference === value ? "font-semibold text-on-secondary-container" : "font-medium text-muted-foreground"}`}>
                    {value === "system" ? "System" : value === "light" ? "Light" : "Dark"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
          <View className="gap-1 rounded-[24px] border border-border bg-surface px-4 pt-4">
            <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Counter</Text>
            <View className="min-h-[56px] flex-row items-center justify-between gap-3 py-2">
              <View className="min-w-0 flex-1">
                <Text className="text-[15px] font-medium text-foreground">Keep screen on</Text>
                <Text className="text-xs text-muted-foreground">While the counter is open</Text>
              </View>
              <Switch value={keepAwake} disabled={busy} accessibilityLabel="Keep screen on"
                accessibilityHint="Keeps the display on while the counter is open"
                accessibilityState={{ disabled: busy }}
                trackColor={{ false: colors.muted, true: colors.primary }}
                thumbColor={keepAwake ? colors.primaryForeground : colors.outline}
                onValueChange={value => saveSetting("keepAwake", setKeepAwakeEnabled, setKeepAwake, keepAwake, value)} />
            </View>
            <View className="gap-2 border-t border-border pb-4 pt-3">
              <View>
                <Text className="text-[15px] font-medium text-foreground">Vibration</Text>
                <Text className="text-xs text-muted-foreground">{VIBRATION_HINTS[vibration]}</Text>
              </View>
              <View className="flex-row gap-1 rounded-[24px] border border-border bg-background p-1" accessibilityRole="radiogroup" accessibilityLabel="Vibration">
                {VIBRATION_OPTIONS.map(({ value, label }) => (
                  <Pressable key={value} disabled={busy} onPress={() => { if (value !== vibration) saveSetting("vibration", setCounterVibration, setVibration, vibration, value); }}
                    className={`min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-[20px] px-2 py-1 active:opacity-70 ${vibration === value ? "bg-secondary-container" : ""}`}
                    accessible accessibilityRole="radio" accessibilityState={{ checked: vibration === value, disabled: busy }}
                    accessibilityLabel={`Vibration: ${label}`} accessibilityHint={VIBRATION_HINTS[value]}>
                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
                      className={`text-label-large ${vibration === value ? "font-semibold text-on-secondary-container" : "font-medium text-muted-foreground"}`}>
                      {label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </View>
          <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
            <Text accessibilityRole="header" className="text-base font-semibold text-foreground">Backup &amp; restore</Text>
            <View className="flex-row flex-wrap gap-2">
              <Button className="min-w-[104px] flex-1" label="Export" disabled={busy}
                onPress={() => { void run(exportBackupToFile, "Backup saved"); }} />
              <Button className="min-w-[104px] flex-1" label="Import" variant="secondary" disabled={busy}
                onPress={() => { void pickImport(); }} />
            </View>
            <BackupStatus disabled={busy} onTurnOn={turnOnWeeklyExport} />
            {actionError && !pendingImport && <Text accessibilityRole="alert" className="text-sm text-destructive">{actionError}</Text>}
          </View>
          <Pressable disabled={busy} accessibilityState={{ disabled: busy }}
            className="min-h-[56px] flex-row items-center gap-3 rounded-[24px] border border-border bg-surface px-4 py-2 active:opacity-60"
            accessible accessibilityRole="button" accessibilityLabel="Manage app permissions"
            onPress={() => {
              if (busyRef.current) return;
              void Linking.openSettings().catch(() => toast.error("Could not open app settings. Open system Settings and select Dhikr.", actionErrorOptions));
            }}>
            <View className="h-9 w-9 items-center justify-center rounded-xl bg-muted">
              <Settings size={18} color={colors.foreground} />
            </View>
            <Text className="min-w-0 flex-1 text-[15px] font-medium text-foreground">Manage app permissions</Text>
            <ChevronRight size={18} color={colors.mutedForeground} />
          </Pressable>
          {/* Same Updates and About cards as Monthly, My Notes and Tasks. */}
          {Platform.OS === "android" && <UpdateCard />}
          <View className="gap-3 rounded-[24px] border border-border bg-surface p-4">
            <Text accessibilityRole="header" className="text-base font-semibold text-foreground">About</Text>
            <Text className="text-body-medium text-foreground">Uranik Sejdiu</Text>
            {Platform.OS !== "android" && <Text className="text-xs text-muted-foreground">Version: {Application.nativeApplicationVersion ?? require("../../package.json").version}</Text>}
            <Button variant="secondary" label="GitHub · UranikSejdiu ↗" accessibilityRole="link" onPress={() => { void Linking.openURL("https://github.com/UranikSejdiu").catch(() => toast.error("Could not open GitHub.", actionErrorOptions)); }} />
          </View>
          <Pressable accessibilityRole="link" accessibilityLabel="UIcons by Flaticon" className="min-h-[44px] justify-center self-center rounded-lg px-3 active:opacity-70"
            onPress={() => { void Linking.openURL("https://www.flaticon.com/uicons").catch(() => toast.error("Unable to open the link.", actionErrorOptions)); }}>
            <Text className="text-xs text-muted-foreground underline">UIcons by Flaticon</Text>
          </Pressable>
        </View>
      </ScrollView>
      <ConfirmDialog visible={pendingImport !== null} title="Import counts"
        message={`Import ${pendingImport?.count ?? 0} dhikrs? This replaces your current counts.`} destructive
        error={actionError}
        confirmLabel="Import counts" onClose={() => setPendingImport(null)}
        onConfirm={async () => {
          if (!pendingImport) return;
          if (await run(() => importBackup(pendingImport.json), "Data imported successfully")) setPendingImport(null);
        }} />
    </>
  );
}
