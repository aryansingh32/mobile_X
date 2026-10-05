import { useAppStore } from '../store/useAppStore';
import { getProfile } from '../api/user';

/**
 * Rewarded-ad coins are credited by Google's server-side callback, which
 * arrives some seconds after the ad closes and can be declined (daily caps,
 * flagged device). The UI adds the coins optimistically; this reconciles the
 * balance with what the server actually credited.
 */
let timers: ReturnType<typeof setTimeout>[] = [];

export const scheduleBalanceResync = (): void => {
  timers.forEach(clearTimeout);
  timers = [3000, 10000].map((delay) =>
    setTimeout(async () => {
      try {
        const profile = await getProfile();
        if (typeof profile?.coins === 'number') useAppStore.getState().setBalance(profile.coins);
      } catch {
        // Best effort — the next profile fetch reconciles anyway.
      }
    }, delay),
  );
};
