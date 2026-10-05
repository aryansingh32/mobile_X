import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Mirrors the web `prefers-reduced-motion` media query for RN screens that
 * run their own decorative Animated loops (falling embers, floating chips,
 * breathing glows) — those have no scroll/CSS layer to hook a media query
 * into, so this is the only way to honor the OS-level "Reduce Motion"
 * accessibility setting. Screens should skip starting/rendering purely
 * decorative loops when this is true; one-shot entrance transitions may run
 * but should drop translation and stagger (see FadeInItem).
 *
 * ── Why the shared subscription ──────────────────────────────────────────
 * This hook is used per *item* in several places (FadeInItem inside lists,
 * DepthLayer, useFloatLoop), so the naive version registered one native
 * AccessibilityInfo listener and fired one bridge round-trip per mounted
 * component — a 50-row list meant 50 subscriptions and 50 async reads of the
 * same OS flag. One module-level listener now fans out to every subscriber,
 * and the resolved value is cached so later mounts read it synchronously
 * instead of flashing the un-reduced state for a frame.
 */

let cachedValue: boolean | null = null;
let nativeSubscription: { remove: () => void } | null = null;
const subscribers = new Set<(value: boolean) => void>();

const publish = (value: boolean) => {
  if (cachedValue === value) return;
  cachedValue = value;
  subscribers.forEach((fn) => fn(value));
};

const ensureNativeSubscription = () => {
  if (nativeSubscription) return;

  nativeSubscription = AccessibilityInfo.addEventListener('reduceMotionChanged', publish);

  // Always re-probe when the native listener is (re)attached, not just on the
  // very first subscriber. While no component was subscribed we were not
  // listening, so the user could have toggled Reduce Motion in Settings and
  // we would never have seen the change event — serving a stale cached value
  // for the rest of the session. publish() dedupes, so a redundant probe
  // costs one async call and causes no re-render.
  AccessibilityInfo.isReduceMotionEnabled()
    .then((value) => publish(value))
    // Never let an accessibility probe break rendering — default to
    // "motion allowed", which is the pre-existing behaviour.
    .catch(() => publish(false));
};

const teardownIfUnused = () => {
  if (subscribers.size > 0 || !nativeSubscription) return;
  nativeSubscription.remove();
  nativeSubscription = null;
  // cachedValue is deliberately kept: the OS setting doesn't change while no
  // component is mounted, and keeping it avoids a first-frame flash on the
  // next mount.
};

export const useReducedMotion = (): boolean => {
  const [reduced, setReduced] = useState(cachedValue ?? false);

  useEffect(() => {
    subscribers.add(setReduced);
    ensureNativeSubscription();

    // A subscriber mounting after the value already resolved needs to catch
    // up — it initialised from the cache, but that cache may have been null.
    if (cachedValue !== null) setReduced(cachedValue);

    return () => {
      subscribers.delete(setReduced);
      teardownIfUnused();
    };
  }, []);

  return reduced;
};
