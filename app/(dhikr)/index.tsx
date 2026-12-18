import { Text } from "../../src/components/ui/Typography";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { ActivityIndicator, AppState, View, Pressable, ScrollView, useWindowDimensions } from "react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { DhikrCounterTitle } from "../../src/components/DhikrCounterTitle";
import { Check, ChevronLeft, ChevronRight, Sparkles, Star, RotateCcw, Trash2 } from "../../src/components/AppIcons";
import { useFocusEffect, useRouter } from "expo-router";
import { toast } from "sonner-native";
import { useHaptics } from "../../src/hooks/useHaptics";
import { useNavigationBarSpace } from "../../src/lib/navigationBarSpace";
import { useThemeColors } from "../../src/lib/theme";
import { withAlpha } from "../../src/lib/utils";
import {
  loadDhikrs, incrementDhikr, resetDhikr, resetDhikrToday, queueDhikrWrite, flushDhikrWrites, todayDate, type Dhikr,
} from "../../src/lib/dhikr";
import { getSelectedDhikrId, setSelectedDhikrId, subscribeSelectedDhikrId } from "../../src/lib/dhikrSelection";
import {
  DEFAULT_COUNTER_SETTINGS, VIBRATION_INTERVAL, getCounterSettings, type CounterSettings,
} from "../../src/lib/counterSettings";
import Fireworks from "../../src/components/Fireworks";
import { ConfirmDialog } from "../../src/components/ConfirmDialog";

type ResetScope = "today" | "all";
type ResetTarget = { id: number; name: string; scope: ResetScope };

const KEEP_AWAKE_TAG = "dhikr-counter";
const MAXIMUM_COUNT_MESSAGE = "Maximum count reached. Edit or reset this counter to continue.";

function isAppActive() {
  return AppState.currentState == null || AppState.currentState === "active";
}

export default function CounterScreen() {
  const router = useRouter();
  const haptics = useHaptics();
  const colors = useThemeColors();
  const { width } = useWindowDimensions();
  const navigationSpace = useNavigationBarSpace();
  // The ordered catalog changes only on reload. Taps update a single record,
  // rather than copying and searching the entire catalog on every press.
  const [dhikrs, setDhikrs] = useState<Dhikr[]>([]);
  const [activeDhikr, setActiveDhikr] = useState<Dhikr | null>(null);
  const activeDhikrRef = useRef<Dhikr | null>(null);
  const recordsRef = useRef(new Map<number, Dhikr>());
  const settingsRef = useRef<CounterSettings>(DEFAULT_COUNTER_SETTINGS);
  const keepAwakeOnRef = useRef(false);
  const focusedRef = useRef(false);
  const interactiveRef = useRef(false);
  const loadSequenceRef = useRef(0);
  const resettingRef = useRef(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetTarget, setResetTarget] = useState<ResetTarget | null>(null);
  // Kept after closing, so the dialog keeps its wording while it fades out.
  const [dialogTarget, setDialogTarget] = useState<ResetTarget | null>(null);
  const [showFireworks, setShowFireworks] = useState(false);
  const stopFireworks = useCallback(() => setShowFireworks(false), []);
  const activeIndex = useMemo(() => dhikrs.findIndex(row => row.id === activeDhikr?.id), [dhikrs, activeDhikr?.id]);

  const [countError, setCountError] = useState("");

  const clearFeedback = useCallback(() => {
    setCountError("");
    setShowFireworks(false);
  }, []);

  // Keep the display on only while the counter is focused, the app is in the
  // foreground and the setting allows it.
  const syncKeepAwake = useCallback(() => {
    const wanted = focusedRef.current && isAppActive() && settingsRef.current.keepAwake;
    if (wanted === keepAwakeOnRef.current) return;
    keepAwakeOnRef.current = wanted;
    const change = wanted ? activateKeepAwakeAsync(KEEP_AWAKE_TAG) : deactivateKeepAwake(KEEP_AWAKE_TAG);
    void change.catch(() => {
      // Some devices cannot hold the screen on; counting still works.
    });
  }, []);

  const refresh = useCallback(async () => {
    if (!focusedRef.current || !isAppActive()) return;
    const sequence = ++loadSequenceRef.current;
    interactiveRef.current = false;
    setIsLoading(true);
    setLoadFailed(false);
    let loaded = false;
    try {
      await flushDhikrWrites();
      if (!focusedRef.current || sequence !== loadSequenceRef.current) return;
      const [rows, savedId, settings] = await Promise.all([
        loadDhikrs(),
        getSelectedDhikrId(),
        // A preference read failure keeps the last known settings.
        getCounterSettings().catch(() => settingsRef.current),
      ]);
      if (!focusedRef.current || sequence !== loadSequenceRef.current) return;
      settingsRef.current = settings;
      syncKeepAwake();
      recordsRef.current = new Map(rows.map(row => [row.id, row]));
      const selected = (savedId != null ? recordsRef.current.get(savedId) : null) ?? rows[0] ?? null;
      activeDhikrRef.current = selected;
      setActiveDhikr(selected);
      setDhikrs(rows);
      if ((selected?.id ?? null) !== savedId) void setSelectedDhikrId(selected?.id ?? null);
      loaded = true;
    } catch {
      if (focusedRef.current && sequence === loadSequenceRef.current) {
        setLoadFailed(true);
        toast.error("Failed to load data.");
      }
    } finally {
      if (focusedRef.current && sequence === loadSequenceRef.current) {
        interactiveRef.current = loaded;
        setIsLoading(false);
      }
    }
  }, [syncKeepAwake]);

  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    void refresh();
    let midnight: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnight = () => {
      clearTimeout(midnight);
      if (!isAppActive()) return;
      const now = new Date();
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      midnight = setTimeout(() => { void refresh(); scheduleMidnight(); }, nextDay.getTime() - now.getTime());
    };
    scheduleMidnight();
    const subscription = AppState.addEventListener("change", next => {
      if (next === "active") {
        scheduleMidnight();
        void refresh();
      } else {
        clearTimeout(midnight);
        interactiveRef.current = false;
        ++loadSequenceRef.current;
        clearFeedback();
        syncKeepAwake();
        void flushDhikrWrites();
      }
    });
    return () => {
      focusedRef.current = false;
      interactiveRef.current = false;
      ++loadSequenceRef.current;
      clearFeedback();
      syncKeepAwake();
      clearTimeout(midnight);
      subscription.remove();
      void flushDhikrWrites();
    };
  }, [clearFeedback, refresh, syncKeepAwake]));

  const updateRecord = useCallback((id: number, change: (row: Dhikr) => Dhikr) => {
    const row = recordsRef.current.get(id);
    if (!row) return;
    const updated = change(row);
    recordsRef.current.set(id, updated);
    if (activeDhikrRef.current?.id === id) {
      activeDhikrRef.current = updated;
      if (focusedRef.current) setActiveDhikr(updated);
    }
  }, []);

  // A choice made in the list shows here straight away, even before this tab is focused,
  // so switching tabs never slides in the previous dhikr. The reload on focus still follows.
  useEffect(() => subscribeSelectedDhikrId(id => {
    const selected = id != null ? recordsRef.current.get(id) : undefined;
    if (!selected || activeDhikrRef.current?.id === id) return;
    activeDhikrRef.current = selected;
    setActiveDhikr(selected);
    clearFeedback();
  }), [clearFeedback]);

  const selectDhikr = useCallback((id: number) => {
    if (!interactiveRef.current || resettingRef.current) return;
    const selected = recordsRef.current.get(id);
    if (!selected) return;
    activeDhikrRef.current = selected;
    setActiveDhikr(selected);
    clearFeedback();
    void setSelectedDhikrId(id);
  }, [clearFeedback]);

  const handleTap = useCallback(() => {
    if (!interactiveRef.current || resettingRef.current) return;
    const stored = activeDhikrRef.current;
    if (!stored) return;
    const day = todayDate();
    // A tap can arrive before the midnight refresh or a resumed read completes.
    const dhikr = stored.last_reset_date < day ? { ...stored, daily_count: 0, last_reset_date: day } : stored;
    if (dhikr.total_count >= Number.MAX_SAFE_INTEGER || dhikr.daily_count >= Number.MAX_SAFE_INTEGER) {
      setCountError(MAXIMUM_COUNT_MESSAGE);
      toast.error(MAXIMUM_COUNT_MESSAGE);
      return;
    }
    setCountError("");
    // The daily goal never blocks counting. Only the tap that reaches it
    // celebrates, so counting past the goal stays quiet.
    const goal = dhikr.daily_limit;
    const todayTotal = dhikr.daily_count + 1;
    const reachesGoal = goal != null && goal > 0 && todayTotal === goal;
    updateRecord(dhikr.id, () => ({
      ...dhikr, daily_count: todayTotal, total_count: dhikr.total_count + 1,
    }));
    // The goal buzz wins over the 33 cue; "every33" keeps ordinary taps silent.
    const vibration = settingsRef.current.vibration;
    if (reachesGoal) {
      if (vibration !== "off") void haptics.success();
      toast.success("Daily Goal Complete!");
      setShowFireworks(true);
    } else if (vibration !== "off" && todayTotal % VIBRATION_INTERVAL === 0) {
      void haptics.medium();
    } else if (vibration === "tap") {
      void haptics.light();
    }

    // Persist each accepted tap immediately in order; no delayed disk flush or
    // weaker SQLite durability. Roll back only that tap if persistence fails.
    void queueDhikrWrite(async () => {
      const rollback = () => {
        updateRecord(dhikr.id, row => ({
          ...row,
          daily_count: row.last_reset_date === day ? Math.max(0, row.daily_count - 1) : row.daily_count,
          total_count: Math.max(0, row.total_count - 1),
        }));
        if (focusedRef.current && reachesGoal) stopFireworks();
      };
      try {
        if (!(await incrementDhikr(dhikr.id, day))) {
          // Only the safe-integer ceiling refuses an increment.
          rollback();
          if (focusedRef.current) {
            setCountError(MAXIMUM_COUNT_MESSAGE);
            toast.error(MAXIMUM_COUNT_MESSAGE);
          }
        }
      } catch {
        rollback();
        if (focusedRef.current) {
          setCountError("Tap could not be saved. Tap the counter to try again.");
          toast.error("Failed to save data.");
        }
      }
    });
  }, [haptics, stopFireworks, updateRecord]);

  const handleReset = useCallback(async () => {
    const target = resetTarget;
    const row = target && recordsRef.current.get(target.id);
    if (!target || !row || !interactiveRef.current || resettingRef.current) return;
    resettingRef.current = true;
    setResetting(true);
    try {
      await queueDhikrWrite(async () => {
        if (target.scope === "all") await resetDhikr(row.id);
        else await resetDhikrToday(row.id);
        const day = todayDate();
        // Mirrors the database: reset today also takes today's taps off the total.
        updateRecord(row.id, current => ({
          ...current,
          daily_count: 0,
          total_count: target.scope === "all" ? 0
            : current.last_reset_date === day ? Math.max(0, current.total_count - current.daily_count) : current.total_count,
          last_reset_date: day,
        }));
      });
      clearFeedback();
      setResetTarget(null);
    } catch {
      if (focusedRef.current) { setCountError("Failed to reset dhikr."); toast.error("Failed to reset dhikr."); }
    } finally {
      resettingRef.current = false;
      setResetting(false);
    }
  }, [clearFeedback, resetTarget, updateRecord]);

  const cycle = useCallback((dir: 1 | -1) => {
    if (dhikrs.length === 0) return;
    const index = dhikrs.findIndex(row => row.id === activeDhikrRef.current?.id);
    const next = ((index < 0 ? 0 : index) + dir + dhikrs.length) % dhikrs.length;
    selectDhikr(dhikrs[next].id);
  }, [dhikrs, selectDhikr]);
  const handlePrev = useCallback(() => cycle(-1), [cycle]);
  const handleNext = useCallback(() => cycle(1), [cycle]);
  const handleOpenList = useCallback(() => {
    void haptics.light();
    router.push("/(dhikr)/list");
  }, [haptics, router]);

  if (isLoading && !activeDhikr) {
    return <View className="flex-1 items-center justify-center bg-background">
      <ActivityIndicator color={colors.primary} accessibilityLabel="Loading…" />
    </View>;
  }
  if (loadFailed) {
    return <View className="flex-1 items-center justify-center gap-3 bg-background px-4">
      <Text className="text-base text-muted-foreground">Failed to load data.</Text>
      <Pressable onPress={() => { void refresh(); }} accessibilityRole="button" accessibilityLabel="Retry"
        className="min-h-[44px] justify-center rounded-full bg-primary px-4 py-2.5">
        <Text className="text-sm font-semibold text-primary-foreground">Retry</Text>
      </Pressable>
    </View>;
  }


  if (dhikrs.length === 0 || !activeDhikr) {
    return (
      <View className="flex-1 items-center justify-center bg-background px-5">
        <View className="w-full max-w-md items-center rounded-[28px] border border-border bg-surface-container px-5 py-10">
          <View className="h-14 w-14 items-center justify-center rounded-full bg-background">
            <Star size={26} color={colors.foreground} />
          </View>
          <Text className="mt-4 text-title-large font-semibold text-foreground">
            No dhikr yet
          </Text>
          <Pressable
            onPress={handleOpenList}
            className="mt-5 min-h-[48px] flex-row items-center gap-2 rounded-full bg-primary px-4 py-2.5 active:opacity-70"
            accessible
            accessibilityRole="button"
            accessibilityLabel="Add dhikr"
            android_ripple={{ color: withAlpha(colors.primaryForeground, 0.12) }}
          >
            <Sparkles size={18} color={colors.primaryForeground} />
            <Text className="text-label-large font-medium text-primary-foreground">
              Add dhikr
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const formattedTotal = activeDhikr.total_count.toLocaleString("en");
  const canCycle = dhikrs.length > 1;
  const dailyGoal = activeDhikr.daily_limit;
  const hasGoal = dailyGoal != null && dailyGoal > 0;
  const todayCount = activeDhikr.last_reset_date < todayDate() ? 0 : activeDhikr.daily_count;
  const goalReached = hasGoal && todayCount >= dailyGoal;
  const formattedToday = todayCount.toLocaleString("en");
  const formattedGoal = hasGoal ? dailyGoal.toLocaleString("en") : "";
  const todaySummary = hasGoal ? `${formattedToday} of ${formattedGoal} today` : `${formattedToday} today`;
  const goalProgress = hasGoal ? Math.min(1, todayCount / dailyGoal) : 0;
  // Actions ignore input during a reload (interactiveRef); dimming is kept for the first load and resets.
  const controlsDisabled = resetting || (isLoading && dhikrs.length === 0);
  const dialogName = dialogTarget?.name ?? "";
  const openReset = (scope: ResetScope) => {
    if (!interactiveRef.current || resettingRef.current) return;
    const target = { id: activeDhikr.id, name: activeDhikr.name, scope };
    setDialogTarget(target);
    setResetTarget(target);
  };

  return (
    <View className="relative flex-1 bg-background">
      {showFireworks && (
        <Fireworks color={colors.foreground} onComplete={stopFireworks} />
      )}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1, paddingBottom: navigationSpace }}
        showsVerticalScrollIndicator={false}
      >
        <View className="w-full max-w-md grow items-center gap-4 self-center px-5 pt-4">
          <View className="w-full flex-row items-start gap-2">
            {canCycle && <Pressable
              onPress={handlePrev}
              disabled={controlsDisabled}
              className="h-12 w-12 items-center justify-center rounded-full border border-border bg-surface active:opacity-70 disabled:opacity-50"
              accessible
              accessibilityRole="button"
              accessibilityLabel="Previous"
              accessibilityState={{ disabled: controlsDisabled }}
            >
              <ChevronLeft size={20} color={colors.foreground} />
            </Pressable>}
            <Pressable onPress={handleOpenList} disabled={resetting}
              className="min-h-[48px] min-w-0 flex-1 items-center justify-center gap-0.5 py-1 active:opacity-70"
              accessibilityRole="button" accessibilityLabel={`Choose a dhikr: ${activeDhikr.name}`}
              accessibilityState={{ disabled: resetting }}>
              <DhikrCounterTitle name={activeDhikr.name} />
              {canCycle && <Text className="text-label-medium text-muted-foreground">{`${activeIndex + 1} of ${dhikrs.length}`}</Text>}
            </Pressable>
            {canCycle && <Pressable
              onPress={handleNext}
              disabled={controlsDisabled}
              className="h-12 w-12 items-center justify-center rounded-full border border-border bg-surface active:opacity-70 disabled:opacity-50"
              accessible
              accessibilityRole="button"
              accessibilityLabel="Next"
              accessibilityState={{ disabled: controlsDisabled }}
            >
              <ChevronRight size={20} color={colors.foreground} />
            </Pressable>}
          </View>

          <Pressable
            onPress={handleTap}
            disabled={controlsDisabled}
            accessibilityState={{ disabled: controlsDisabled }}
            unstable_pressDelay={0}
            android_disableSound={true}
            className="min-h-[224px] w-full flex-1 items-center justify-center rounded-[32px] border border-border bg-surface-container px-4 py-5 active:bg-surface-container-high"
            accessible
            accessibilityRole="button"
            accessibilityLabel="Tap to count"
            accessibilityValue={{ text: `${formattedTotal} in total, ${todaySummary}` }}
          >
            <Text
              testID="dhikr-total-count"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.18}
              className="w-full text-center font-medium text-foreground"
              style={{ fontSize: Math.min(132, width * 0.34), fontVariant: ["tabular-nums"], letterSpacing: -1 }}
            >
              {formattedTotal}
            </Text>
            {/* Until the first tap the card says what it does; then it names the number. */}
            <Text className="text-label-large font-medium text-muted-foreground">
              {activeDhikr.total_count === 0 ? "Tap to count" : "Total"}
            </Text>
          </Pressable>

          <View
            testID="dhikr-today"
            accessible
            accessibilityRole={hasGoal ? "progressbar" : undefined}
            accessibilityLabel="Today"
            accessibilityValue={hasGoal
              ? { min: 0, max: dailyGoal, now: Math.min(todayCount, dailyGoal), text: todaySummary }
              : { text: todaySummary }}
            className="min-h-[88px] w-full justify-start gap-1.5 rounded-[24px] border border-border bg-surface px-4 py-3"
          >
            <Text className="text-label-medium text-muted-foreground">Today</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}
              className={`text-title-large font-semibold ${goalReached ? "text-success" : "text-foreground"}`}
              style={{ fontVariant: ["tabular-nums"] }}>
              {hasGoal ? `${formattedToday} / ${formattedGoal}` : formattedToday}
            </Text>
            {hasGoal && (
              <View className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <View
                  testID="dhikr-goal-progress"
                  className={`h-full rounded-full ${goalReached ? "bg-success" : "bg-primary"}`}
                  style={{ width: `${goalProgress * 100}%` }}
                />
              </View>
            )}
          </View>

          <View className="w-full items-center gap-2 px-1">
            {countError && <Text accessibilityRole="alert" className="text-sm text-destructive">{countError}</Text>}
            {goalReached && (
              <View className="flex-row items-center gap-1.5">
                <Check size={15} color={colors.success} />
                <Text accessibilityLiveRegion="polite" className="shrink text-body-medium font-medium text-success">
                  Daily goal complete
                </Text>
              </View>
            )}
            {/* Both resets only affect this dhikr and ask for confirmation first. */}
            <View className="w-full flex-row flex-wrap gap-2">
              <Pressable
                onPress={() => openReset("today")}
                disabled={controlsDisabled}
                accessibilityState={{ disabled: controlsDisabled, busy: resetting && resetTarget?.scope === "today" }}
                className="min-h-[48px] min-w-[136px] flex-1 flex-row items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 active:opacity-70 disabled:opacity-50"
                accessible
                accessibilityRole="button"
                accessibilityLabel="Reset today"
                accessibilityHint="Takes today's taps off today and the total."
              >
                <RotateCcw size={18} color={colors.mutedForeground} />
                <Text className="text-label-large font-medium text-muted-foreground">Reset today</Text>
              </Pressable>
              <Pressable
                onPress={() => openReset("all")}
                disabled={controlsDisabled}
                accessibilityState={{ disabled: controlsDisabled, busy: resetting && resetTarget?.scope === "all" }}
                className="min-h-[48px] min-w-[136px] flex-1 flex-row items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 active:opacity-70 disabled:opacity-50"
                accessible
                accessibilityRole="button"
                accessibilityLabel="Reset total"
                accessibilityHint="Sets today and the total for this dhikr to 0."
              >
                <Trash2 size={18} color={colors.mutedForeground} />
                <Text className="text-label-large font-medium text-muted-foreground">Reset total</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </ScrollView>
      <ConfirmDialog visible={resetTarget !== null}
        title={dialogTarget?.scope === "all" ? "Reset total?" : "Reset today’s count?"}
        message={dialogTarget?.scope === "all"
          ? `Today’s count and the total count for "${dialogName}" go back to 0. This cannot be undone.`
          : `Today’s taps for "${dialogName}" are removed from today and from the total. This cannot be undone.`}
        error={countError} confirmLabel={dialogTarget?.scope === "all" ? "Reset total" : "Reset today"} destructive
        onClose={() => { if (!resettingRef.current) setResetTarget(null); }} onConfirm={handleReset} />

    </View>
  );
}
