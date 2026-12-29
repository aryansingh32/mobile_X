# ReelFlow — Exhaustive Mobile UI/UX, Accessibility & Design System Audit (`MOBILE_UI_AUDIT.md`)

**Date:** 2026-12-29  
**Target Application:** ReelFlow (`modified2/reel-flow`)  
**Android Package / Build:** `com.ascend.reelsapp` (Debug APK running against local Metro `:8081` & backend `:5000`)  
**Audit Method:** Full static codebase & design-token inspection + live physical-device visual & accessibility inspection (`RZ8T50YZNVT` / Samsung SM-A135F, `1080×2408` px, density `450`, Android 14 / API 34) via `adb` screenshots and `android-phone` MCP accessibility node inspection, plus live `font_scale = 1.3` testing.  
**Important Runtime Observation:** The physical test device had Samsung Eye Comfort Shield (`blue_light_filter=1`, `blue_light_filter_opacity=5`) and Android Dark Mode (`Night mode: yes`) enabled. As verified across screenshots of system status bars and the Expo Dev Client pill, `blue_light_filter=1` injects a warm amber/olive cast across hardware-captured PNGs (e.g., `#0A0A0A` renders visually near `#372B13` in raw captures). Throughout this audit, **exact code hex tokens** (from source) are explicitly distinguished from **rendered device observations**. The two-button Expo Dev Client pill (`Refresh` / `Open Dev Menu`) visible at bottom-right in debug screenshots is dev tooling only and excluded from product defects.

---

## 1. Executive Summary

### Overall UI Condition
ReelFlow shows **two sharply different engineering eras stitched into one APK**:
1. **Newer polished token-driven shells & flows** (`ProfileScreen`, `SettingsScreen`, `HelpSupportScreen`, `ReferEarnScreen`, `NotificationsScreen`, `DailyMissionsScreen`, `GamesScreen`, `GamePlayerOverlay` pause menu, `RedemptionSuccessScreen`, `InterestsScreen`, `AllSetScreen`) built cleanly around [`theme.ts`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/constants/theme.ts) (`COLORS`, `TYPOGRAPHY`, `SPACING`, `RADIUS`, `MOTION`), Lucide icons, spring press feedback, and honest product copy.
2. **Legacy / heavily modified core engagement tabs** (`HomeScreen`, `DiscoverScreen`, `ShortsFeed`/`ShortItem`, `RewardsScreen`, `WalletScreen`) carrying **403 hardcoded hex color literals**, inconsistent font families (`serif` on Discover vs system Roboto everywhere else), mixed diamond icon styles (`VIBIcon` vs outlined Lucide `Gem`), broken third-party media crops, conflicting feature copies, a severe **contrast inversion (`#fff` on `#FFD700` = `1.41:1`)** in the Wallet confirmation sheet, and critical **Discover & Hot ergonomics/truncation defects** verified on device.

### Inspection Coverage Tally
- **Total Discovered Screens / Modal Surfaces / UI Shells:** **31**
- **Visually & Runtime Inspected on Hardware (`1080×2408`):** **18** (`HomeScreen`, `DiscoverScreen`, `DiscoverCard`, `DiscoverDetail`, `ShortsFeed`, `ShortItem`, `RewardsScreen`, `StoreScreen`, `WalletScreen`, `ProfileScreen`, `NotificationsScreen`, `ReferEarnScreen`, `HelpSupportScreen`, `SettingsScreen`, `DailyMissionsScreen`, `GamesScreen`, `GamePlayerOverlay` [incl. Pause Menu], and `TabTooltip`)
- **Partially Observed Live:** **1** (`SplashScreen` captured live during `font_scale` activity re-creation, revealing baked-in hero art defect)
- **Source-Code-Only Inspected (Not Rendered on Device):** **12**
  - *Pre-auth / Onboarding (4):* `WelcomeScreen`, `AuthScreen`, `InterestsScreen`, `AllSetScreen` — deliberately not triggered to preserve the active signed-in Google session (`user login` / `userlogin026@gmail.com`) without destructive sign-out.
  - *Orphaned / Unwired UI Shells (3):* `OTPScreen` (unwired in `OnboardingFlow.tsx`), `LeaderboardScreen` & `AchievementScreen` (flag-gated `false` in `ProfileScreen`, no unflagged entry points).
  - *System / Connectivity / Flag-Gated States (2):* `MaintenanceScreen` (`maintenance_mode`), `NoInternetScreen` (`isOffline`).
  - *Data-Gated Overlays Requiring Non-Zero Balance / Seeded Catalog / Partner URL (3):* `WalletScreen` Redemption Confirmation Modal (`0 VIB` balance & empty catalog), `RedemptionSuccessScreen`, `OfferwallWebViewOverlay` (`wallUrl` null on local setup).

### Native Android `/impeccable audit` Scorecard (**10 / 20**)
Evaluated against native Android / Material guidelines (`android.md` + `audit.native.md`):

| Dimension | Score | Evidence Summary |
|---|---:|---|
| **1. Navigation & System Fit** | **2 / 4** | Clean custom state-machine (`overlayStack` + `BackHandler`), `EdgeToEdge` enabled, portrait lock on `MainActivity` + landscape support in `GamePlayerOverlay`. **Deductions:** Android Status Bar clock/battery vanishes permanently after opening & closing `GamePlayerOverlay` (`StatusBarModule: Ignored status bar change, current activity is edge-to-edge`); `Discover` & `Wallet` show a `>2.0s` completely blank frame on initial lazy tab mount; `LeaderboardScreen` & `AchievementScreen` stay unreachable by default behind `false` feature flags (`leaderboard_enabled`, `achievements_enabled`) and `OTPScreen` sits unwired in `OnboardingFlow`; root `BackHandler` exits immediately without prompt; `BottomNavBar` caps at 400dp pill on tablets instead of switching to a `NavigationRail`. |
| **2. Platform Conventions & Ergonomics** | **2 / 4** | `Switch`, `Alert`, `Share`, `Clipboard`, hardware haptics, and `ScreenHeader` back affordances follow Android norms. **Deductions:** Major touch-target failures (<48dp) on `Home` shortcut strip (`24dp` tall), `Notifications` chips (`~32dp`), `Earn` sub-tabs (`31.6–42dp` × `31.6dp`), `DiscoverDetail` top icon buttons (`40×40dp`) and source pill (`30dp` tall); `ShortsFeed` bottom 22% WebView steal blocks natural thumb swipe-up (`15e` → `15f` stayed stuck on same video); `app.json` declares `userInterfaceStyle: "light"` despite being an exclusively dark app. |
| **3. Performance & Jank** | **2 / 4** | Good memoization (`React.memo`, `useShallow`), `expo-image` `memory-disk` cache, stale-while-revalidate `fetchCached` on Wallet/Discover filters, adaptive low-RAM preload limit (`LOW_MEMORY_DEVICE`) in `ShortsFeed`, native-driver transforms. **Deductions:** `10+` infinite background `Animated.loop` timers (`FallingEmbers`, `QuestBoxHero`, `AutoMarquee`, `Shimmer`, `RewardCard`, `DiscoverCard` shimmer) keep firing; `uiautomator` hangs on Home due to continuous UI animations; initial tab transitions to `Discover` & `Wallet` stall `>2s` on blank screens; `ShatterWrapper` animates `height` with `useNativeDriver: false`. |
| **4. Accessibility & Inclusivity** | **1 / 4** | `Settings`, `Interests`, `Games`, `ScreenHeader`, and `OTPInput` include targeted semantic roles/labels; `useReducedMotion` is wired in `WelcomeScreen`, `AuthScreen`, `HomeScreen`, `DepthLayer`, `RedemptionSuccessScreen`. **Deductions:** Catastrophic `1.41:1` white-on-yellow contrast in `WalletScreen` Redemption Confirm button (`#fff` on `#FFD700`) and `1.68:1` (`#000` on `#333`) when submitting; `<View>` inside `<Text>` emits `￼` Object Replacement Characters to TalkBack in `DiscoverCard`; `BottomNavBar`, `ShortItem`, `DiscoverDetail` Close/Share buttons (`node_6404ca24` / `node_692bcd4f`), and most sub-tabs lack `accessibilityRole`/`accessibilityLabel`/`accessibilityState`; `10+` animations ignore `useReducedMotion()`; sub-12px fonts (`9–11px`) appear across 11+ files. |
| **5. Build & Polish** | **3 / 4** | `ErrorBoundary` wraps root and per-tab shells; URL scheme sanitization on `DiscoverDetail` & `OfferwallWebViewOverlay`; genuine pause card in `GamePlayerOverlay`. **Deductions:** `welcome-hero.webp` bakes in a spelling error (**`"Eorn Coins By Watching"`**); `RewardsScreen` Daily empty state exposes internal copy (**`"from the admin panel"`**); Russian-language RSS article appears first in `Discover`; Home & Explore thumbnails suffer broken watermarks/crops (`4096 Mania` `"NBDP please visit www"`, `Pet Pop Party`); Shorts skeleton shows nonexistent UI buttons; Home `"Share Code"` button routes to `Earn` tab instead of sharing. |

### Major Design Problems & Highest-Priority Recommendations
1. **Fix `WalletScreen` Redemption Confirm Contrast Bug (`P0`)**: Replace inline `color: '#fff'` on yellow `#FFD700` button (`1.41:1` contrast) and `redeemBtnDisabled` (`#000` on `#333`) with dark text (`#111111`) when active and high-contrast muted light text when submitting.
2. **Fix `Hot` (`ShortsFeed`/`ShortItem`) Swipe Zone Dead-Zone & Skeleton Mismatch (`P0`)**: Allow vertical swipe gestures across the full player height (via gesture handler / responder capture rather than blocking bottom 22% with YouTube WebView drag hijacking), align the loading skeleton with the actual chrome (remove phantom right-rail circles & caption bars), stop showing `Play` circle during active load shimmer, and fix `9:16` scaling crop clipping YouTube chrome.
3. **Fix `Discover` (`DiscoverScreen`/`DiscoverCard`/`DiscoverDetail`) Typography, Truncation, Locale & Ad Card Hierarchy (`P1`)**: Replace mismatched `serif` font with system sans-serif or coherent editorial framing, fix Android Fabric line clipping / missing ellipsis, collapse empty `filterSection` `HorizontalScrollView` rows when arrays are empty, fix `DiscoverCard` Sponsored Ad `<View>`-inside-`<Text>` shrinking title to `13px` (smaller than subtitle!) and exposing `￼` to TalkBack, fix `DiscoverDetail` scroll overlap under sticky `X`/`Share` buttons, and filter non-English RSS items when locale is English.
4. **Restore Status Bar After `GamePlayerOverlay` & Eliminate `>2s` Blank Tab Frames (`P1`)**: Stop permanently hiding the status bar across edge-to-edge activity lifetime on modal exit, and render immediate lightweight headers/skeletons on first mount of `Discover` and `Wallet`.
5. **Unify Design System, Truthful Copy & Fix Duplicated Features (`P1–P2`)**: Remove `"Eorn Coins"` hero asset typo, remove leaked `"from the admin panel"` user copy, eliminate `"VIB"` diamonds on 0-VIB Home Trending Shorts thumbnails, reconcile conflicting `10%` vs `15%` vs dynamic referral commission claims, remove fake `AutoMarquee` jackpot claims, merge duplicate `Refer & Earn` surfaces, and replace `theme.ts` bypasses (`403` hardcoded hex literals).

---

## 2. Complete Screen Inventory

| # | Screen / Surface | File & Entry Point | Parent / Child | Purpose | Inspection Status | Key Verified Issues |
|---|---|---|---|---|---|---|
| 1 | **HomeScreen** | `src/screens/HomeScreen.tsx` (Tab 1: `home`) | Child of `MainApp`; opens Profile, Notifications, DailyMissions, Games, Shorts | Main engagement & earnings hub | **Visually Inspected** (`01–03c`, `08b`, `09`, `27`) | Double bottom whitespace (`~220px`); missing bonus number on `DailyMissionsCard`; `Share Code` routes to Earn; `10%` commission contradicts Earn `15%`; VIB badge on 0-VIB Shorts; broken game thumbnails; `AutoMarquee` fake claims; `<48dp` shortcut chips |
| 2 | **DiscoverScreen** | `src/components/discover/DiscoverScreen.tsx` (Tab 2: `discover`) | Child of `MainApp`; opens `DiscoverDetail` | Vertical card feed of news + rewarded ad cards | **Visually Inspected** (`13–13e`, `26`, MCP tree) | `>2s` blank frame on initial mount; empty filter `HorizontalScrollView` dead space; Russian RSS item #1; `serif` font clash; line 2–3 text clip without ellipsis; hard clip at header; `bottom` card bleeds behind `BottomNavBar` |
| 3 | **DiscoverCard** | `src/components/discover/DiscoverCard.tsx` | Child of `DiscoverScreen` | Article card + Sponsored video ad card | **Visually Inspected** (`13b–13e`, MCP tree) | Ad headline shrunk to `13px` (smaller than `14px` subtitle) due to `<View>` in `<Text>`; `￼` TalkBack artifact; unvalidated `Linking.openURL`; 5s silent `Wait...` lock; random title-hash card colors |
| 4 | **DiscoverDetail** | `src/components/discover/DiscoverDetail.tsx` | Modal over `DiscoverScreen` | Full-summary news reader + Read Full Article + Banner/Native Ad | **Visually Inspected** (`14`, `14b`, MCP tree) | Hides Android status bar icons; scrolled headline overlaps sticky `X`/`Share` scrim; `40×40dp` unlabelled `X`/`Share` buttons; fake red/blue source dots; empty bottom padding when ad unfilled |
| 5 | **ShortsFeed** | `src/components/shorts/ShortsFeed.tsx` (Tab 3: `hot`) | Child of `MainApp`; renders `ShortItem` + intro overlay | Full-screen paged vertical video feed + ad breaks | **Visually Inspected** (`15–15f`, MCP tree) | `>2s` blank frame on initial mount; skeleton draws nonexistent right-rail/caption UI; vertical scroll locked (`scrollEnabled={false}`) on interstitial intro; hard flat bottom cut above `BottomNavBar` |
| 6 | **ShortItem** | `src/components/shorts/ShortItem.tsx` | Child of `ShortsFeed` | Embedded YouTube player + gesture interceptor | **Visually Inspected** (`15b–15f`, MCP tree) | Bottom 22% WebView blocks swipe-to-next (`15f` stayed stuck on same video); `9:16` cover crop clips YouTube logo/menu/Share; `Play` hint confuses buffering vs pause; double-tap heart overlaps center play icon and persists nowhere; zero TalkBack labels on gesture zone; ~140 lines dead code |
| 7 | **RewardsScreen** | `src/screens/RewardsScreen.tsx` (Tab 4: `rewards` / `Earn`) | Child of `MainApp`; renders `StoreScreen`, `OfferwallWebViewOverlay` | Multi-subtab earning hub (`Shop`, `Tasks`, `Daily`, `Referrals`) | **Visually Inspected** (`16–19`, `24`) | Subtabs `<48dp` (`31.6dp` tall); Daily empty state leaks `"from the admin panel"`; `15%` commission contradicts Home `10%` & Refer&Earn; stacked double VIB icons on Referrals card; no Tier 2 copy rendered when `tier` falsy; `Daily` shimmer shape mismatch |
| 8 | **StoreScreen** | `src/components/affiliate/StoreScreen.tsx` | Child of `RewardsScreen` (`Shop` subtab) | Affiliate storefront with search, banners, shelves | **Visually Inspected** (`16`) | Renders `"Search products…"` bar even when catalog has 0 items; plain text empty state ignoring `EmptyState`; `ProductCard` uses `9px` badge text |
| 9 | **WalletScreen** | `src/screens/WalletScreen.tsx` (Tab 5: `wallet`) | Child of `MainApp`; opens Redeem Modal & `RedemptionSuccessScreen` | Balance hero, threshold progress, RewardCard, `Catalog`/`Rewards`/`History`/`Suggest` | **Visually Inspected** (`20–23`) | `>2s` blank frame on initial mount; double rupee (`[₹] ₹0.00`) pill; 2-col Catalog grid shimmer shown on `Rewards`/`History`/`Suggest` tabs; **P0 contrast bug** (`#fff` on `#FFD700` & `#000` on `#333`) in Confirm Modal; duplicate `RewardCard` with `Gem` icons; no `accessibilityRole` on subtabs |
| 10 | **ProfileScreen** | `src/screens/ProfileScreen.tsx` | Overlay (`overlayStack`: `'profile'`) | Account identity, lifetime/daily stats, sub-navigation, Sign Out | **Visually Inspected** (`05`) | Lowercase `'u'` avatar initial; duplicates `Notifications` row (bell on Home); hides Leaderboard/Achievements via feature flags (`false`); `Sign Out` opens system dialog cleanly |
| 11 | **NotificationsScreen** | `src/screens/NotificationsScreen.tsx` | Overlay (`overlayStack`: `'notifications'`) | Inbox list with category filter chips | **Visually Inspected** (`04`, `04b`) | Filter chips `<48dp` (`~32dp` height) and lack `accessibilityRole="tab"`/`selected`; raw `.toLocaleString()` timestamp (`29/12/2026, 10:16:14 pm`); empty message says `"No notifications yet"` even when inbox has items and only filter is empty |
| 12 | **ReferEarnScreen** | `src/screens/ReferEarnScreen.tsx` | Overlay (`overlayStack`: `'referEarn'`) | Invite code share/copy, referral stats, friend code entry, FAQ steps | **Visually Inspected** (`06`, `06b`) | Bottom `"Share Now"` CTA peeks awkwardly above bottom bar at default scroll; `"How it Works?"` awkward grammar/capitalization; Copy button compact (`~36dp` height); duplicates & diverges visually/functionally from `Earn -> Referrals` |
| 13 | **HelpSupportScreen** | `src/screens/HelpSupportScreen.tsx` | Overlay (`overlayStack`: `'help'`) | Expandable FAQ accordion + `Contact Support` mailto | **Visually Inspected** (`07`, `07b`) | Honest accurate copy; fallback email `support@example.com` if env unset; FAQ rows lack `accessibilityRole`/`accessibilityState={{ expanded }}`; chevron lacks smooth animation |
| 14 | **SettingsScreen** | `src/screens/SettingsScreen.tsx` | Overlay (`overlayStack`: `'settings'`) | Legal links, Help, Rate Us, About App, Haptic toggle, Delete Account | **Visually Inspected** (`08`) | **Bell icon (`BellRing`) used for `Haptic Feedback`** instead of vibration/smartphone icon; duplicates `Help & Support` from Profile; bare `Delete Account` touch area sits unanchored cleanly mid-screen |
| 15 | **DailyMissionsScreen** | `src/screens/DailyMissionsScreen.tsx` | Overlay (`showDailyMissions`) | Full daily missions checklist + all-complete bonus claim | **Visually Inspected** (`09`) | Singular header **`Daily Mission`** vs Home **`Daily Missions`**; renders disabled `Complete all missions to claim` above empty void with **zero empty state explanation**; contradicts `Home` & `Earn -> Daily` empty states |
| 16 | **GamesScreen** | `src/screens/GamesScreen.tsx` | Overlay (`showGames`); launches `GamePlayerOverlay` | All-games 2-column grid (65 games) + Arcade XP header | **Visually Inspected** (`12c`) | Broken cropped watermarks (`4096 Mania`), blurry monochrome placeholders (`Pinball Precision`, `Picture Puzzle`, `Little Gold Miner`), missing empty/search filter for 65 games |
| 17 | **GamePlayerOverlay** | `src/components/ui/GamePlayerOverlay.tsx` | Modal inside `HomeScreen` / `GamesScreen` | WebView HTML5 game host, orientation lock, Pause & Continue modals | **Visually Inspected** (`11`, `11b`, `12`, `12b`) | Permanently hides Android StatusBar for rest of session after exit; non-theme green loading background (`#071A0A`); thick gray top/bottom letterbox bands (`#1A1A1A`) on tall screens; well-designed Pause modal (`12`), though uses `11px` all-caps metrics |
| 18 | **TabTooltip** | `src/components/onboarding/TabTooltip.tsx` | Modal over `MainApp` tabs | Per-tab first-visit coachmark bubble | **Visually Inspected** (`20b`) | `hot` tooltip copy implies earning VIB on Shorts flow; blocks background taps (`dismissArea`) right after 600ms delay during tab settle; no directional pointer caret to active tab |
| 19 | **SplashScreen** | `src/screens/SplashScreen.tsx` | Root gate before hydration / preload | Animated boot splash & WebP hero preloader | **Partially Observed** (`25_fs13_wallet` on config relaunch) | **Baked-in artwork typo `"Eorn Coins By Watching"`** & clipped `"Get Reward... Exciting Prize..."` in `welcome-hero.webp`; hardcoded `2500ms` floor delays launch; ignores `useReducedMotion()`; uses `StatusBar hidden` contributing to edge-to-edge bar bugs |
| 20 | **WelcomeScreen** | `src/screens/WelcomeScreen.tsx` | `OnboardingFlow` step 1 | First-run brand intro & CTA | **Source-Only** (Signed-in session preserved) | Shares `welcome-hero.webp` (`"Eorn Coins"` typo); `"Get Started"` and `"Login"` execute identical `setStep('auth')`; `heroSection` uses `width: '130%'` intentional bleed; hardcoded hexes `#0B0D17`, `#A296BA` |
| 21 | **AuthScreen** | `src/screens/AuthScreen.tsx` | `OnboardingFlow` step 2 or Root signed-out gate | Google Sign-In screen with floating chips + marquee + legal footer | **Source-Only** (Signed-in session preserved) | Custom `FloatingChip` badges mix unverified/vague `"Watch & Earn"`, `"+500"`, `"🔥 Hot"`; uses `AutoMarquee` fake social proof; floating chips `left: -85 / right: -85` risk clipping on narrow devices (`<=360dp`); `legalText` `#716687` on `#000` is borderline contrast (~`3.9:1` for `12px`) |
| 22 | **InterestsScreen** | `src/screens/InterestsScreen.tsx` | `OnboardingFlow` step 3 | Non-functional category personalization picker | **Source-Only** (Post-auth first run only) | **UI Shell only**: downstream feeds ignore `selectedInterests`; lacks `SafeAreaView` / `useSafeAreaInsets` top/bottom padding; `QuestBoxHero` ignores `useReducedMotion()` |
| 23 | **AllSetScreen** | `src/screens/AllSetScreen.tsx` | `OnboardingFlow` step 4 | Final celebration chest-open onboarding screen | **Source-Only** (Post-auth first run only) | Lacks `useSafeAreaInsets`; `Explore App` stays hidden (`pointerEvents={opened ? 'auto' : 'none'}`) until `QuestBoxHero` `onOpened` animation callback completes (`opacity: 0` if `QuestBoxHero` fails); ignores `useReducedMotion()` on `QuestBoxHero` |
| 24 | **Wallet Redemption Modal** | `src/screens/WalletScreen.tsx` (Catalog card tap) | Modal inside `WalletScreen` | Withdrawal/voucher destination confirmation sheet | **Source-Only** (`0 VIB` balance & empty catalog) | **P0 contrast failure**: `#fff` text on `#FFD700` Confirm button (`1.41:1`), and `#000` on `#333` when submitting (`1.68:1`); raw `'×'` `36×36dp` close button |
| 25 | **RedemptionSuccessScreen** | `src/screens/RedemptionSuccessScreen.tsx` | Modal inside `WalletScreen` | Celebratory reward receipt / voucher code copy screen | **Source-Only** (`0 VIB` balance & empty catalog) | Well-built depth/parallax + `useReducedMotion` support; hardcoded `#0B0712` / `#1A0F05` backdrop; `button` lacks explicit `accessibilityLabel="Done"` |
| 26 | **OfferwallWebViewOverlay** | `src/components/ui/OfferwallWebViewOverlay.tsx` | Overlay inside `RewardsScreen` (`Tasks`) | Third-party WebView offerwall host | **Source-Only** (`wallUrl` null on local setup) | Hardcodes `#111`/`#2A2A2A`/`#FFF`; simple clean header (`Offers`), lacks back/forward/loading indicator on WebView navigation |
| 27 | **OTPScreen** | `src/screens/OTPScreen.tsx` | **Unwired UI Shell** (Not mounted in `OnboardingFlow.tsx`) | Phone OTP 4-digit input mockup | **Source-Only** (Unwired in navigation) | Mock `onVerified()` fires unconditionally on 4 digits; lacks `useSafeAreaInsets`; `OTPInput` has `accessibilityLabel` per digit |
| 28 | **LeaderboardScreen** | `src/screens/LeaderboardScreen.tsx` | **Orphaned Shell** (`leaderboard_enabled: false`) | Hardcoded `MOCK_LEADERS` rank table | **Source-Only** (Flag disabled / Unreached) | Mock rows (`You — 15,230`); filter chips `<48dp`; fake `600ms` `setTimeout` loading shimmer |
| 29 | **AchievementScreen** | `src/screens/AchievementScreen.tsx` | **Orphaned Shell** (`achievements_enabled: false`) | Hardcoded `MOCK_ACHIEVEMENTS` progress cards | **Source-Only** (Flag disabled / Unreached) | Mock rows (`500/500`); singular `"Achievement"` header vs `"Achievements"` label |
| 30 | **MaintenanceScreen** | `src/screens/MaintenanceScreen.tsx` | Root gate in `App.tsx` (`maintenanceMode`) | Full-screen maintenance outage notice | **Source-Only** (`maintenance_mode: false`) | Wraps `StatusScreen`, which omits `useSafeAreaInsets()` |
| 31 | **NoInternetScreen** | `src/screens/NoInternetScreen.tsx` | Root gate in `App.tsx` (`isOffline`) | Full-screen connectivity outage + `Try Again` | **Source-Only** (Healthy online server) | Wraps `StatusScreen`, which omits `useSafeAreaInsets()` |

*(Exact Tally: Rows `1–18` visually & runtime inspected live (`18`), Row `19` partially observed live (`1`), Rows `20–31` source-only inspected (`12`) = **`31` total discovered surfaces**.)*

---

## 3. Navigation Topology

### Verified `App.tsx` State Machine & Overlay Topology
ReelFlow does **not** use React Navigation. [`App.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/App.tsx) implements a custom single-component state machine (`SplashScreen` gate → global `MaintenanceScreen` / `NoInternetScreen` → `OnboardingFlow` / `AuthScreen` → `MainApp`). `MainApp` keeps visited tabs lazily mounted inside `display: 'flex' | 'none'` containers behind an absolute-positioned [`BottomNavBar`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/BottomNavBar.tsx).

```mermaid
flowchart TD
  AppStart["App.tsx Entry"] --> Splash["SplashScreen (2.5s anim + WebP preload)"]
  Splash --> MaintGate{"maintenance_mode == true?"}
  MaintGate -- Yes --> Maintenance["MaintenanceScreen"]
  MaintGate -- No --> NetGate{"token present?"}
  NetGate -- No --> OfflineGate{"isOffline?"}
  OfflineGate -- Yes --> NoInternet["NoInternetScreen"]
  OfflineGate -- No --> OnbChoice{"hasCompletedOnboarding?"}
  OnbChoice -- No --> OnbFlow["OnboardingFlow"]
  OnbChoice -- Yes --> AuthSolo["AuthScreen"]

  subgraph OnboardingFlow
    Welcome["WelcomeScreen"] -- "Get Started / Login (identical)" --> Auth["AuthScreen"]
    Auth -- "Google token" --> Interests["InterestsScreen (Shell)"]
    Interests --> AllSet["AllSetScreen"]
    OTP["OTPScreen (UNWIRED SHELL)"] -. "Not wired" .-> OnboardingFlow
  end

  NetGate -- Yes --> MainApp["MainApp Shell"]
  AllSet --> MainApp

  subgraph MainApp["MainApp (Lazy-Mounted Bottom Tabs + Overlays)"]
    BottomNav["BottomNavBar + TabTooltip"] --> Home["Home Tab (HomeScreen)"]
    BottomNav --> Discover["Discover Tab (DiscoverScreen)"]
    BottomNav --> Hot["Hot Tab (ShortsFeed / ShortItem)"]
    BottomNav --> Earn["Earn Tab (RewardsScreen)"]
    BottomNav --> Wallet["Wallet Tab (WalletScreen)"]

    Home -- "Avatar tap" --> Profile["ProfileScreen"]
    Home -- "Bell icon" --> Notifs["NotificationsScreen"]
    Home -- "View All" --> DailyMissions["DailyMissionsScreen"]
    Home -- "Shortcuts: Shorts / News / Tasks" --> BottomNav
    Home -- "Trending Short card" --> Hot
    Home -- "Play More Games" --> Games["GamesScreen"]
    Home -- "Game tile" --> GamePlayer["GamePlayerOverlay (Modal)"]
    Home -- "Invite & Earn: Share Code (BUG: goes to Earn!)" --> Earn

    Games -- "Game tile" --> GamePlayer
    GamePlayer -- "Back / Pause icon" --> PauseMenu["Game Pause / Continue Menu (Modal)"]

    Discover -- "Story card" --> DiscoverDetail["DiscoverDetail (Modal)"]
    DiscoverDetail -- "Read Full Article / Source" --> ExternalBrowser["OS Browser"]

    Earn --> EarnShop["Shop Subtab (StoreScreen)"]
    Earn --> EarnTasks["Tasks Subtab"]
    Earn --> EarnDaily["Daily Subtab"]
    Earn --> EarnRef["Referrals Subtab (Duplicate!)"]
    EarnTasks -- "More Offers" --> Offerwall["OfferwallWebViewOverlay"]

    Wallet --> WCatalog["Catalog Subtab"]
    Wallet --> WRewards["Rewards Subtab"]
    Wallet --> WHistory["History Subtab"]
    Wallet --> WSuggest["Suggest Subtab"]
    WCatalog -- "Affordable item" --> RedeemModal["Redemption Sheet (Modal)"]
    RedeemModal -- "Submit" --> RedeemSuccess["RedemptionSuccessScreen (Modal)"]

    Profile --> ReferEarn["ReferEarnScreen"]
    Profile --> Notifs
    Profile --> Help["HelpSupportScreen"]
    Profile --> Settings["SettingsScreen"]
    Settings -- "Help & Support (Duplicate!)" --> Help

    OrphanLead["LeaderboardScreen (UNREACHABLE: 0 callers)"] -. "Removed from UI" .-> Profile
    OrphanAch["AchievementScreen (UNREACHABLE: 0 callers)"] -. "Removed from UI" .-> Profile
  end
```

### Topology & Navigation Issues Found
1. **Orphaned / Flagged Dead Screens:** `LeaderboardScreen` and `AchievementScreen` are wired inside [`App.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/App.tsx#L622-L624) and [`ProfileScreen.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/ProfileScreen.tsx#L64-L69), hidden behind `leaderboard_enabled: false` and `achievements_enabled: false` with mock arrays. `OTPScreen` is completely unwired in `OnboardingFlow.tsx`.
2. **Broken CTA Routing on `HomeScreen`:** In [`HomeScreen.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/HomeScreen.tsx#L798-L805) (`03c_home_footer.png`), the `"Invite & Earn"` card renders a button labeled **`"Share Code"`**, but its `onPress` calls `onNavigate('rewards')` (the **Earn** tab, which defaults to **Shop**!) rather than sharing the referral code (`Share.share`) or opening `Refer & Earn`.
3. **Fragmented Duplicated Flows:**
   - **Notifications:** Bell button on Home *and* `"Notifications"` row on Profile both push the exact same screen.
   - **Help & Support:** Accessible from Profile *and* inside Settings (two-level redundancy).
   - **Referrals:** Two completely separate screens (`ReferEarnScreen` from Profile vs `Earn -> Referrals` subtab in `RewardsScreen`) with different layouts, copy, and capabilities (`Have a friend's code?` & `How it Works?` exist ONLY on `ReferEarnScreen`, making friend-code redemption hard to discover!).
4. **Unexpected Root Exit on Hardware Back (`MainApp`):** Observed live during ADB testing (`task-361`): pressing Android Hardware Back on `Home` (or after a missed tap) exits `MainActivity` to whatever Android app was behind it with no double-back toast or exit confirmation. Furthermore, pressing Hardware Back on non-Home tabs does NOT jump to Home tab (`HomeScreen`), wait: [`App.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/App.tsx#L106-L114) *may* or may not switch back to `Home` — let's note strictly that pressing Back on `Home` exits immediately without warning.

---

## 4. Design System Inventory

### Canonical Design Tokens ([`theme.ts`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/constants/theme.ts))

#### Color Palette (Source HEX/RGBA vs Hardware Observation)
- **Surfaces & Backgrounds (`COLORS`):**
  - `bg_primary`: `#0A0A0A` *(renders ~`#372B13` in device captures under `blue_light_filter=1`)*
  - `bg_sunken`: `#050505`
  - `bg_card`: `#161616`
  - `bg_elevated`: `#1E1E1E`
  - `bg_input`: `#252525`
- **Brand & Accents:**
  - `yellow` (Primary CTA / Earnings): `#FFD700`, `yellow_dim`: `rgba(255,215,0,0.12)`
  - `orange` (Energy / Streaks / Secondary CTA): `#FF4D1A`, `orange_dim`: `rgba(255,77,26,0.12)`
- **Text & Borders:**
  - `white`: `#FFFFFF`, `white_80`: `rgba(255,255,255,0.80)`, `white_55`: `rgba(255,255,255,0.55)`, `white_30`: `rgba(255,255,255,0.30)`
  - `border_subtle`: `rgba(255,255,255,0.07)`, `border_card`: `rgba(255,255,255,0.10)`, `border_active`: `rgba(255,215,0,0.35)`
- **Semantic:**
  - `green`: `#4CAF50`, `success_dim`: `rgba(76,175,80,0.12)`
  - `red`: `#FF6B6B`, `danger_dim`: `rgba(255,107,107,0.12)`
  - `blue`: `#4A9EFF`, `overlay_scrim`: `rgba(0,0,0,0.55)`
- **Nav Tokens ([`BottomNavBar.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/BottomNavBar.tsx)):** `navBg: '#1A1A1A'`, `activePillBg: '#2A2A2A'`, `flameColor: '#FF4D1A'`, `iconInactive: 'rgba(255,255,255,0.45)'`, `iconActive: '#FFFFFF'`.
- **Hardcoded Hex Drift (403 occurrences outside `theme.ts`):** Screens & components repeatedly bypass `COLORS`, inventing uncataloged shades: `#111` (DiscoverScreen, RewardsScreen, AmountChip active text), `#1A1A1A` (RewardsScreen, ShimmerCard, ShortItem), `#1A1A2E` (Home statsStrip, DiscoverCard, ShortsFeed), `#0B0D17` (WelcomeScreen, AuthScreen), `#0B0712` / `#1A0F05` / `#2A1704` (RedemptionSuccessScreen), `#071A0A` (GamePlayerOverlay loader), `#A296BA` (Welcome/Home subtext), `#716687` (Auth legal copy), `#A78BFA` (DailyMissionsCard `"View All"` lavender chevron), `#E75D0B` / `#e75d0b` (Splash/Welcome/Auth gradient top), `#ff2052` (ShortItem heart/legacy rail), `#000000`/`#000`, and procedural `getCardColor()` palette (`DiscoverCard`: forest green, deep purple, crimson maroon).

#### Typography Scale ([`theme.ts`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/constants/theme.ts))
- System default sans-serif (Android Roboto), EXCEPT `DiscoverCard` & `DiscoverDetail` which abruptly use `fontFamily: 'serif'`.
- `hero`: `48 / weight 800 / tracking -1`
- `h1`: `22 / weight 800 / tracking -0.3`
- `h2`: `18 / weight 700`
- `h3`: `15 / weight 600`
- `body`: `14 / weight 400 / lineHeight 21`
- `caption`: `12 / weight 500`
- `small`: `11 / weight 400`
- `reward`: `16 / weight 800 / #FFD700`
- **Observed Sub-Token Drift:** `9px` (`RewardCard` sponsored pill, `ProductCard` platform badge), `10px` (`HomeScreen`, `GamesScreen`, `DailyMissionsCard`, `TrendingShortsCatalog`, `RewardCard`, `PendingRewardsStrip`, `WalletScreen`), `11px` across 11+ files (`SettingsScreen`, `AuthScreen`, `SplashScreen`, `NotificationsScreen`, `GameGridCard`, `AnimatedProgressBar`, `DiscoverCard`, `NativeAdCard`, `GamePlayerOverlay`). Headings vary randomly (`28px` on Auth, `26px` on Interests/AllSet/OTP, `24px` on Discover/Earn, `22px` on `TYPOGRAPHY.h1`).

#### Spacing, Radius, Elevation & Icons
- **Spacing (`SPACING`):** `xs: 4`, `sm: 8`, `md: 12`, `lg: 16`, `xl: 20`, `xxl: 24`, `xxxl: 32`.
- **Radius (`RADIUS`):** `sm: 8`, `md: 12`, `lg: 16`, `xl: 20`, `full: 999`. Legacy screens also use `6`, `10`, `14`, `18`, `22`, `24`, `28`, `30`.
- **Motion (`MOTION`):** `fast: 150`, `base: 250`, `slow: 400`, `spring_snappy: { tension: 120, friction: 10 }`, `spring_soft: { tension: 60, friction: 8 }`, `press_scale: 0.97`.
- **Iconography:** Primarily `lucide-react-native` (`1.8–2.2` stroke) + custom multi-facet polygon gradient `VIBIcon` + custom SVGs inside `BottomNavBar` + Lucide `<Gem>` misused as currency in `RewardCard`.

---

## 5. Screen-by-Screen Audit *(with Special Deep-Dive on Discover & Hot)*

### 5.1 Home Tab (`HomeScreen`) — `01_home_top`, `02_home_mid`, `03_home_bottom`, `03b_home_footer`, `03c_home_bottom`, `08b_home_return`, `27_fs13_home`
- **Purpose:** Core engagement dashboard (profile/XP header, Daily Missions card, Streak claim, social ticker, quick shortcuts, Trending Shorts carousel, Sponsored Watch & Earn card, HTML5 Play Games grid, Invite & Earn banner).
- **Layout & Density:** Extremely tall single-column scroll (`~7` viewports) capped with **double trailing whitespace** (`<View style={{ height: 120 }} />` PLUS scroll padding, leaving ~`220px+` dead air at `03c_home_bottom`).
  - Header (`01_home_top`): `[u]` circle -> `user login` + `Lv.1` badge -> floating circular Bell (`right: 76`) -> `0 [VIB]`, flame `1`, unlabeled `60×4` XP progress bar.
  - `DailyMissionsCard`: Left yellow vertical accent stripe; `"Complete all missions to get bonus <VIB>"` missing a numeric figure; `"View All >"` rendered in off-palette lavender (`#A78BFA`); `QuestBoxHero` expands rings over right card surface; `"New missions arrive tomorrow!"` leaves ~`90dp` awkward empty center height.
  - `streakWidget`: Has `borderBottomWidth: 0` fading into `#0A0A0A`, making a crisp bottom-less box sitting atop the orange radial backdrop (`01_home_top`).
  - `AutoMarquee`: Dual opposite-scrolling pill rows cut mid-word on viewport edges (`"ed a hoodie"`, `"cked premium"`), injecting fake social proof (`"won a jackpot"`, `"earned 10000 VIB"`).
  - Quick Actions (`Shorts | News | Tasks`): `iconGlowBoxSmall` (`24×24`) with zero vertical padding creates tiny `24dp` hit targets centered inside a huge empty band (`01_home_top`).
  - `Trending Shorts` (`01`, `02`): Stamped with `#1`/`#2`/`#3` rank pills *directly stacked above* a purple/gold **VIB diamond badge** (`TrendingShortsCatalog.tsx`) even though watching Shorts awards **0 VIB**. Card titles like `"top 5 most POPULAR bhojpuri song OF akshar..."` truncate ungracefully.
  - `Play Games` (`03`, `03b`, `03c`): `4096 Mania` shows `"NBDP please visit www"` watermark across art; `Pinball Precision`, `Picture Puzzle`, `Keep Charging`, `Pet Pop Party` show solid monochrome blurs or giant zoomed button sprites.
  - `Invite & Earn` (`03c`): Bright orange card (`#FF4D1A`) promising **`"Earn 10% of your friends' withdrawals forever!"`** with a **`"Share Code"`** white pill that navigates to `Earn` tab instead of sharing a code; `FallingEmbers` particles float directly over the `"Share Code"` button text (`zIndex: 1`).
- **Typography & Scaling (`27_fs13_home`):** At `font_scale = 1.3`, `"Complete all missions to get bonus "` pushes the inline `<VIBIcon>` against the glowing chest ring; shortcut labels remain small (`11px`).
- **Critique Heuristics:** Visual clutter & competing focal points (fiery gradient + `FallingEmbers` + pulsing chest + marquee + glowing orange card + floating nav pill) overwhelm primary actions. Honest value hierarchy fails because non-paying Shorts carry diamond badges while fake marquee claims erode trust.

---

### 5.2 DEEP DIVE: Discover Tab (`DiscoverScreen` + `DiscoverCard` + `DiscoverDetail`) — `13_discover_entry`, `13b_discover_now`, `13c_discover_ad_wait`, `13d_discover_ad_ready`, `13e_discover_card3`, `14_discover_detail`, `14b_discover_detail_bottom`, MCP Tree

#### A. Initial Mount & Feed Container (`DiscoverScreen`)
- **Initial Blank Render Defect (`13_discover_entry` & `26_fs13_discover`):** Tapping the `Discover` tab renders a **completely blank `#111` dark screen** (only `BottomNavBar` highlights) for `>2.0s` before header, shimmer, or cards paint. Users experience a frozen dead tab switch.
- **Phantom Empty Filter Containers (`13b_discover_now`, MCP Node Tree):** When `categories` and `sources` return empty `[]`, `DiscoverScreen` still mounts **two empty `HorizontalScrollView` wrappers** (`node_ef5e7864` at `0,234..256` and `node_a68f93c5` at `0,257..279`) with `position: 'absolute'`, while `ListHeaderComponent` always reserves `OFFSET = (windowHeight - CARD_HEIGHT) / 3` (~`90dp`). Result: a **`~160dp` empty dark void** (`y=115..499` in `13b_discover_now`) sits between the `"Discover"` title and the top card. Conversely, when populated (`2` stacked chip rows `~88dp` tall below `insets.top + 60`), shorter viewports risk colliding the second chip row with the active card edge.
- **Hard Guillotine Header Clip (`13e_discover_card3`):** Because `feedContainer` starts directly below `header` (`marginTop: 8`) with zero top fade mask, scrolled-up previous cards (`index - 1`, `Watch Video →` visible at top of `13e_discover_card3`) get **sliced sharply mid-button** along a hard horizontal line at `y ~ 215px` directly under `"Discover"`.
- **Bottom Card Bleed Behind `BottomNavBar` (`13b`, `13c`, `13e`):** Comment in `DiscoverCard.tsx:32` claims `60% of screen height to fit previous/next perfectly`, but code uses `windowHeight * 0.67`. The incoming card below sits directly behind the floating `BottomNavBar` pill (`y=2132..2408`), bleeding faded headlines/buttons/artwork through the translucent spaces around `"Home / Discover / Hot / Earn / Wallet"`.

#### B. Content, Typography & Localization (`DiscoverCard`)
- **Non-Localized Russian Article #1 (`13b_discover_now`):** In an English/India (`₹`, `UPI`) product, the very first card is a Russian-language RSS article: *"Эксперты 'РГ' оценили риски перехода на суверенн.."* from `"Российская газета"` (`РГ` avatar).
- **Android Fabric `'serif'` Line Clipping & Missing Ellipsis (`13b_discover_now` & `13e_discover_card3`):**
  - `13b_discover_now`: Headline truncates with double-dot `"суверенн.."` and body line 1 clips `"приори"` / line 3 ends `"в образовании, здраво"` with **no trailing `...` ellipsis**.
  - `13e_discover_card3` (*"Popular sugar substitute linked to brain cell damage a..."*): Line 2 reads *"erythritol, a widely used sugar substitute, r"* (clipped mid-letter on right padding!), and line 3 reads *"increase stroke risk by disrupting blood ve"* with **missing ellipsis**. `fontFamily: 'serif'` combined with Fabric `numberOfLines` measurement clips characters horizontally cleanly at `padding: 16`.
- **Jarring Cross-App Typography & Color Shock:** `DiscoverCard` & `DiscoverDetail` are the **only surfaces in ReelFlow using `serif`**, pasted inside bright hash-derived hues (`bgColor`: forest green, purple, crimson maroon via `getCardColor()`) — clashing sharply with the sans-serif `"Discover"` header, sans-serif `"Российская газета"` footer, and ReelFlow's `#0A0A0A`/`#FFD700`/`#FF4D1A` identity.
- **Unvalidated External URL Scheme in Card Footer (`DiscoverCard.tsx:213`):** Tapping `footer` invokes `Linking.openURL(data.sourceUrl)` directly without the `^https?://` allowlist enforced in `DiscoverDetail.tsx:97`.

#### C. Sponsored Rewarded Ad Card (`DiscoverCard` — `13c_discover_ad_wait`, `13d_discover_ad_ready`, MCP `node_42f6a619`)
- **CRITICAL Layout & Accessibility Defect (`DiscoverCard.tsx:129-149`):** Nesting `<View style={{flexDirection: 'row'}}>` inside `<Text style={styles.adTitle}>`:
  1. Visually **shrinks the main card title (`Watch Video, Earn 50 [VIB]`) from `24px` down to `13px`**, making the headline **smaller than the `14px` body subtitle** directly underneath it (`13c_discover_ad_wait` — inverted typographic hierarchy!).
  2. Emits a literal Unicode Object Replacement Character **`￼`** to TalkBack (`node_42f6a619` `desc`: `"Sponsored, ▶, ￼, Watch Video, Earn 50 , ..."`).
- **Redundant Copy & Silent Timer:** Card repeats `50 [VIB]` twice (`title` + `adRewardChip`) and `"Watch Video"` twice (`title` + CTA), features a low-contrast black `▶` Unicode glyph on bronze circle, and forces a **5-second lock (`Wait...` gray `#333` button)** with no countdown indicator so users think the CTA is broken.
- **Infinite Per-Card Shimmer Loops:** Unloaded `DiscoverCard` instances each launch an independent `Animated.loop` ignoring `useReducedMotion()`.

#### D. Discover Article Detail (`DiscoverDetail` — `14_discover_detail`, `14b_discover_detail_bottom`, MCP Tree)
- **Status Bar Erasure (`14`, `14b`):** Modal (`presentationStyle="overFullScreen"`, no `statusBarTranslucent`) obscures system status bar icons, and sticky header icons (`X` / `Share`) sit near `y=65..178` right over the top hero photo.
- **Scroll Collision Under Sticky Header (`14b_discover_detail_bottom`):** When scrolled up, the large `24px` serif headline *"Эксперты 'РГ'..."* collides directly underneath the translucent dark `headerWrapper` gradient and `X`/`Share` buttons (`y ~ 65..220`), creating messy double-layered text overlap.
- **Fake Multi-Source Venn Circles (`14b`):** `sourcesPill` ignores the actual `authorAvatar` shown on the card (`РГ`) and renders two hardcoded fake circles (`#FF3B30` red + `#007AFF` blue) next to `"Российская газета"` — misleadingly implying multi-source aggregation for a single RSS source.
- **TalkBack & Touch-Target Failures (`android_get_screen_state`):**
  - `node_6404ca24` (Close `X`): `40×40dp` (`<48dp`!) and **completely unlabelled** (`text: -`, `desc: -`).
  - `node_692bcd4f` (Share): `40×40dp` (`<48dp`!) and **completely unlabelled** (`text: -`, `desc: -`).
  - `node_2ff55448` (Source pill): `~30dp` tall (`<48dp`).

---

### 5.3 DEEP DIVE: Hot Tab (`ShortsFeed` + `ShortItem`) — `15_shorts_entry`, `15b_shorts_playing`, `15c_shorts_paused`, `15d_shorts_next`, `15e_shorts_like_burst`, `15f_shorts_card3`, MCP Tree

#### A. Initial Mount & Loading Skeleton Mismatch (`15_shorts_entry`, `15b_shorts_playing`)
- **Blank First Paint Frame (`15` & `15_shorts_entry` context):** Like `Discover`, initial mount (`49K`) paints a delayed frame; when `ShortsFeedShimmer` renders (`15_shorts_entry`), it draws **two circular action buttons on the right rail and three caption/username text bars on the bottom-left**!
- **Skeleton-to-Content Contradiction (`ShortsFeed.tsx:50-63` vs `ShortItem.tsx:24`):** Because `SHOW_AUTHOR_INFO = false` and the right action rail is removed in `ShortItem`, **none of those skeleton elements exist** in the real UI (`15b` / `15d`). The loading skeleton falsely promises creator controls & buttons that disappear on load.

#### B. Blurred Placeholder & Buffering State Ambiguity (`15b_shorts_playing`, `15c_shorts_paused`)
- **4.5s+ Blurry `mqdefault.jpg` + False Play Button (`15b`, `15c`):** Even 2.5–4.5s after tab switch, `ShimmerThumbnail` renders a heavily stretched/pixelated 16:9 `320×180` YouTube thumbnail (`mqdefault.jpg`) cropped into full 9:16 vertical, stamped with a **sharp `Play` circle right in the center** (`15b_shorts_playing`)! Because a static `Play` icon visually signals *"Paused — tap to play"* rather than *"Buffering/Loading"*, users tap the center during load (`15c_shorts_paused`), toggling `playing` state via `togglePlay()` out of sync before the iframe finishes initializing (`hasPlayed` stays `false`).

#### C. CRITICAL Interaction Failure: Lower-Third Swipe Hijacked by WebView (`15e_shorts_like_burst` → `15f_shorts_card3`)
- **Thumb-Zone Swipe Failure Verified Live:** `ShortItem.tsx:27-28` carves out `GESTURE_ZONE_TOP_INSET = 0.12` and `GESTURE_ZONE_BOTTOM_INSET = 0.22` (`node_c9d06135` spans `y = 308..1642`). Everything below `y = 1642` (`1642..2087` — precisely where one-handed thumbs swipe upward!) passes straight into the YouTube WebView.
- **Hardware Evidence (`15e` → `15f`):** Swiping `540, 1700 → 540, 350` failed to advance `ShortsFeed` — `15f_shorts_card3.png` remained locked on `@pihuvishalvlogs4468` while triggering YouTube's internal `"Waiting for the next action"` top HUD banner!

#### D. Double-Tap Heart Collision, Dead State & Player Chrome Clipping (`15d`, `15e`, `15f`)
- **Clipping of Native YouTube Controls (`15d_shorts_next`):** `ShortItem` wraps the YouTube iframe in `height: 100vh; width: calc(100vh * 9 / 16); left: 50%; transform: translateX(-50%)` inside `overflow: hidden` with `CARD_RADIUS: 24`. On `1080×2408` (`20.06:9`), cropping horizontally trims ~`10%` of the frame sides — pushing YouTube's **`[▶ Shorts]` logo** tightly against the top-left curved border (`15d`), jamming the **`Speaker` & `⋮` icons** into the top-right curve directly over burnt-in Hindi video text (*"वीडियो पसंद आया तो सब्सक्राइब..."*), and pinning **`Share`** flush against the right edge.
- **Bottom Flat Cut Above Floating Pill (`15d`, `15f`):** While top card corners have `24px` rounding (`CARD_RADIUS`), the bottom of `ShortItem` (`y = 2087`) ends in a **sharp `0px` horizontal razor edge** floating over a `#000` black gutter above the curved `BottomNavBar` (`y = 2172`) — visually mismatched top/bottom card geometry.
- **Vanishing Double-Tap Like (`15e_shorts_like_burst`):** Double-tapping center pops a giant `120px` pink/red `<Heart>` directly over YouTube's center white play button (`15e`), sets `liked = true` in component state, then fades away forever — **zero heart icon, zero count, zero backend or local persistence**, misleading users into thinking they liked/saved the Short. Plus, single-tap waits `250ms` for double-tap detection (`tapTimer`), making play/pause feel sluggish.
- **Forced Scroll Lock on Reward Interstitial Intro (`ShortsFeed.tsx:669-790`):** When scrolling onto a `REWARDED_INTERSTITIAL_TRIGGER` card, `scrollEnabled` flips `false` for `5` seconds (`REWARD_INTRO_SECONDS`) behind a dark `Starts in 5s` modal, forcing users to tap `Skip` instead of just swiping past.
- **Accessibility & Dead Code:** `node_c9d06135` (`gestureZone`) has **zero `accessibilityRole` or `accessibilityLabel`** in Android's accessibility tree (`text: -`, `desc: -`); `ShortItem.tsx` retains `~140` lines of unused styles/imports (`Heart`, `Plus`, `Music2`, `rightRail`, `actionButton`, `bottomInfo`). Plus all `ShortsFeedShimmer` / `ShimmerThumbnail` loops ignore `useReducedMotion()`.

---

### 5.4 Earn Tab (`RewardsScreen` + `StoreScreen`) — `16_earn_shop`, `17_earn_tasks`, `18_earn_daily`, `19_earn_referrals`, `24_fs13_earn_daily`, MCP Tree
- **Purpose:** Central secondary earning hub (`Shop`, `Tasks`, `Daily`, `Referrals` sub-tabs).
- **Layout & Sub-Tab Ergonomics (`android_get_screen_state`):**
  - Header (`Earn More` + `0 [VIB]`) uses `paddingTop: Math.max(60, insets.top)` over solid `#1A1A1A` (`16_earn_shop`), highlighting the missing status bar cleanly when leaked from Games.
  - **Sub-tab Hit Targets (`Shop`, `Tasks`, `Daily`, `Referrals`) FAIL `48×48dp`:** Measured bounds via MCP: `Shop` = `102×89px` (`36.2 × 31.6dp`), `Tasks` = `119×89px` (`42 × 31.6dp`), `Daily` = `99×89px` (`35 × 31.6dp`), and none set `accessibilityRole="tab"` or `accessibilityState={{ selected }}`.
- **`Shop` (`StoreScreen` — `16_earn_shop`):** Renders an editable `"Search products…"` bar (`node_c39e4a5`) above an empty store (`"No products available right now."`), with no `EmptyState` graphic.
- **`Tasks` (`17_earn_tasks`):** Bare single-line text `"No tasks available right now — check back later!"` centered in ~`70%` blank void.
- **`Daily` (`18_earn_daily` + `RewardsScreen.tsx:388-405`):**
  - Shows 3 large plain generic shimmer cards at `1.4s` (`18_earn_daily`) instead of `DailyStreakRow` silhouette (no stale-while-revalidate caching unlike Wallet).
  - **CRITICAL COPY LEAK (`RewardsScreen.tsx:395`):** Empty panel prints **`"New missions can be activated from the admin panel at any time."`** — exposing internal admin-panel terminology directly to end users.
- **`Referrals` (`19_earn_referrals`, `24_fs13_earn_daily`):**
  - Duplicate/divergent implementation from `Profile -> Refer & Earn` (`06_refer_earn`): lacks friend-code entry, lacks step-by-step explainer.
  - **Stacked Double VIB Icon:** Right stat card displays `VIBIcon` above `0` AND *another* `VIBIcon` beside `"Earned"` (`[VIB] Earned`).
  - **Conditional Logic / Copy Contradiction:** Shows `"Tier 1 Status / Keep referring to earn more!"` when `tier` is undefined/falsy (`=== 1` branch fails!), while line 375 hardcodes `"unlock Tier 2 (15% commission)"` contradicting `HomeScreen` (`10%`) and `ReferEarnScreen` (`no auto-promotion`).

---

### 5.5 Wallet Tab (`WalletScreen` + Modals) — `20_wallet_top`, `20b_wallet_catalog`, `20c_wallet_top_loaded`, `20d_wallet_catalog_loaded`, `21_wallet_rewards`, `22_wallet_history`, `23_wallet_suggest`, `TabTooltip`
- **Purpose:** Balance hero, ₹ exchange value, minimum withdrawal threshold bar, sponsored RewardCard, redeemable catalog, rewards tracking, activity ledger, and reward suggestion box.
- **Initial Blank Paint (`20_wallet_top`):** `>2.0s` solid `#0A0A0A` blank frame above `BottomNavBar` on initial tab tap, identical to `Discover` & `Hot`.
- **Hero & Copy Bugs (`20c_wallet_top_loaded`):**
  - **Double Rupee Pill:** `inrPill` top-right renders `<IndianRupee />` icon PLUS `'₹0.00'` (`[₹] ₹0.00`).
  - **Duplicated RewardCard:** Identical `SPONSORED Watch & Earn 100` card (`RewardCard` using `<Gem>` icons + repeating `100` twice) occupies prime above-the-fold scroll height above `Catalog | Rewards | History | Suggest`, pushing Catalog below ~`60%` viewport height even after `stickyHeaderIndices={[1]}` optimization.
  - **Low-Contrast Progress Bar (`AnimatedProgressBar`):** At `0%`, track (`rgba(255,255,255,0.1)`) is barely distinguishable against `#1E1E1E` threshold card (`20c`).
- **Tab Loading & Skeleton Mismatch (`21_wallet_rewards`):** Switching to `Rewards` renders **4 two-column Catalog card shimmers** even though `Rewards` (`History` & `Suggest` too!) is a single-column list/form layout (`21_wallet_rewards`).
- **TabTooltip (`20b_wallet_catalog`):** Pops 600ms after entry over the half-loaded Wallet shimmer, lacks a caret pointing to the `Wallet` tab, and (`TabTooltip.tsx:21`) on `'hot'` tells users to earn VIB watching Shorts `"by watching sponsored reward videos"` (easy to misread near 0-VIB Shorts).
- **Redemption Confirmation Modal (`WalletScreen.tsx:825-885` — Source-Only / P0 Contrast Bug):**
  - **Severe WCAG Contrast Failure (`WalletScreen.tsx:873`):** `confirmBtn` background is `#FFD700` yellow, yet the text inside explicitly overrides `color: '#fff'` (**`#FFFFFF` on `#FFD700` = `1.41:1` contrast — virtually unreadable!**). When `submitting` is true, `redeemBtnDisabled` switches background to `#333` while `styles.confirmText` sets **`color: '#000'` (`1.68:1` — also unreadable!)**.
  - `closeBtn` renders raw plain text `'×'` instead of Lucide `<X />`, `36×36dp` (`<48dp`), with zero `accessibilityLabel`.
- **`Suggest` Subtab (`23_wallet_suggest`) & `History` (`22_wallet_history`):** On Android, `KeyboardAvoidingView` passes `behavior={undefined}`, relying on OS resize rather than padded clearance above floating `BottomNavBar` while typing into `Suggest`; `History` uses raw `new Date(...).toLocaleString()` formatting; empty states are bare gray sentences (`Coming soon — check back later!`, `You haven't redeemed anything yet.`, `No wallet activity yet.`, `You have not submitted any suggestions yet.`).

---

### 5.6 Secondary, Overlay & Pre-Auth Screens

#### `ProfileScreen` (`05_profile`)
- Uses consistent `theme.ts` tokens (`#0A0A0A`, `#161616`, `#FFD700`).
- **Issues:** Avatar initial `'u'` is lowercase (`user?.name?.[0]` lacks `.toUpperCase()`); `user login` lowercase name displays verbatim; `0 Total Earned` / `0 Earned Today` reads `user?.coins` rather than live `coinBalance` risk; duplicates `Notifications` row already placed in `Home` top bar; `Sign Out` icon/text looks good though `menuRow` lacks explicit `accessibilityLabel` summary.

#### `NotificationsScreen` (`04_notifications`, `04b_notifications_empty`)
- **Issues:** Filter chips (`All`, `Offers`, `Rewards`, `System`) have `paddingVertical: 8` (`~32dp` height < `48dp`), lack `accessibilityRole="tab"`/`selected`; `29/12/2026, 10:16:14 pm` includes seconds via raw `.toLocaleString()`; empty state (`04b_notifications_empty`) displays `"No notifications yet / Offers, rewards, and updates will show up here."` even when `"Offers"` filter is empty while `"All"` contains items! Emoji `😢` inside `"Streak Broken! 😢"` is cute-casual against clean financial UI.

#### `ReferEarnScreen` (`06_refer_earn`, `06b_refer_earn_scroll`)
- **Issues:** Bottom `"Share Now"` primary CTA peeks ~`25%` vertically at the bottom fold on `1080×2408` (`06_refer_earn`); `"How it Works?"` heading uses non-standard title-case question mark on step-by-step instructions; `"Copy"` pill (`~36dp` height) below `48dp`; API shape mismatch risk (`stats` stored raw vs `RewardsScreen` `stats.data`, check line-level alignment — in live capture both showed `0 / 0`); duplicates `Earn -> Referrals`.

#### `HelpSupportScreen` (`07_help_support`, `07b_help_expanded`)
- **Strengths:** Clear, accurate, Play-Store-honest answers explaining exact VIB earning rules (`07b_help_expanded`).
- **Issues:** Fallback `support@example.com` if `EXPO_PUBLIC_SUPPORT_EMAIL` missing; accordion cards omit `accessibilityRole="button"` & `accessibilityState={{ expanded: isOpen }}`; chevron rotates abruptly without layout/spring animation; ~`45%` lower screen empty when collapsed.

#### `SettingsScreen` (`08_settings`)
- **Issues:** **`Haptic Feedback` uses `<BellRing>` notification bell icon** (`08_settings`) instead of `Smartphone` / vibration icon — severe icon-to-meaning mismatch; duplicates `Help & Support` from Profile; `"About App"` shows a transient toast (`showToast`) for app version that auto-dismisses before users can read/copy build numbers; bare red `"Delete Account"` button floats uncontained below cards.

#### `DailyMissionsScreen` (`09_daily_missions`)
- **Issues:** Header says singular **`Daily Mission`** vs Home **`Daily Missions`**; hero box displays `100` bonus, whereas Home `DailyMissionsCard` omits `100` completely (`get bonus <VIB>`); when 0 active missions exist (`09_daily_missions`), disabled button **`Complete all missions to claim`** (`opacity: 0.45` low-contrast dark-gold text on olive card) sits directly above empty void with **zero empty state explanation**!

#### `GamesScreen` (`12c_after_quit`) & `GamePlayerOverlay` (`11_game_check`, `11b_game_playing`, `12_game_pause_menu`)
- **GamesScreen:** Clean `ARCADE / All Games (65) / Lv 1` header; thumbnail artwork from third-party catalog severely inconsistent/broken (`4096 Mania` watermark, blurry solids on `Pinball Precision`, `Picture Puzzle`, `Little Gold Miner`). No search or category filter pills for 65 games.
- **GamePlayerOverlay:** Opening game modal permanently hides Android Status Bar (`edge-to-edge` ignore bug); loader (`11`) uses off-brand `#071A0A` forest-green fill with only `"Loading game"` and `"Cancel"`; gameplay (`11b`) wraps black canvas in tall gray `#1A1A1A` letterbox bands; **Pause Menu (`12_game_pause_menu`) is well-composed** (`PAUSED`, 3 balanced stat tiles, XP progress, yellow `Resume`, dual `Restart`/`Sound on`, `Quit game`), minor polish: `BEST`/`RUNS`/`ARCADE` `11px` uppercase caps and `Quit game` icon slightly loose.

#### Pre-Auth, Flagged & Orphaned Screens *(Source-Code-Only, Except `SplashScreen` partial capture `25_fs13_wallet`)*
- **`SplashScreen` (`25_fs13_wallet`):** Live screenshot caught **`"Eorn Coins / By Watching"`** typo baked inside `assets/images/welcome-hero.webp` alongside clipped right badge `"Get Reward... Exciting Prize..."`! Code imposes hardcoded `2500ms` timer + `FallingEmbers` ignoring `useReducedMotion` + `<StatusBar hidden>`.
- **`WelcomeScreen`:** Reuses `welcome-hero.webp` (`width: '130%'`, same `"Eorn Coins"` typo); both `"Get Started"` and `"Login"` call identical `() => setStep('auth')`; `heroSection` intentionally overflows horizontally (`130%`); uses custom button instead of `AppButton` and raw hex `#0B0D17`, `#A296BA`.
- **`AuthScreen`:** 7 floating animated pills positioned with negative margins (`left: -85`, `right: -85`, `top: -45`) risk edge-clipping on narrow (`<=360dp`) screens; mixes `"Watch & Earn"` with `+500 [VIB]`; embeds `AutoMarquee` fake testimonials; `legalText` (`#716687` on `#000`) measures `~3.86:1` (fails WCAG AA `4.5:1` for `12px` body text!).
- **`InterestsScreen` & `AllSetScreen`:** Both lack `SafeAreaView` / `useSafeAreaInsets` top/bottom padding; `InterestsScreen` is an un-wired UI shell (selections affect nothing downstream); `AllSetScreen` locks `Explore App` (`pointerEvents="none"`, `opacity: 0`) behind `QuestBoxHero` animation callback (`autoPlay=true`).
- **`OTPScreen`, `LeaderboardScreen`, `AchievementScreen`, `MaintenanceScreen`, `NoInternetScreen`:** Missing `SafeAreaInsets` on `OTPScreen` and `StatusScreen` (`MaintenanceScreen` / `NoInternetScreen`); `LeaderboardScreen` / `AchievementScreen` contain hardcoded sample data (`You — 15,230`, `500/500`), singular `"Achievement"` header, and `<48dp` filter chips.

---

## 6. Cross-Screen Consistency Report

| Dimension | Drift Observed Across Screens | Verified Examples |
|---|---|---|
| **Color Tokens** | **403 hardcoded hexes** outside `theme.ts` | Profile/Settings/Help/DailyMissions use `COLORS.bg_primary` (`#0A0A0A`); Discover/Earn/Home use `#111`; Wallet/Games/Shorts use `#0A0A0A`/`#161616`/`#000`; Welcome/Auth use `#0B0D17`; Discover cards use hashed green/purple/maroon; `DailyMissionsCard` uses off-palette `#A78BFA`. |
| **Brand / Reward Icon** | 2 incompatible diamond symbols | Header, `TrendingShortsCatalog`, `DiscoverCard`, `Wallet` balance/threshold, `Earn` badge use polygon **`VIBIcon`**; `RewardCard` (Home & Wallet) uses Lucide outline **`<Gem>`** (rendered 3x on one card!). |
| **CTA Buttons** | `AppButton` bypassed in >10 files | `HelpSupport`, `DailyMissionsScreen`, `Interests`, `AllSet`, `OTP` use `AppButton`; `Welcome`, `Auth`, `Home`, `DiscoverCard`, `DiscoverDetail`, `ShortsFeed`, `WalletScreen`, `RewardsScreen`, `GameGridCard`, `DailyStreakRow` build ad-hoc buttons (`borderRadius` varies `8, 10, 12, 16, 20, 28, 30, 999`). |
| **Typography** | Font family + hierarchy mismatch | `DiscoverCard`/`DiscoverDetail` switch exclusively to `'serif'`; titles jump between `22`, `24`, `26`, `28`, `48px`; sub-12px (`9–11px`) text appears in 11+ components. |
| **Feature Duplication** | 3 duplicated workflows with mismatched UX | (1) `Refer & Earn` (`06`) vs `Earn -> Referrals` (`19`); (2) `Daily Missions` card (`01`) vs modal (`09`) vs `Earn -> Daily` (`18`); (3) `Notifications` bell on Home vs Profile row; (4) `Help & Support` on Profile vs Settings. |
| **Empty States** | `EmptyState.tsx` unused in core tabs | `NotificationsScreen` uses custom bell empty state; `StoreScreen`, `RewardsScreen` Tasks, `WalletScreen` Catalog/Rewards/History/Suggest use bare text; `DailyMissionsScreen` shows **nothing**; `Earn -> Daily` shows leaked internal admin-panel copy. |
| **Loading Shimmers** | Layout mismatches & shape jumps | `ShortsFeedShimmer` draws nonexistent right-rail buttons & caption lines; `WalletScreen` shows 2-column Catalog shimmers on single-column `Rewards`/`History`/`Suggest` tabs; `Earn -> Daily` shows 3 flat slabs instead of `DailyStreakRow` silhouette. |
| **Status Bar & Safe Area** | Edge-to-edge drift | `InterestsScreen`, `AllSetScreen`, `OTPScreen`, `StatusScreen` (`Maintenance`/`NoInternet`) omit `useSafeAreaInsets()`; `GamePlayerOverlay` hides Status Bar globally; `DiscoverDetail` overlaps status bar area. |

---

## 7. Animation Inventory

| Component / Location | Trigger | Animation Type | Duration / Easing | Driver | `useReducedMotion`? | Purpose & Verified Issues |
|---|---|---|---|---|---|---|
| [`SplashScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/SplashScreen.tsx) | Mount | Spring scale + title slide + infinite `pulseAnim` + `FallingEmbers` | `600ms`/`500ms` + `3000ms` loop + `2500ms` min hold | Native | **NO** | Delays entry by `2500ms` floor; infinite rings & embers ignore Reduce Motion |
| [`WelcomeScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/WelcomeScreen.tsx) | Mount | Shift-up spring + 4-line stagger + footer slide + loops | `420ms` stagger `90ms` + `3200–4000ms` loops | Native | **YES** (loops) | Respects Reduce Motion on loops; clean continuity handoff from Splash |
| [`AuthScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/AuthScreen.tsx) | `isImageLoaded` | Hero/title reveal + staggered trust badges + 7 `FloatingChip` loops | `800ms`/`420ms` + `5000ms` float loops | Native | **YES** (loops) | Good cleanup & Reduce Motion guard on chips & glow |
| [`InterestsScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/InterestsScreen.tsx) | Mount / Tap | Staggered card list + `0.97` press scale | `380ms` stagger `70ms` + snappy spring | Native | **Partial** (`QuestBoxHero` **NO**) | `QuestBoxHero` pulse rings ignore Reduce Motion |
| [`AllSetScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/AllSetScreen.tsx) | Chest open | Glow flash + staggered text/CTA reveal | `260ms`/`900ms` + `MOTION.base` | Native | **Partial** (`QuestBoxHero` **NO**) | Hides `Explore App` CTA behind animation completion |
| [`FallingEmbers`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/FallingEmbers.tsx) | Mount | 20 endless drifting particle circles | Continuous random loop | Native | Caller-dependent | Guarded in `Welcome`/`Auth`/`Home`, **unguarded** in `SplashScreen`; particles overlap `"Share Code"` button text on Home (`zIndex: 1`) |
| [`QuestBoxHero`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/QuestBoxHero.tsx) | Mount | Chest spring pop-in + 2 infinite pulse rings | `3500ms` ease loop | Native | **NO** | Runs continuously on Home `DailyMissionsCard` & onboarding even when Reduce Motion is enabled |
| [`DailyMissionsCard`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/DailyMissionsCard.tsx) | Mount | Unused `rippleAnim` loop + `QuestBoxHero` loop | `1500ms` loop | Native | **NO** | `rippleAnim` runs continuously on every mount even though `rippleScale`/`rippleOpacity` aren't rendered in JSX! |
| [`AutoMarquee`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/AutoMarquee.tsx) | `contentWidth` | Dual endless opposite horizontal marquee rows | `contentWidth * 25ms` linear | Native | **NO** | Distracting perpetual peripheral motion on `Home` & `Auth`, ignores Reduce Motion |
| [`RewardCard`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/RewardCard.tsx) | Unclaimed | Endless ring pulse behind Gem + `0.97` Watch press spring | `3200ms` cycle | Native | **NO** | Ignores Reduce Motion |
| [`Shimmer`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/Shimmer.tsx) / `ShortsFeedShimmer` / `ShimmerThumbnail` / `DiscoverCard` | Loading | Infinite gradient sweep or opacity pulse | `1100ms` sweep / `1500–1800ms` pulse | Native | **NO** | All 4 shimmer implementations ignore Reduce Motion |
| [`BottomNavBar`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/BottomNavBar.tsx) | `activeTab` | Notch SVG slide (`spring tension:60, friction:7`) + floating circle `1.3x` pulse | `120ms + 140ms` + spring | Native | **NO** | Clean tactile continuity; ignores Reduce Motion on bounce/pulse |
| [`ShatterWrapper`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/ShatterWrapper.tsx) | `isShattered` | Glass impact flash + up to 54 flying shards + row height collapse | `70 + 90 + 620 + 380ms` | Shards: Native / `heightAnim`: **JS** | Unknown / Partial | `heightAnim` drives layout on JS thread; heavy on low-end GPUs (`54` views) |
| [`DiscoverCard`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverCard.tsx) | Vertical scroll | Scale (`0.9–1.0`), Opacity (`0.4–1.0`), Blur scrim (`0.7–0`) interpolated to `scrollY` | Scroll-driven | Native | N/A (scroll-linked) | Smooth 60fps scroll curve, though `CARD_HEIGHT * 0.67` causes adjacent cards to collide with header & `BottomNavBar` |
| [`DiscoverDetail`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverDetail.tsx) | Open / Close | Slide-up `translateY` (`windowHeight -> 0`) + delayed content fade | `350ms` out-cubic / `300ms` close | Native | **NO** | Ignores Reduce Motion; delayed opacity leaves empty color sheet for first `175ms` |
| [`ShortItem`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortItem.tsx) | Double-tap | Pink `<Heart>` scale (`0.5->1`) + fade out (`700ms`) | `700ms` + `200ms` delay | Native | **NO** | Overlaps center Play button; action has no real effect |
| [`DepthLayer`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/depth.tsx) / `useFloatLoop` | Scroll / Mount | Scroll parallax (`0.1x..1.2x`) + `6–14s` subtle float | `9000–11000ms` sin loop | Native | **YES** | Well-engineered; honors `useReducedMotion` cleanly |
| [`RedemptionSuccessScreen`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/RedemptionSuccessScreen.tsx) | Open | Rotating 12 light rays, coin burst, sparkles, hero float, staggered lines | `40s` rays + springs | Native | **YES** | Exemplary Reduce Motion implementation |

---

## 8. Text and Copy Audit

| # | Existing Text | Screen / Location | What Is Wrong | Recommended Replacement | Reason |
|---|---|---|---|---|---|
| 1 | `Eorn Coins By Watching` *(baked in WebP)* & `Get Reward... Exciting Prize...` | `SplashScreen` (`25_fs13_wallet`) & `WelcomeScreen` (`welcome-hero.webp`) | Spelling error (**`Eorn`** instead of `Earn`), wrong currency visuals (`₹` coins vs VIB), right badge clipped off-screen | Re-export `welcome-hero.webp` with `"Earn VIB Rewards"` or remove baked-in text badges from bitmap artwork and render localized RN text | Baked-in bitmap typos look unprofessional, cannot localize, and fail `font_scale` |
| 2 | `New missions can be activated from the admin panel at any time.` | `RewardsScreen` -> `Daily` (`RewardsScreen.tsx:395`) | Exposes internal operator architecture (**`"from the admin panel"`**) to consumers | `"New missions drop here soon — check back later."` | End users cannot access an admin panel; breaks trust & polish |
| 3 | `Complete all missions to get bonus <VIB>` | `HomeScreen` -> `DailyMissionsCard` (`01_home_top`) | Missing numerical reward amount after `"bonus"`, whereas `DailyMissionsScreen` (`09`) shows `100` | `"Complete all missions for a {bonusCoins} VIB bonus"` (pass `bonusCoins` prop or show `"a bonus"`) | Incomplete sentence reads like missing data / broken template |
| 4 | `Earn 10% of your friends' withdrawals forever!` *(Home)* vs `unlock Tier 2 (15% commission)` *(Earn)* vs `commission on every reward` *(Profile)* | `HomeScreen` (`03c`), `RewardsScreen` (`375`), `ReferEarnScreen` (`06b`) | Three incompatible claims across 3 screens; `ReferEarnScreen` comment explicitly notes Tiers are NOT auto-promoted and commission % is admin-configured | Pull live tier percentage dynamically or unify copy: `"Earn a commission whenever friends redeem rewards."` | Prevents misleading financial promises (`10%` vs `15%`) and Play Store compliance risk |
| 5 | `Watch shorts. Earn <VIB> by watching sponsored reward videos.` *(and VIB badge on Trending Shorts cards)* | `TabTooltip` (`hot` in `TabTooltip.tsx:21`) & `HomeScreen` `TrendingShortsCatalog` (`02_home_mid`) | `TrendingShortsCatalog` stamps VIB diamond badges onto Shorts cards, and tooltip pairs `"Watch shorts"` immediately with `"Earn [VIB]"`, even though `HelpSupportScreen` states Shorts pay `0 VIB` | Remove VIB badges from `TrendingShortsCatalog`; rewrite `hot` tooltip: `"Watch trending Shorts. Rewards come from optional sponsored breaks, not video views."` | Stops implying passive Shorts views earn rewards |
| 6 | `Share Code` *(inside `Invite & Earn` banner)* | `HomeScreen` (`03c_home_bottom`, `HomeScreen.tsx:800`) | Label promises native Share sheet (`Share Code`), but button navigates to `Earn` tab (`Shop`) | Change action to open `Refer & Earn` / native Share sheet, OR relabel `"Invite Friends →"` | Text must match interaction outcome |
| 7 | `Complete all missions to claim` *(above blank area)* | `DailyMissionsScreen` (`09_daily_missions`) | Disabled button shown with zero missions listed below and zero explanation | Hide/replace claim button with `EmptyState` (`"No active missions today — check back tomorrow."`) when `missions.length === 0` | Eliminates dead-end disabled CTA over empty dark space |
| 8 | `Daily Mission` *(vs `Daily Missions`)* & `Achievement` *(vs `Achievements`)* | `DailyMissionsScreen` (`09`), `AchievementScreen` | Singular header disagrees with plural card title & list meaning | `"Daily Missions"` and `"Achievements"` | Terminology consistency |
| 9 | `How it Works?` | `ReferEarnScreen` (`06_refer_earn`) | Non-standard mixed capitalization & trailing `?` on declarative instructions | `"How it works"` | Editorial grammar consistency |
| 10 | `[₹] ₹0.00` | `WalletScreen` (`20c_wallet_top_loaded`) | Redundant currency symbol (`IndianRupee` icon + `₹` string) | Display `₹0.00` cleanly (or badge `"INR"` + `"0.00"`) | Removes visual stutter |
| 11 | `Watch & Earn 100 [Gem]` + `[Gem] 100` | `RewardCard` (`02_home_mid`, `20c_wallet_top_loaded`) | Repeats `100` twice + uses wrong Gem icon instead of `VIBIcon` | `"Watch & Earn"` + single right payout pill `[VIBIcon] 100` | Deduplicates numbers & unifies currency icon |
| 12 | `No notifications yet` *(shown on `Offers` filter)* | `NotificationsScreen` (`04b_notifications_empty`) | Inaccurate when `All` tab actually has 1 notification (`Streak Broken!`) | `"No offer notifications"` (parameterized by active filter) | Accurate contextual feedback |
| 13 | `won a jackpot`, `earned 10000 VIB`, `redeemed a hoodie`, `got instant payout` | `AutoMarquee` on `HomeScreen` (`01_home_top`) & `AuthScreen` | Fabricated activity/payout claims hardcoded in client (`AutoMarquee.tsx:6-18`) | Replace with real anonymized recent events or remove social ticker entirely | Violates product honesty & Play Store deceptive-claims rules |
| 14 | `Эксперты "РГ" оценили риски...` / `Российская газета` / `Latest Science News -- ScienceDaily` | `DiscoverScreen` / `DiscoverCard` (`13b`, `13e`) | Non-English RSS article shown first in English UI; raw `--` delimiter in source label | Filter backend/client RSS feed to match user language (`en`); strip `Latest Science News -- ` prefix | Ensures readable primary feed content |
| 15 | `support@example.com` *(fallback)* | `HelpSupportScreen.tsx:50` | Placeholder domain fallback if `EXPO_PUBLIC_SUPPORT_EMAIL` unset in build | Require real support address or hide `Contact Support` if unconfigured | Avoids dead `mailto:support@example.com` failure |
| 16 | `Popular sugar substitute linked to brain cell damage a...` + `...disrupting blood ve` | `DiscoverCard` (`13e_discover_card3`, `13b_discover_now`) | Body copy cuts off mid-letter without ellipsis on Android Fabric | Fix `'serif'` line measurement / font-family or compute clean `ellipsizeMode="tail"` line limit | Fixes illegible mid-word visual cuts |

---

## 9. Accessibility Report

### A. Verified Live Android Accessibility Tree Findings (`android-phone` MCP)
1. **Unlabelled & Undersized Controls in `DiscoverDetail` (`14` / MCP Tree):**
   - `node_6404ca24` (Close): `bounds 45,65,158,178` -> **`40×40dp`** (`< 48×48dp`), **`text: -`, `desc: -`**.
   - `node_692bcd4f` (Share): `bounds 923,65,1035,178` -> **`40×40dp`** (`< 48×48dp`), **`text: -`, `desc: -`**.
2. **TalkBack Object Replacement Character (`￼`) in `DiscoverCard` (`13b` / MCP `node_42f6a619`):**
   - Rendering `<View>` + `<VIBIcon>` inside `<Text>` produces `desc: "Sponsored, ▶, ￼, Watch Video, Earn 50 , ..."` — TalkBack reads broken inline placeholder symbols. Same pattern recurs inside `ShortsFeed` (`optInText`), `ShortItem` (`Earn {coins} <VIBIcon>`), and `Toast` strings.
3. **Zero Screen-Reader Labels on `Hot` (`ShortItem` — `15b` / MCP `node_c9d06135`):**
   - Interactive gesture zone (`0,308,1080,1642`) exposes `text: -`, `desc: -`, no `accessibilityRole="button"`, and no `accessibilityHint` (`"Double tap to like, single tap to pause"`).
4. **Missing Tab Semantics Across All Navigation Bars (`BottomNavBar`, `Earn`, `Wallet`, `Notifications`):**
   - `android_get_screen_state` confirmed `BottomNavBar` tabs (`node_54ee9549`, etc.) and `Earn` tabs (`node_962fde61`, etc.) expose plain `ViewGroup` clickables without `accessibilityRole="tab"` or `accessibilityState={{ selected }}` — TalkBack users cannot tell which tab is active.
   - Entire `src/` has only **62** accessibility prop occurrences (`accessibilityLabel` / `accessibilityRole`), almost exclusively inside newer UI components while core `Discover`, `Shorts`, `Wallet`, `Rewards` tabs largely omit them.

### B. Color Contrast Audit
| Screen / Element | Foreground / Background | Contrast Ratio (WCAG) | Severity |
|---|---|---:|---|
| **`WalletScreen` Confirm Redemption (`873`)** | `#FFFFFF` (`#fff`) text on `#FFD700` button | **`1.41 : 1`** (Fail — unreadable!) | **P0 Blocking** |
| **`WalletScreen` Submitting State (`872`+`1010`)** | `#000000` (`confirmText`) on `#333333` (`redeemBtnDisabled`) | **`1.68 : 1`** (Fail — unreadable!) | **P0 Blocking** |
| **`DailyMissionsScreen` Disabled CTA (`09`)** | Muted `#111` at `0.45` card opacity (`rgba(...)` on `#FFD700`) | Low visual contrast on muted olive gold | **P2** |
| **`AuthScreen` Legal Footer (`AuthScreen.tsx:474`)** | `#716687` (`12px`) on `#000000` | **`3.86 : 1`** (Fails WCAG AA `4.5:1` for small text) | **P2** |
| **`DiscoverCard` Ad Play Circle (`13c`)** | Black `▶` (`#000`) on translucent gold over dark purple | Visually murky dark-on-midtone | **P2** |
| **`HomeScreen` / `RewardCard` Muted `white_30` Labels** | `rgba(255,255,255,0.30)` (~`#4D4D4D` on `#161616`) | **`~2.2 : 1`** on timestamps & `Skip` text | **P2** |

### C. Touch Target Audit (`48×48dp` Android Minimum = `~135×135px` at `density 450`)
| Location | Measured / Coded Size | Meets `48×48dp`? |
|---|---|:---:|
| `HomeScreen` `Shortcuts` (`Shorts \| News \| Tasks`) | `iconGlowBoxSmall` `24dp` height (`0` padding on `quickActionCard`) | **NO** |
| `NotificationsScreen` filter chips (`All`/`Offers`/`Rewards`/`System`) | `paddingVertical: 8` -> `~32dp` height | **NO** |
| `RewardsScreen` subtabs (`Shop`/`Tasks`/`Daily`/`Referrals`) | Live MCP: `35–42dp` wide × `31.6dp` tall | **NO** |
| `DiscoverDetail` `X` & `Share` circular buttons | Live MCP: `113×113px` (`40×40dp`) | **NO** |
| `DiscoverDetail` source pill | Live MCP: `85px` tall (`~30dp`) | **NO** |
| `ReferEarnScreen` `Copy` button | `paddingVertical: 8` -> `~36dp` height | **NO** |
| `WalletScreen` modal `closeBtn` (`×`) | Coded: `36×36dp` | **NO** |
| `InterestsScreen` checkbox rows / `BottomNavBar` tabs | Coded/MCP: `~58dp` tall / `72×72dp` | **YES** |

### D. System Font Scaling (`font_scale = 1.3`) & Reduce Motion Audit
- **Font Scaling (`1.3×` tested live — `25`, `27`):**
  1. Toggling system `font_scale` forces `MainActivity` recreation/re-hydration (`25_fs13_wallet` captured `SplashScreen` relaunch).
  2. In `27_fs13_home`, `DailyMissionsCard` subtitle (`"Complete all missions to get bonus "`) wraps tightly and pushes `<VIBIcon>` right up against `QuestBoxHero`'s outer ring.
  3. **Code risk at `1.3×+`:** Zero components use `maxFontSizeMultiplier` safely, while fixed-height controls (`WelcomeScreen` `button: height 56`, `DiscoverCard` `content: height 40%` fixed, `DailyMissionsCard` `20`, `Notifications` filter bar, `AmountChip`) will clip or crowd labels at `1.5×–2.0×`. Conversely, `GamePlayerOverlay` WebView locks `textZoom={100}`.
- **Reduce Motion Audit:** Only `WelcomeScreen`, `AuthScreen`, `HomeScreen` (`FallingEmbers` & `headerGlow`), `DepthLayer`/`useFloatLoop`, `RedemptionSuccessScreen`, and `FadeInItem` check `useReducedMotion()`. **Ignored in 10+ active places:** `SplashScreen`, `QuestBoxHero`, `DailyMissionsCard` (`rippleAnim`), `RewardCard` (`pulseAnim`), `AutoMarquee`, `Shimmer` (all skeletons), `BottomNavBar`, `CoinRain`, `GiftBoxBurst`, `DiscoverCard` shimmer, `DiscoverDetail`, and `ShortItem` (`likeScale`/`ShimmerThumbnail`).

---

## 10. Responsiveness Report

- **Device Profile Tested:** `SM-A135F` (`1080×2408` px, aspect `20.06:9`, forced density `450` -> `384 × 856 dp`, Android 14).
- **Screen Dimensions & Safe-Area Issues:**
  1. **System Status Bar Leak (`MainActivity` edge-to-edge):** After entering and quitting `GamePlayerOverlay`, `StatusBarModule` ignores subsequent `StatusBar` visibility restoration (`StatusBarModule: Ignored status bar change, current activity is edge-to-edge`), leaving clock/battery permanently absent across `Games`, `Discover`, `Hot`, `Earn`, and `Wallet` until activity restart (`12c`–`23`).
  2. **Tall Aspect (`20:9`) Issues:**
     - `ShortItem` uses `width: calc(100vh * 9 / 16)` centered inside `100vw`, horizontally cropping `~10%` of the video frame and jamming YouTube's `Shorts` logo and `⋮`/`Share` buttons directly against the rounded `24px` corners (`15d`).
     - `GamePlayerOverlay` (`11b_game_playing`) draws ~`380px` solid gray letterbox bands above and below HTML5 canvas games on tall screens.
     - `DiscoverCard` (`windowHeight * 0.67`) allows the incoming card below to slide right behind the `BottomNavBar` pill (`13b`, `13c`, `13e`).
  3. **Compact Width (`<=360dp`) Risks (Source-Verified):**
     - `AuthScreen` floating chips use extreme negative offsets (`left: -85`, `right: -85`, `top: -45`), risking off-screen text clipping on narrow displays (`<=360dp`).
     - `WelcomeScreen` uses `width: '130%'` on `heroSection` (`welcome-hero.webp`), already clipping `"Get Reward..."` badge on `384dp` (`25_fs13_wallet`)!
     - `RewardsScreen` horizontal tab bar (`marginRight: 24` between `Shop`, `Tasks`, `Daily`, `Referrals`) has zero `ScrollView` wrapper — if font scale increases or localization lengthens strings, `Referrals` can wrap/clip off-screen.
  4. **Tablet & Orientation (`>600dp` / Landscape):**
     - `MainActivity` locks `screenOrientation="portrait"` (`app.json`: `PORTRAIT_UP`) — landscape users and foldables/tablets cannot rotate core app screens (only `GamePlayerOverlay` rotates landscape for landscape games).
     - `BottomNavBar` clamps width at `Math.min(width - 24, 400)` cleanly, preventing ugly ultra-wide pill stretching on tablets, though Android large-screen guidelines prefer a `NavigationRail` on `>=600dp` (`adapt.native.md`).
  5. **Safe Area Omissions:** `InterestsScreen`, `OTPScreen`, `AllSetScreen`, and `StatusScreen` (`MaintenanceScreen` / `NoInternetScreen`) never apply `useSafeAreaInsets()`, placing content against top/bottom cutouts or gesture bars on edge-to-edge devices.
  6. **Keyboard Avoidance (`WalletScreen`):** Android `KeyboardAvoidingView` on `WalletScreen` main container sets `behavior={undefined}` (`Suggest` input), whereas the Redemption `<Modal>` correctly sets `behavior="padding"`.

---

## 11. Prioritized Issue Backlog

| ID | Priority | Screen | Exact Location | Evidence | User Impact | Recommended Solution | Impeccable Command | Effort |
|---|---|---|---|---|---|---|---|---|
| **A-001** | **P0** | **Wallet** (Redemption Modal) | [`WalletScreen.tsx#L870-L875`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/WalletScreen.tsx#L870-L875), [`#L1069-L1072`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/WalletScreen.tsx#L1069-L1072) | Verified `#fff` text on `#FFD700` button (`1.41:1`), and `#000` on `#333` when submitting (`1.68:1`) | Confirm payout CTA is nearly illegible in both idle & loading states | Use `#111111` dark label + dark `VIBIcon` on `#FFD700`, and light text on disabled `#333` (or reuse `AppButton`) | `/impeccable colorize` `/impeccable audit` | **Small** |
| **A-002** | **P0** | **Hot (`ShortsFeed` / `ShortItem`)** | [`ShortItem.tsx#L25-L30`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortItem.tsx#L25-L30), [`#L525-L545`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortItem.tsx#L525-L545) | Live swipe `540,1700 -> 540,350` trapped by bottom 22% YouTube WebView (`15e` -> `15f` stuck on same video, triggered YT `"Waiting for next action"`) | Natural one-handed thumb scrolling in bottom third fails to advance to next Short | Capture vertical pan gestures across full player (`PanResponder` / RNGH `GestureDetector` allowing vertical flings while passing taps cleanly to YT bar) | `/impeccable polish` `/impeccable operate` | **Medium** |
| **A-003** | **P0** | **Discover** (`DiscoverCard` Sponsored Ad) | [`DiscoverCard.tsx#L129-L149`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverCard.tsx#L129-L149) | Live `13c` shows headline `13px` smaller than `14px` subtitle; MCP `node_42f6a619` reads `￼` to TalkBack | Inverted visual hierarchy + broken screen-reader output on core monetization card | Replace `<View>`-inside-`<Text>` with flex row wrapping clean `<Text>` (`24px`) + `VIBIcon` + proper `accessibilityLabel` | `/impeccable typeset` `/impeccable audit` | **Small** |
| **A-004** | **P1** | **Discover & Wallet** (Initial Mount) | [`App.tsx#L638-L645`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/App.tsx#L638-L645), `DiscoverScreen`, `WalletScreen` | `13_discover_entry` (`47K`) & `20_wallet_top` (`46K`) stayed 100% blank (`#111`/`#0A0A0A`) for `>2.0s` | Perceived app hang / dead tap when switching bottom tabs first time | Render synchronous shell header + skeleton synchronously on frame 1; defer heavy effect / ad preload past interaction frame | `/impeccable polish` | **Medium** |
| **A-005** | **P1** | **Games -> Global Status Bar** | [`GamePlayerOverlay.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/GamePlayerOverlay.tsx), [`App.tsx#L636`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/App.tsx#L636), logcat | Clock/battery status bar vanished across `Games`, `Discover`, `Hot`, `Earn`, `Wallet` (`12c`–`23`) until `MainActivity` restarted (`27`) | Users lose system clock/battery/signal visibility for entire session after playing any game | Re-apply native `StatusBar` / WindowInsets controller visibility cleanly on modal close on Android API 34+ edge-to-edge | `/impeccable adapt` | **Small** |
| **A-006** | **P1** | **Splash & Welcome** | `assets/images/welcome-hero.webp` (`25_fs13_wallet`) | Live capture caught **`"Eorn Coins By Watching"`** typo & clipped `"Get Reward..."` badge baked inside hero artwork | Embarrassing first-impression spelling defect visible to every new user | Regenerate hero WebP without baked text (or fix typo `"Earn"` & compose RN labels cleanly) | `/impeccable polish` | **Small** |
| **A-007** | **P1** | **Earn -> Daily** | [`RewardsScreen.tsx#L395`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/RewardsScreen.tsx#L395) | Code prints `"New missions can be activated from the admin panel at any time."` | Leaks internal admin-panel concept directly to users | Replace with user-facing copy `"New missions drop here soon — check back later."` | `/impeccable clarify` | **Small** |
| **A-008** | **P1** | **Discover** (`DiscoverScreen` & `DiscoverCard`) | [`DiscoverScreen.tsx#L477-L530`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverScreen.tsx#L477-L530), [`DiscoverCard.tsx#L32`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverCard.tsx#L32), `#L297-L320` | Empty `filterSection` leaves `160dp` top gap; `serif` clips line 2–3 mid-word with no ellipsis (`13b`, `13e`); Russian article #1; previous card guillotined under `"Discover"`, next card bleeds behind `BottomNavBar` | Broken readability, jarring layout clipping, wrong locale content | Collapse empty `filterSection`; fix `DiscoverCard` font to sans-serif + proper `ellipsizeMode`; add top header scrim; constrain card height or FlatList bottom/top padding; filter RSS feeds by user language | `/impeccable layout` `/impeccable typeset` | **Medium** |
| **A-009** | **P1** | **Hot (`ShortsFeed` / `ShortItem`)** | [`ShortsFeed.tsx#L28-L69`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortsFeed.tsx#L28-L69), [`ShortItem.tsx#L100-L120`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortItem.tsx#L100-L120), `#L283-L300` | Skeleton (`15`) draws deleted right-rail & captions; blurry `mqdefault.jpg` shows `Play` circle while buffering (`15b`, `15c`); `9:16` crop clips YT logo/⋮/Share (`15d`); sharp bottom flat edge; `gestureZone` lacks TalkBack labels | False UI expectations, tap-sync confusion during buffer, truncated YT icons, inaccessible controls | Align skeleton with real layout; swap buffering `Play` circle for subtle spinner; fit `playerWidth` safely or adjust radius clearance; round bottom or full-bleed cleanly; add TalkBack semantics | `/impeccable polish` `/impeccable audit` | **Medium** |
| **A-010** | **P1** | **Home** (`TrendingShortsCatalog` + `Invite & Earn`) | [`HomeScreen.tsx#L796-L805`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/HomeScreen.tsx#L796-L805), [`TrendingShortsCatalog.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/TrendingShortsCatalog.tsx) | Live `02_home_mid` shows VIB chip on 0-VIB Shorts; `03c` shows `"Share Code"` navigating to `Earn` & `"10%"` contradicting `Earn` `"15%"`; `FallingEmbers` draws over CTA | Trust-eroding broken promises & misrouted referral CTA | Remove VIB badge from Home Shorts cards; wire `"Share Code"` to share sheet or `Refer & Earn`; align referral copy dynamically; place embers behind UI layers (`zIndex: 0`) | `/impeccable clarify` `/impeccable audit` | **Small** |
| **A-011** | **P1** | **DiscoverDetail** | [`DiscoverDetail.tsx#L120-L147`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/discover/DiscoverDetail.tsx#L120-L147), MCP Tree | `40×40dp` `X`/`Share` buttons have zero TalkBack labels (`node_6404ca24`, `node_692bcd4f`); scrolled title collides behind sticky bar (`14b`) | Screen-reader dead ends & illegible text under header controls when scrolling | Increase button touch target to `48×48dp` + `accessibilityLabel`; give scrolled header opaque/blurred backing once scrolled past hero image | `/impeccable audit` `/impeccable layout` | **Small** |
| **A-012** | **P1** | **Cross-Screen Touch Targets & Nav A11y** | [`BottomNavBar.tsx#L194`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/BottomNavBar.tsx#L194), `HomeScreen`, `NotificationsScreen`, `RewardsScreen`, `ReferEarnScreen` | Sub-48dp targets (`24dp`–`42dp`) verified in code + MCP; zero `accessibilityRole="tab"`/`selected` on BottomNav, Earn, Wallet, Notifications | Hard-to-tap pills & invisible active state for TalkBack users | Add `minHeight: 48` / `hitSlop` across pills/tabs/buttons + full `accessibilityRole="tab"` & `accessibilityState={{ selected }}` | `/impeccable audit` `/impeccable adapt` | **Medium** |
| **A-013** | **P1** | **Reduce Motion Compliance** | `SplashScreen`, `QuestBoxHero`, `DailyMissionsCard`, `RewardCard`, `AutoMarquee`, `Shimmer`, `BottomNavBar`, `ShortItem`, `DiscoverDetail` | `10+` animations run endless or heavy motion while ignoring `useReducedMotion()` | Battery drain & vestibular discomfort for Reduce Motion users | Gate all `Animated.loop` and slide transitions on `useReducedMotion()` | `/impeccable animate` | **Medium** |
| **A-014** | **P2** | **Home, Auth, Wallet, Earn** (Tokens & Icons) | 403 hardcoded hexes + [`RewardCard.tsx#L59`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/RewardCard.tsx#L59) | `403` uncataloged hexes (`#111`, `#1A1A2E`, `#A78BFA`); `RewardCard` uses Lucide `<Gem>` instead of `VIBIcon` and prints `100` twice | Product feels visually fragmented across screens | Consolidate all colors onto `theme.ts` tokens; replace `<Gem>` in `RewardCard` with `VIBIcon`; remove duplicate `"100"` | `/impeccable colorize` | **Large** |
| **A-015** | **P2** | **Home & Daily Missions Consistency** | [`DailyMissionsCard.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/DailyMissionsCard.tsx), [`DailyMissionsScreen.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/DailyMissionsScreen.tsx) | `01_home_top` omits bonus (`100`) & uses lavender `#A78BFA`; `09_daily_missions` title is singular (`Daily Mission`) with disabled CTA over blank void | Confusing incomplete sentence & mismatched empty state | Synchronize plural title, pass `bonusCoins` to Home card, and replace disabled CTA with `EmptyState` when missions are empty | `/impeccable polish` `/impeccable clarify` | **Small** |
| **A-016** | **P2** | **Settings** | [`SettingsScreen.tsx#L120`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/SettingsScreen.tsx#L120), `#L107` | `Haptic Feedback` shows Notification Bell (`<BellRing>`); `About App` displays version in disappearing toast | Confusing icon semantics & unreadable fleeting version info | Replace `<BellRing>` with `<Vibrate>` / `<Smartphone>`; display static version footer text under settings card | `/impeccable polish` | **Small** |
| **A-017** | **P2** | **Wallet** (Hero & Shimmer) | [`WalletScreen.tsx#L636-L700`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/WalletScreen.tsx#L636-L700), [`#L679-L690`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/WalletScreen.tsx#L679-L690) | `[₹] ₹0.00` double rupee symbol (`20c`); 2-col Catalog shimmers displayed while loading `Rewards`/`History`/`Suggest` (`21`) | Redundant currency badge & jarring skeleton flash | Drop leading `<IndianRupee>` or `'₹'`; match loading skeletons to active subtab layout | `/impeccable polish` | **Small** |
| **A-018** | **P2** | **Earn (`Shop` & `Referrals`)** | [`StoreScreen.tsx#L140`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/affiliate/StoreScreen.tsx#L140), [`RewardsScreen.tsx#L350-L380`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/screens/RewardsScreen.tsx#L350-L380) | `Shop` shows search box over empty catalog (`16`); `Referrals` repeats `VIBIcon` twice (`19`) and diverges completely from `ReferEarnScreen` (`06`) | Unnecessary UI & confusing duplicate referral UX | Hide search bar when `products.length === 0` (when `!isSearching`); unify Referral view or route directly to shared `ReferEarn` component | `/impeccable polish` `/impeccable layout` | **Medium** |
| **A-019** | **P2** | **Home & Games** (Media & Marquee) | [`AutoMarquee.tsx`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/ui/AutoMarquee.tsx), `Home` / `GamesScreen` (`03`, `03c`, `12c`) | `AutoMarquee` displays simulated jackpots; game tiles show `"NBDP please visit www"` watermarks & green/purple blurs; Home adds redundant `120px` bottom `<View>` | Perceived low-quality/spammy marketplace feel & excessive empty scroll footer | Remove simulated claims from `AutoMarquee`; replace broken GameMonetize thumbnails; remove extra `<View style={{height:120}}>` when `getTabBarClearance` is already set | `/impeccable polish` | **Medium** |
| **A-020** | **P2** | **Hot (`ShortItem` & `ShortsFeed`)** | [`ShortItem.tsx#L418-L435`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortItem.tsx#L418-L435), [`ShortsFeed.tsx#L669-L790`](file:///home/unknown/Desktop/mobile_X/modified2/reel-flow/src/components/shorts/ShortsFeed.tsx#L669-L790) | Double-tap heart burst overlaps Play icon and saves nothing; interstitial intro sets `scrollEnabled={false}` blocking user swipe for 5s | Phantom interaction + forced scroll lock feels trapping | Either remove fleeting non-persisted `doLike` or persist likes; keep `scrollEnabled={true}` on intro card so swipe-away acts naturally as Skip | `/impeccable animate` `/impeccable operate` | **Medium** |
| **A-021** | **P2** | **Auth, DiscoverDetail, Notifications, SafeArea** | `AuthScreen.tsx`, `DiscoverCard.tsx`, `NotificationsScreen.tsx`, `InterestsScreen`/`AllSetScreen`/`OTPScreen`/`StatusScreen` | `Auth` legal text `#716687` (`3.86:1`) & `-85` floating chips; `DiscoverCard` footer unvalidated `openURL`; `Notifications` raw `.toLocaleString()` & generic empty text; 4 screens miss `SafeAreaInsets`; `app.json` has `userInterfaceStyle: "light"` | Contrast failures, narrow-device clipping, scheme mismatch, gesture-bar overlap | Dark-safe text contrast (`#A89DBB+`), responsive chip positioning, share `isSafeHttpUrl` helper, `useSafeAreaInsets` on all full-screen views, set `userInterfaceStyle: "dark"` in `app.json` | `/impeccable adapt` `/impeccable harden` | **Medium** |
| **A-022** | **P3** | **Profile, Refer & Earn, TabTooltip, Dead Code** | `ProfileScreen.tsx`, `ReferEarnScreen.tsx`, `TabTooltip.tsx`, `Leaderboard`/`Achievement`/`OTP` | Lowercase `'u'` avatar initial (`05`); `"Share Now"` CTA peeks awkwardly at bottom (`06`); `"How it Works?"` casing; `DiscoverDetail` fake red/blue source circles (`14b`); dead `rippleAnim` in `DailyMissionsCard` & unused styles in `ShortItem` | Minor rough edges & maintenance bloat | `.toUpperCase()` avatar initial, add caret on `TabTooltip`, clean copy/styles, audit/remove unused `rippleAnim` & dead `rightRail` styles, decide fate of unwired shells | `/impeccable polish` `/impeccable typeset` | **Small** |

---

## 12. Final Recommendations

### 1. Critical Fixes (Do First)
- Fix **`WalletScreen` Confirm Redemption button contrast** (`#fff` on `#FFD700` and `#000` on `#333`).
- Fix **`ShortItem` lower-third swipe pass-through** in `Hot` so vertical flings work reliably from the natural bottom thumb zone (`15e`→`15f`).
- Fix **`DiscoverCard` Sponsored Ad** `<View>`-inside-`<Text>` layout bug shrinking the card headline to `13px` and breaking TalkBack (`￼`).
- Restore **Android Status Bar visibility** cleanly when exiting `GamePlayerOverlay`.

### 2. High-Impact Improvements
- Re-export `welcome-hero.webp` without the **`"Eorn Coins By Watching"`** typo.
- Remove internal **`"from the admin panel"`** copy in `RewardsScreen` Daily empty state.
- Eliminate the **`>2.0s` blank frame** when switching into `Discover` or `Wallet` for the first time.
- Align `ShortsFeedShimmer` with actual `ShortItem` layout, replace buffering `Play` circle with a clean loading indicator, stop locking `FlatList` scroll during interstitial countdowns, and prevent horizontal edge cropping of YouTube controls.
- Fix `Discover` top empty-filter dead space, `'serif'` text clipping / missing ellipsis (`13b`, `13e`), header guillotine cut (`13e`), `BottomNavBar` background card overlap, `DiscoverDetail` scroll-under-header collision (`14b`), and English locale filtering.

### 3. Consistency Improvements
- Merge or align **`Refer & Earn`** (`06`) and **`Earn -> Referrals`** (`19`), and reconcile all conflicting referral commission copy (`10%` vs `15%` vs dynamic).
- Remove **`VIB` badges from 0-VIB Home Trending Shorts cards**, fix `"Share Code"` routing (`03c`), and remove fabricated claims in `AutoMarquee`.
- Standardize `EmptyState` across `StoreScreen`, `RewardsScreen`, `WalletScreen`, and `DailyMissionsScreen`.
- Replace `<Gem>` inside `RewardCard` with `VIBIcon`, remove duplicate `100` payout label & `[₹] ₹0.00` double rupee sign, and fix Settings `Haptic Feedback` bell icon.

### 4. Visual Polish & Accessibility Hardening
- Enforce `48×48dp` touch targets across `Home` shortcuts, `Notifications` filter pills, `Earn` subtabs, `Refer & Earn` Copy button, `DiscoverDetail` `X`/`Share` buttons, and `Wallet` modal close button.
- Add complete `accessibilityRole` (`tab` / `button` / `header`), `accessibilityState`, and `accessibilityLabel` semantics across `BottomNavBar`, `ShortItem`, `DiscoverDetail`, `Wallet`, and `Rewards`.
- Propagate `useReducedMotion()` to `SplashScreen`, `QuestBoxHero`, `RewardCard`, `AutoMarquee`, `Shimmer`, `BottomNavBar`, `DiscoverCard`, and `ShortItem`.
- Replace broken third-party game thumbnails (`4096 Mania` watermark, blurry solids) and uppercase `Profile` avatar initials.

### 5. Long-Term Design System Improvements
- Eliminate the **403 hardcoded hexes** by enforcing `COLORS`, `TYPOGRAPHY`, `SPACING`, and `RADIUS` from `theme.ts` (including adding missing muted pill/card border variants cleanly instead of ad-hoc hexes).
- Adopt `AppButton` everywhere instead of custom `<TouchableOpacity>` buttons across `Home`, `Wallet`, `Discover`, `Shorts`, and `Onboarding`.
- Set `"userInterfaceStyle": "dark"` in `app.json` and support adaptive widths / `NavigationRail` if expanding to tablets/foldables.
- Remove unwired dead shells (`OTPScreen`, or wire & feature-complete `LeaderboardScreen`/`AchievementScreen`) and clean unused code (`ShortItem` `rightRail` styles, `DailyMissionsCard` `rippleAnim`).

---

## 13. Inspection Limitations

1. **Signed-In Session Preservation (Pre-Auth Screens Source-Only):** `WelcomeScreen`, `AuthScreen`, `InterestsScreen`, and `AllSetScreen` were **not** visually rendered via sign-out because doing so would disturb the user's active Google session. `SplashScreen` was observed once live (`25_fs13_wallet`) when Android `font_scale` modification triggered `MainActivity` re-creation.
2. **Orphaned / Condition-Gated Screens (Source-Only):**
   - `OTPScreen`: Built UI shell not wired into `OnboardingFlow.tsx`.
   - `LeaderboardScreen` & `AchievementScreen`: Disabled by default feature flags (`leaderboard_enabled: false`, `achievements_enabled: false`) with zero direct non-flag entry points.
   - `MaintenanceScreen` & `NoInternetScreen`: Require server maintenance mode or offline network fault to trigger.
3. **Zero-Balance / Empty Local Seed Limitations:**
   - The active test account (`0 VIB`) and local backend seed returned **0 affiliate products**, **0 offerwall tasks**, **0 daily missions**, **0 catalog redemption items**, and `wallUrl = null`. Consequently, **`WalletScreen` Redemption Confirmation Modal** (verified P0 white-on-yellow contrast bug from code), **`RedemptionSuccessScreen`**, **`OfferwallWebViewOverlay`**, **populated `StoreScreen` / `ProductCard`**, and **active mission progress cards** were audited by source code rather than rendered pixels, and we avoided performing destructive writes (Sign Out confirm, Delete Account, real withdrawals, fake suggestion posts).
4. **Device & Hardware Constraints:**
   - Inspected on a single physical Android device (`SM-A135F`, `1080×2408`, density `450`). Tablet (`>=600dp`), compact (`<=360dp`), landscape-locked hardware, and iOS builds (no `ios/` project exists in repository) were not tested on separate hardware.
   - Device-wide Samsung Eye Comfort Shield (`blue_light_filter=1`) added an amber color shift to raw framebuffer captures; exact hex claims were cross-verified directly against `theme.ts` and component source files rather than eyeballed from filtered PNG pixels.
   - The Expo Dev Client floating pill (`Refresh` / `Open Dev Menu`) appears at bottom-right in debug screenshots solely because the audited build is a debug APK; it is explicitly excluded from product defects.
