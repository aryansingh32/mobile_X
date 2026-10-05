import { useAppStore } from '../store/useAppStore';
import { getProfile } from '../api/user';

/**
 * Rewarded-ad coins are credited by Google's server-side callback, which
 * arrives some seconds — sometimes much longer — after the ad closes, and can
 * be declined (daily caps, flagged device). The UI adds the coins
 * optimistically; this reconciles the balance with what the server credited.
 *
 * The optimistic amount stays on screen until the server shows it (or the
 * wait runs out). Resyncing straight to the server balance at 3 s made the
 * coins visibly vanish whenever the callback was slower than that, and come
 * back later — it looked like the app taking coins away.
 */
const RESYNC_DELAYS_MS = [3000, 10000, 25000, 60000];
const PENDING_WAIT_MS = 60000;

let timers: ReturnType<typeof setTimeout>[] = [];
// Coins shown optimistically but not yet seen in the server balance, and the
// server balance they are measured against.
let pendingCoins = 0;
let baseline: number | null = null;
let pendingDeadline = 0;

/**
 * Sets the balance from a server value, keeping any optimistic ad credit the
 * server hasn't shown yet. Every screen that refreshes the profile goes
 * through this, so a refresh can't wipe a just-earned reward either.
 */
export const applyServerBalance = (server: number): void => {
  const { setBalance } = useAppStore.getState();
  if (pendingCoins > 0 && baseline !== null) {
    const credited = server - baseline;
    if (credited >= pendingCoins || Date.now() >= pendingDeadline) {
      // Confirmed, or the server never credited it: show the truth.
      pendingCoins = 0;
      baseline = null;
      setBalance(server);
    } else {
      setBalance(server + (pendingCoins - Math.max(0, credited)));
    }
    return;
  }
  setBalance(server);
};

export const scheduleBalanceResync = (optimisticCoins = 0): void => {
  if (optimisticCoins > 0) {
    if (pendingCoins === 0) {
      // The store already includes this optimistic credit.
      baseline = useAppStore.getState().coinBalance - optimisticCoins;
    }
    pendingCoins += optimisticCoins;
    pendingDeadline = Date.now() + PENDING_WAIT_MS;
  }

  timers.forEach(clearTimeout);
  timers = RESYNC_DELAYS_MS.map((delay) =>
    setTimeout(async () => {
      try {
        const profile = await getProfile();
        if (typeof profile?.coins === 'number') applyServerBalance(profile.coins);
      } catch {
        // Best effort — the next profile fetch reconciles anyway.
      }
    }, delay),
  );
};
