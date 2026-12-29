# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

Multi-region casual mobile users on Android looking for bite-sized entertainment (short videos, curated news, casual arcade games) alongside optional pocket rewards in one app.

- **Initial launch market:** India (INR `₹`, UPI cashouts, gift vouchers, and physical rewards are the current launch configuration; expansion to other regions and currencies is planned for later).

## Product Purpose

**ReelFlow** (`com.ascend.reelsapp`, in `modified2/reel-flow/`) is an Android entertainment and micro-earning app backed by a Node/Express/Prisma API (`backend/`), an operator web console (`admin-panel/`), and a bundled HTML5/Phaser game library (`games/`).

- **Entertainment surfaces:** Vertical YouTube Shorts (`Hot`), curated RSS news articles (`Discover`), 90+ instant HTML5 arcade games (`Games`), and an affiliate shopping storefront (`Shop` inside `Rewards`).
- **Reward economy:** Users earn **VIB** coins through opt-in rewarded ads, rewarded interstitial breaks, daily streaks, daily missions, approved offerwall tasks, verified affiliate purchases, and lifetime referral commissions on friends' redemptions, then redeem VIB in `Wallet` for UPI transfers, instant gift-card vouchers, or physical items.
- **Success:** Retaining casual users with a fast, genuinely usable entertainment hub while maintaining sustainable SSV-verified ad and offerwall monetization, reliable payout fulfillment, and full Play Store and YouTube policy compliance.

## Positioning

An entertainment-first casual mobile hub (Shorts, curated RSS news, 90+ HTML5 arcade games, and affiliate deals) paired with remote-controlled, server-verified (SSV) opt-in VIB rewards—rather than a bare ad-grinding or task-only utility app.

- Unlike passive watch-to-earn clones or ad-arbitrage wrappers, ReelFlow strictly decouples content consumption from payouts (no direct coins for watching Shorts or reading news) and controls reward rules, frequency caps, feature flags, and anti-fraud penalties dynamically from the backend and admin panel.

## Operating Context

- **Workspace scope:** This product record lives at the repository root and governs the **ReelFlow mobile app** (`modified2/reel-flow/`), interacting with its backend (`backend/`), operator admin console (`admin-panel/`), and static arcade catalog (`games/`).
- **Local stack & runtime:** React Native `0.81.5` + Expo SDK `54` (`expo-dev-client`, TypeScript, Zustand); local stack starts via `run-project.sh` (Backend + Admin panel + Android Metro over Tailscale) or Android Gradle/EAS builds (`android/`, `PLAYSTORE_DEPLOYMENT.md`).
- **Remote-controlled configuration:** `RemoteConfigProvider` fetches versioned config (`GET /api/config/remote`) into `useConfigStore` on mount, foreground, and every 15 minutes, falling back to cached state and `BUNDLED_DEFAULT_CONFIG` (`modified2/reel-flow/src/store/defaultConfig.ts`) offline. Operators configure ad units, placement intervals/cooldowns/session caps, reward rules, daily caps, feature flags, copy strings, and Home screen sections from `admin-panel/`.
- **Fulfillment & review queues:** `VOUCHER` redemptions with available `CatalogCode` inventory deliver codes immediately; `UPI`, `PHYSICAL`, and `CUSTOM` redemptions, self-attested `OfferwallCompletion` claims, and `AffiliatePurchase` tracking enter operator review queues in `admin-panel/` (`PENDING` before payout/credit).
- **Reset cadence:** Daily bonus, daily streaks, and daily missions reset at 00:00 UTC on the backend.

## Capabilities and Constraints

- **Currency & exchange:** In-app reward unit is **VIB** (`VIBIcon`), mapped to cash value via remote-configured `coinToInrRate` and gated by `minWithdrawalCoins` (currently denominated in INR `₹` for the initial launch market).
- **Platform boundary (Android launch, iOS deferred):** Android is production-configured (`compileSdkVersion` 35, `targetSdkVersion` 35, production AdMob App ID and ad units, `android/app/release.keystore`, hardware `BackHandler` support). iOS has no native `ios/` directory, and `modified2/reel-flow/app.json` still holds Google's sample test `iosAppId` and placeholder `iosUrlScheme` (`modified2/reel-flow/MONETIZATION_CHANGES.md`).
- **Binding Play Store, AdMob & YouTube TOS constraints:**
  - Watching YouTube Shorts or reading Discover news articles alone must never award VIB coins.
  - Native YouTube IFrame player controls, title/watermark top zone (`GESTURE_ZONE_TOP_INSET`), and progress/controls bottom zone (`GESTURE_ZONE_BOTTOM_INSET`) in `ShortItem.tsx` must remain unobstructed.
  - No chance-based or gambling reward mechanics (e.g., spin wheels/roulette) tied to cashable VIB payouts.
  - Rewarded ads (`REWARDED`, `REWARDED_INTERSTITIAL`, `REWARDED_DISCOVER`) rely on AdMob Server-Side Verification (SSV), abort on mid-ad backgrounding, enforce daily caps/cooldowns, and respect server-computed ad-farming abandonment penalties (`adFarmingGuard.ts`).
  - AdMob SDK must not initialize on emulators (`deviceSafety.ts`).
- **Low-memory Android budget:** Devices under 4 GB RAM (`LOW_MEMORY_DEVICE` in `ShortsFeed.tsx`) tighten mounted Shorts WebView windowing, and `VIBIcon` defaults to static frames (`vib-static.png`) outside focus-gated prominent spots to avoid Android bitmap/heap exhaustion.
- **Request integrity:** Mobile API calls in `src/api/client.ts` are HMAC-SHA256 signed (`x-api-signature`, `x-api-timestamp`, `x-api-nonce`) matching `backend/src/middlewares/signatureMiddleware.ts`, paired with device fingerprinting and root/emulator checks. Certificate pinning (`plugins/withCertificatePinning.js`) is present in `app.json` with `pins: []` until production pins are populated.
- **Authentication:** Google Sign-In (`@react-native-google-signin/google-signin`) is the sole active auth flow.
- **Explicitly deferred / undecided scope:**
  - **Phone / OTP login** (`OTPScreen.tsx` exists un-wired): undecided / deferred.
  - **Interests personalization** (`InterestsScreen.tsx` persists selections in `useAppStore` without backend/feed ranking wired): deferred.
  - **Leaderboard & Achievements** (`LeaderboardScreen.tsx`, `AchievementScreen.tsx` use mock/sample data behind `leaderboard_enabled` and `achievements_enabled` flags defaulting to `false`): deferred.
  - **Crypto withdrawals** (`enable_crypto_withdrawals` flag defaulting to `false`) and multi-currency payout support beyond INR/UPI: deferred past initial launch market.
  - **iOS release:** deferred until real iOS AdMob IDs, Google Sign-In URL scheme, and native iOS project are configured.
  - **Unset release configuration:** `EXPO_PUBLIC_PRIVACY_URL`, `EXPO_PUBLIC_TERMS_URL`, `EXPO_PUBLIC_SUPPORT_EMAIL`, `EXPO_PUBLIC_SENTRY_DSN`, and certificate pinning `pins` are empty/unconfigured in `modified2/reel-flow/.env.example`.

## Brand Commitments

- **Product name:** **ReelFlow** (`com.ascend.reelsapp`).
- **Currency identity:** **VIB** (`modified2/reel-flow/assets/images/vib.webp` and `vib-static.png`).
- **Copy & claim truthfulness:** Explanations in Help/FAQ, Refer & Earn, Pending Rewards, and Auth must reflect actual backend mechanics—never promise coins for watching Shorts, never promise referral bonuses that do not credit, never promise instant payouts for operator-reviewed withdrawals/tasks/affiliate purchases, and never display fabricated social proof (`auth.social_proof` defaults to empty unless set by operators).
- **Unreleased shell gating:** Incomplete or mock-backed surfaces (`LeaderboardScreen`, `AchievementScreen`) stay behind disabled feature flags (`false`) until wired to live backend data.

## Evidence on Hand

- **Mobile client & screens:** `modified2/reel-flow/App.tsx`, `modified2/reel-flow/src/screens/`, `modified2/reel-flow/src/components/`.
- **Brand & visual assets:** `modified2/reel-flow/assets/icon.png`, `adaptive-icon.png`, `splash-icon.png`, `favicon.png`, `wheel.png`, `pin.png`, `assets/images/welcome-hero.webp`, `assets/images/chest.webp`, `assets/images/vib.webp`, `assets/images/vib-static.png`.
- **Bundled game catalog & metadata:** `games/` (static HTML5/Phaser games) indexed for the app in `modified2/reel-flow/src/api/games_metadata.ts`.
- **Remote-config schema & bundled defaults:** `backend/prisma/schema.prisma` and `modified2/reel-flow/src/store/defaultConfig.ts`.
- **Explicit absences (must not be fabricated):**
  - No testimonials, user counts, or store ratings (`auth.social_proof` is blank by default).
  - No configured Privacy Policy URL, Terms & Conditions URL, or monitored support email (`modified2/reel-flow/.env.example`).
  - No live backend data for Leaderboards or Achievements.
  - No automated third-party verification for admin-curated `OfferwallTask` or `AffiliatePurchase` items (both require operator review).

## Product Principles

1. **Entertainment earns attention; opt-in actions earn rewards:** Keep Shorts, RSS news, and arcade games fast, usable, and free of forced paywalls or policy-violating passive watch payouts.
2. **Server truth over client assumptions:** Balances, ad eligibility, reward rules, daily caps, feature flags, and withdrawal states are authoritative on the backend; the client enforces guardrails and falls back cleanly on cached config when offline.
3. **Honesty at every reward state:** Clearly separate instant deliveries from operator-reviewed pending claims, expose real cooldowns and caps, and never invent numbers, social proof, or payout promises.
4. **Compliance is structural:** Preserve native YouTube player controls, exclude chance-based cash payouts, gate fraud/emulator vectors early, and keep unwired screens disabled until complete.
5. **Protect budget Android hardware:** Bound WebView concurrency, memory usage, and animated decoding so core feeds stay responsive on 2–4 GB devices.

## Accessibility & Inclusion

- **Motion sensitivity:** Honor OS Reduce Motion via `useReducedMotion` (`modified2/reel-flow/src/hooks/useReducedMotion.ts`) to suppress decorative looping animations while keeping essential state transitions intact.
- **Haptic control & navigation:** Provide a user-facing Haptic Feedback toggle in `SettingsScreen.tsx` (`hapticsEnabled`) and ensure consistent Android hardware back navigation across all overlays and in-app games.
- **Semantic controls:** Maintain clear `accessibilityRole`, `accessibilityLabel`, and `accessibilityState` metadata on interactive controls and screen actions.
