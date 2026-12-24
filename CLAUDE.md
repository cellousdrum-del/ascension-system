# Ascension System

A gamified workout/habit tracker inspired by *Solo Leveling*: you are a "Hunter", every workout is a "Gate", and XP, levels, ranks (E → S), stats and streaks reward showing up every day. It is an installable PWA backed by Firebase (Auth + Firestore + Hosting). Live at https://solo-leveling-fdd0f.web.app. It was built for one person and a handful of friends and family, so it favours simplicity and the free tier over scale.

If you are here to build a **new, separate app** from this one, read "Building your own app from this" at the bottom first.

## Contents

1. Files
2. Architecture
3. Game systems
4. Rules to keep in mind when editing
5. Checking and deploying changes
6. Admin-only flags
7. Building your own app from this

## 1. Files

| File | What it is |
|---|---|
| `index.html` | **The entire app**: HTML, CSS and JS in one file (~7,000 lines). No build step, no framework, no npm. |
| `firestore.rules` | Firestore security rules (a copy of what is deployed). |
| `firebase.json`, `.firebaserc` | Firebase Hosting config and project id. `index.html` is served with `Cache-Control: no-cache` (without it, users see a stale app for about an hour after each deploy). |
| `sw.js`, `manifest.json`, `icon-*.png`, `apple-touch-icon.png` | PWA: network-first service worker (5 s timeout, only good responses are cached) with an offline fallback and a cached Firebase SDK, plus the install manifest and icons. |
| `.github/workflows/` | Deploys to Firebase Hosting (needs a `FIREBASE_SERVICE_ACCOUNT` secret) and to GitHub Pages (app files only) on every push to `main`. |
| `backups/` | Dated full copies of `index.html` taken before each change. History only; not deployed. |

## 2. Architecture

`index.html` has two scripts.

1. **A module script** imports the Firebase SDK from the gstatic CDN, initializes Auth and Firestore, and exposes everything on `window.fb`. Firestore uses `persistentLocalCache` with a multi-tab manager, so the app works offline and syncs later.
2. **A classic script** holds all app logic, written as plain global functions and constants.

Core flow:

- **State.** One global object `S` holds everything for the logged-in user: xp, stats, streak, today's checkmarks, history, routines and so on.
- **Storage.** `S` is stored as one Firestore doc, `users/{uid}`. `save()` debounces `pushCloud()`, which writes the whole of `S` through `flushCloud()` (see "Sync between devices"). No other per-user storage exists.
- **Login.** `onAuthReady(user)` loads that doc into `S`. `S === null` means the user hasn't done onboarding yet, so `renderOnboarding()` / `startGame()` builds the first `S`. Accounts created after `EMAIL_VERIFICATION_CUTOFF_MS` must verify their email first, unless the doc has `emailGateExempt: true`.
- **Rendering.** `render()` rebuilds `app.innerHTML` from `S` in one big template literal, switched by `currentTab` (`home`, `progress`, `routine`, `social`, `avatar`, `account`). Every user action follows the same pattern: mutate `S` → `save()` → `render()`. Escape any user text with `esc()`.
- **Migrations.** The top of `render()` fills defaults for fields added later (`if(S.x===undefined) S.x = ...`). New fields need a default there, in `startGame()`'s initial object and, if per-day, in the day-rollover reset.
- **Day rollover.** It also lives in `render()`: `if(S.day !== today())`. It judges whether yesterday was "active", advances the rotation, applies streak breaks and penalties, and resets the per-day fields.

UI helpers (design pass 2026-11-19):

- **Toast.** `toast(title, body, {label, fn})` takes an optional action button (used for Undo). Its duration grows with the text length, a tap closes it, and it is an `aria-live` region. `hideToast()` closes it.
- **Undo on reset.** Tapping a finished exercise (Gate or Grip Gate) cycles it back to 0, as before, but now shows a toast with Undo. Undo only applies if the day, the Gate and the exercise name are still the same.
- **Keyboard.** `markClickables()` (run by a `MutationObserver` after every render) gives every `div`/`li` with an `onclick` `tabindex="0"` and `role="button"`, and a document-level keydown handler fires them on Enter or Space. New clickable rows need nothing extra. Tabs are real `<button>`s with `aria-current`.
- **Comfort.** `haptic(ms)` vibrates briefly on set ticks (Android only). `switchTab()` scrolls to the top when the tab changes (not during the tutorial). Enter logs the weight and submits onboarding. Onboarding no longer pre-fills "Txetxe" and 75/82 kg; it starts with the username and empty weights.
- **Tokens.** `--dim` (#6b7a96) replaced the old near-invisible #3a4964/#4a5b76 greys, `--focus` drives the `:focus-visible` ring. Exercise rows show the set count over the target text, never wrapped.

Collections: `users` (publicly readable, which powers the leaderboard and friend lookup), `messages` (global chat), `dmMessages`, `friendRequests`, and `contactEmails` (real emails, admin-only, kept out of the public `users` doc).

## 3. Game systems

### Levels and ranks
- `levelFromXp()` turns XP into a level, with `xpNeeded(lvl) = 180 + (lvl-1)*15`, up to a maximum of 100.
- `RANKS` maps level to rank: E <15, D <30, C <50, B <70, A <90, S ≥90.
- The rank drives colors (`RANK_COLORS` / `RANK_RGB`, `.rank-x` CSS classes) and the content tier, via `gateTierIndex(level)`.

### Gates (the workout)
- The day comes from `CYCLE = push,pull,legs,push,pull,legs,rest` and `S.cycleIndex`. The owner account (`S.absDay`, set once by a migration) uses `CYCLE_ABS` through `activeCycle()`: push,pull,legs,push,pull,legs,**abs**,rest (8 days). `abs` is a home floor gate (`GATES.abs`, 5 exercises per rank: crunch/leg-raise, obliques, side planks, hollow, L-sit ladder). Always use `activeCycle()`, never `CYCLE` directly, except in `legacyScheduleFor`.
- Each gate in `GATES` has six `tiers`, one per rank, each a list of exercises `{n: name, t: '4x8-12', d: description}`. The leading `Nx` is the number of sets you check off.
- Balance pass (2026-12-19): every Push and Pull tier ends with a core/oblique exercise, every Legs tier with a Nordic hamstring curl, dumbbell Pull also has a pullover, Wanderer Legs A/S keeps a hip hinge, and calisthenics Pull A/S keeps a row and chin-ups. Keep weekly sets per muscle roughly in the 10-20 range and append new exercises at the end of a tier (checkmarks are index-based).
- Variants: `dumbbellTiers` (the "Dumbbells Today" toggle) and `wandererTiers` (the "Wanderer Mode" toggle). `WARMUPS` holds the warm-ups.
- Close to a rank boundary, a deterministic hash sometimes serves the next tier as a **Trial Gate** (`isTrialToday`), worth +20 XP.
- Clearing a gate (`completeGate`) is worth +100 XP. A "half-complete" option (`completeGateHalf`) gives half, and finishing later tops up to exactly the full amount.
- Tapping a day chip switches today's gate (`switchGate`) until a gate is cleared.

### Custom routines
Users can replace PPL with up to 5 routines of up to 6 custom days. Each routine has a mandatory rest day every `restCycle` training days. See the "Custom routine editor" section.

### Daily Quest
- A grip task plus a rotating mystery task (`MYSTERY_QUESTS`), each claimed separately (`claimDailyPart`) for +15 XP. Both together count as an "active" day (on the `txetxe` account the Grip Gate alone does, full or half, and the mystery task is an optional bonus).
- One account (`isTxetxeAccount()`, username `txetxe`) gets a rank-tiered **Grip Gate** (`GRIP_GATE_TIERS`) in its own section instead of the flat grip checkbox (with its own half-complete: `claimDailyPart('grip', true)` pays half of grip's share and parks the rest in `S.gripHalfOwed*`), and a generic "do your own stretching routine" Flexibility task instead of the rotating stretch.

### Other daily items
- **Flexibility:** `FLEXIBILITY_TIERS`, +20 XP, no stat attached. The owner account also sees one fixed rank-tiered toe-touch stretch (`TOE_TOUCH_TIERS`) under its own-stretching line. It is display text only, with no state of its own.
- **Weight log:** +10 XP.

### Stats
STR/VIT/END/AGI rise by 4 points per claim, split by `statSplitShape(seed)`. The split is deterministic and weighted towards the lowest stat.

### Streaks
- A day counts if the Gate is cleared, the Daily Quest is fully claimed, a rest day is confirmed, or another sport is logged.
- Up to 3 quest-only days in a row are tolerated; after that a "monster" warning says only a Gate saves the streak.
- Missing a day breaks the streak and applies a penalty (`applyStreakPenalty`) plus a "Weakened" day: half XP and doubled grip reps. Backfilling past days can undo a break.
- **The log.** Any day before today can be added, edited or deleted (day editor, see below). Today is only logged from Home.
- Streak milestones drop mystery boxes holding avatar cosmetics (`AVATAR_ITEMS`, `grantBoxIfEarned`). Titles (`TITLES`) change every 10 levels.

### Backfilled and deleted days (timeline engine)

The day editor (`commitDay`, also behind `deleteHistoryEntry`) and the removal of today's last sport do not patch XP and streak by hand. They call `reflowTimeline(mutate)`, which runs `simulateTimeline` over `S.history` before and after the edit and applies the difference. Streak, last active day, quest-only streak, weakened flags, break penalties, mystery boxes (`floor(run/7)`, earned and taken back) and XP all follow, so a backfilled day ends up identical to a day logged on time. The rotation moves through `noteBackfilledGate(delta, gate)` (a muscle-up day does nothing, a rest day moves the rotation without counting a session), deferred in `S.pendingAdv` while today's Gate is under way and consumed at the rollover.

- `S.led[day] = {w, f, p, dg, dm, ds}` records per day whether it was weakened (halved XP), whether Flexibility and weight XP were given, the two Daily Quest parts (`dg` 0, .5 = half Grip Gate, 1, and `dm`) and the stat points they gave (`ds`). A half-claimed quest has no history entry, so `earningDays()` (history keys plus `led` days with XP) is what the reflow sums. Live claims also store `gateStatGains` and `dailyStatGains` in the history entry.
- `S.breakLog` records each break (`type`, `gapFrom`, `weakDay`, `streakBefore`, `loss`) so a cancelled break can give back exactly what it cost.
- Old days from before the engine have inferred flags and estimated penalties. Stats are not replayed and trial bonuses are not invented for backfilled days.
- The Ascension Log (`buildHistory`) shows each day's XP per part (Gate, Daily Quest or Grip Gate, sports, Flexibility, weigh-in) and the day total, computed with `dayParts`, so it always matches what the engine pays.
- When changing any reward or streak rule, update `simulateTimeline` and `dayParts` too and re-run a scenario comparison (skip a day, backfill, compare with logging on time).

### Other sports
Free-text sports ("Basketball") ticked on Home (`sportsHomeHtml`, `toggleSportToday`) or in the day editor. `S.sports` is the remembered list (names normalised by `normalizeSport`, removable without touching history) and `history[day].sports` holds that day's picks. `sportCounts()` feeds the totals in the Ascension Log. A sport day keeps the streak like a Gate (no limit, resets the quest-only counter) but does not move the rotation or count a session. XP is `SPORT_XP` (100, 50 when weakened), once per day however many sports, on top of any Gate, with no stat points and no muscle load.

### Day editor
`openDayEditor(day)` opens a full-screen popup (`#dayEditor`, state in `ED`) laid out like the Home tab: Gate chips (rotation, rest, custom days), wanderer and dumbbell toggles, sets per exercise, Grip Gate (owner), Daily Quest, Flexibility, Other Sports and weight. `edLoad` rebuilds a stored day and infers the exercise variant from logged names. `commitDay` is a no-op when nothing changed, confirms removals, rewrites `S.exerciseLog` only for touched groups and removes the entry when nothing is left. Ticking sets never turns into a clear on an untouched group, and a half clear must be marked explicitly. Days without stored stat gains use an estimated split when changed. The editor is blocked in view mode.

### Muscle map
A body figure (front and back) on Home and Progress with three views, Today, 7 days and Recovery, over 31 groups (three shoulder heads, upper and mid/lower chest, upper/lower abs, obliques, serratus, forearm flexors and extensors, glute medius, soleus, and finger flexors, finger extensors and thumb on a hand close-up that only appears once they have been trained). `MUSCLE_RULES` maps an exercise's *name* to groups with weights (first matching regex wins), so built-in Gates, the Grip Gate and custom routines all work, and a name nothing matches just doesn't show. Load = weight x sets checked. Today is computed live from `S.exSets` / `S.gripExSets`; at day rollover `snapshotMuscleDay()` stores the day in `S.muscleLog` (30 days kept, old coarser ids are expanded on read through `MUSCLE_LEGACY`); days from before that existed are estimated from the Gate logged in `S.history`. Recovery is a base time per group (`MUSCLE_RECOVERY_BASE`, 24-42h) plus up to 36h for bigger sessions, counted from `S.lastSetAt` or the saved time, shown as a red-to-green gradient. The figure is plain SVG paths (`BODY_FRONT` / `BODY_BACK` / `HAND_SHAPES`, right half mirrored). Adding a group means a `MUSCLES` entry, a shape, rule weights, and optionally a recovery base.

### Tutorial
`TOUR_STEPS` drives an interactive tour: a dimmed overlay spotlights the element carrying the matching `data-tour` attribute, switching tabs when a step needs one. It starts once per account (`S.tourSeen`), is skippable, and replays from the ? button in the header or from the Account tab. New UI worth explaining needs a `data-tour` attribute and a step.

### Exercise log
Every tick on a Gate or Grip Gate exercise is saved in `S.exerciseLog[date] = {t, x:[{n,t,s,r,g}]}` (name, target text, sets done, sets required, source `push`/`pull`/`legs`/`custom`/`grip`) by `logExerciseSet()`, so the day keeps every exercise and set count even if the Gate is switched or only half-cleared. It is shown per day in the Ascension Log (`exerciseLogHtml`) and is the first source for the muscle map (`loadForDate`), which means improving a muscle rule also corrects past days. Sets only, no reps or weights.

### Plan, deload and Grip Gate size
These count cleared Gates and measured recovery, never calendar dates, so skipping days can't shift anything. The rotation (`S.cycleIndex`, or the custom day pointer and rest slot) only advances when a Gate is cleared, as before. `upcomingSessions()` renders the next 7 in order in `planCard()` (top of the Routine tab). **Deload**: `noteSession()` counts one session per day a Gate is cleared or half-cleared into `S.sessionsSinceDeload`. At `DELOAD_EVERY` (24) the next day's rollover (`rolloverDeload()`) starts a `DELOAD_LEN` (6) Gate deload, or the user starts one from the Plan card. While `deloadActive()`, `requiredSetsFor()` and `gripRequiredSetsFor()` halve every target (rounded up, minimum 1), trial Gates are off and `shownTarget()` shows the halved text; it ends on the rollover after its last Gate. **Grip Gate size** (owner account): `ensureGripMode()` freezes, once per day, how recovered the hand muscles were at 18:00 using only earlier days (`muscleRecovery({skipToday:true, ref})`). `gripModeInfo()` makes the day light (half sets) if that is under `GRIP_FULL_AT` (0.7), if today is a Pull day, or during a deload, unless the user overrides it for the day.

### Social
Friends (requests), DMs, global chat and a leaderboard. The Social tab lists every account (Friends, then All Hunters, where banned ones show only to the admin or where a DM exists), and anyone can be DMed without being friends (the `dmMessages` rules never required it). `loadFriendsData` reads the whole `users` collection once for both lists and `hunterRowHtml` draws a row. Unread threads sort first. For the admin every row has "Enter" (`viewProfile`), also while diving, and entering your own name from a dive exits it.

### Admin
Admin is set by `isAdmin: true` on the user doc. Admins can ban users and dive into anyone's account (`viewProfile`, `viewOnly`). The dive loads their doc as a private clone that runs through the normal `render()` pipeline (migrations and day rollover included, `save()` is a no-op), swaps `myUsername`/`myIsAdmin`/email to theirs, refreshes live from a listener on their doc (`liveRefreshView`) and shows every tab, friends, chat and DMs as they see them. `viewGuard()` swallows every click whose inline handler calls anything outside `VIEW_SAFE` (navigation only), so a new navigation-only handler must be added to that set to work inside a dive. Unread dots are not shown in a dive (they live in the viewer's localStorage). Re-engagement emails (users inactive for 2 or 5 days) and the owner's nightly streak-at-risk email are not in this repo: a separate private scheduled job (GitHub Actions + a Firestore-only service account + EmailJS) sends them, so nothing depends on anyone logging in. The app only stores each account's real email in `contactEmails` on login. One-off messages to a specific account go in `ACCOUNT_NOTICES` (by uid, with a `when()` condition): they reuse the email overlay and keep showing until a button is clicked (`S.dismissedNotices`).

## 4. Rules to keep in mind when editing

- **No `Math.random()` for content or rewards.** Anything that must look the same on every device (mystery quest order, stat splits, trial days) is hashed from the date and the user. Random is only used for ids.
- **Exercise checkmarks are index-based** (`S.exSets[i]`). If an action changes today's exercise list (toggles, switching gates, editing a custom day), reset `S.exSets = {}`, or the checkmarks land on the wrong exercises. Adding or reordering exercises in a built-in tier shifts every later checkmark too, so bump a content version and shift today's `S.exSets` once (see `S.gateContentVer` in the migrations at the top of `render()`).
- **Merge history, don't overwrite it.** Several actions on the same day write to `S.history[S.day]`, so always merge: `Object.assign({}, S.history[S.day], {...})`.
- **Split rewards via the stored total.** Anything claimed in parts (half-gate, the two daily-quest halves) freezes the full amount on the first claim. The second claim pays the exact remainder, so rounding never gives 29 or 31.
- **Streak checks must agree.** `bumpStreak()` (the live counter) and the rollover's "was the day active" check must use the same rule. If they disagree, the counter goes up today and the streak silently breaks tomorrow. A used streak shield records its days in `S.shieldDays`, and `simulateTimeline()` does not break the streak on them.
- **`users/{uid}` is public.** Never put private data (emails, notes) in `S`.

## 5. Checking and deploying changes

There is no build and no test suite. The usual loop:

1. **Back up first.** `git show HEAD:index.html > backups/index.backup-YYYY-MM-DD-what.html`
2. **Syntax check.** Extract each classic `<script>` and run it through `new Function(src)` in Node.
3. **Preview.** `firebase hosting:channel:deploy test-x --expires 1h` gives a temporary URL against the real backend. Test there.
4. **Test accounts.** If you create one, delete both its Firestore doc and its Auth user afterwards. New accounts hit the email-verification screen, and the client can't set `emailGateExempt` on itself, so set that flag with project-owner credentials (Firebase console or the Firestore REST API).
5. **Release.** `firebase deploy --only hosting`, then commit and push. Deploy rules separately with `firebase deploy --only firestore:rules`.

iOS home-screen PWAs can resume without reloading, which is why the app has a manual refresh button.

When `sw.js` changes, bump `CACHE_NAME` (now `ascension-system-v8`). When the Firebase SDK version changes in `index.html`, change `SDK_CACHE` and `SDK_BASE` in `sw.js` too.

**Restoring the pre-design-pass version (2026-11-19).** A full copy of the app as it was before the design pass is in `../babeskopiak/aurretik_diseinua_2026-11-19/` (outside the repo, identical to commit d468248), with before/after screenshots in `../babeskopiak/aurretik_diseinua_2026-11-19_irudiak/`. The same `index.html` is also in `backups/index.backup-2026-11-19-pre-diseinua.html`. To roll back, copy `index.html` and `sw.js` from that folder over the current ones, bump `CACHE_NAME` again (for example to v3), deploy and commit. No data or rules changed, so a rollback is safe.

### Diseno electrico 2026-12-09 (commit cd2c261, deployed)

- **Restore point.** `../babeskopiak/aurretik_diseinu_elektrikoa_2026-12-09/` (index.html, sw.js, manifest.json, firebase.json, CLAUDE.md, byte-identical to commit 1115b76) and the local git tag `aurretik-diseinu-elektrikoa-2026-12-09`. Roll back with `git checkout aurretik-diseinu-elektrikoa-2026-12-09 -- index.html`, set `CACHE_NAME` to v5, deploy and commit. No data, rules or business logic changed, so a rollback is safe.
- **What changed.** A CSS override block at the end of `<style>` ("Diseinu elektrikoa"): near-black background #08090e, solid panels #12141c with 12px corners and small corner marks, Inter for text (Orbitron kept for game headings and numbers), smaller and denser rows, softer rank glows (`--rc` per `.win.rank-x`). Main accent stays the System blue #4da3ff, gold is the second colour; violet no longer drives the XP bar or the refresh button.
- **Navigation.** `renderTabNav()` now draws SVG icons and the `.tabbar` is a fixed bottom bar (same buttons, ids, `data-tour` and `switchTab` calls, so the tour and `renderTabBar()` work unchanged). The header row is a thin `.topbar` (?, title, gear) and the refresh button sits at its right. `body.editing-day` hides the bar. The connection badge moved above it.
- **Home.** Wanderer Mode and Dumbbells Today sit side by side in `.mode-row`. The rank badge is an XP ring (`.xp-ring`, `--p` = level progress). `statBox()` adds a mini bar relative to the strongest stat; stats are four compact columns.
- **Progress.** `activityHeatmap()` (read-only over `S.history`, today from `S.gateDoneToday`/sports/`dailyClaimed`) draws the last 18 weeks in the Ascension Log: blue by effort (quest only, half or sport, cleared Gate), gold for rest days.
- **Gotcha.** `#app` must never get a `transform` or a fill-forward animation, or the fixed bottom bar stops being fixed.
- **Tested.** Headless Edge at 390x844 and 1280 wide, with the Firebase modules replaced by a stub (fake user doc, no writes to production): all six tabs, the tutorial step on a bottom-bar tab, the day editor, level-up overlay and toast. Classic script checked with `new Function`, module with `node --check`. Not tested on a real phone, nor in an admin dive.
- **Push.** `git push` failed with 403 (the active GitHub account has no write access to this repo), so `cd2c261` and the tag are local only and the GitHub Actions deploy did not run (hosting was deployed by hand).
- **New UI text** (English, listed in `../diseinu_aldaketak_2026-12-09.md`): heatmap legend "Less", "More", "Rest".

**Headless testing note.** Without logging in, a test page can set `myUsername`, call `render()` with `S=null` to get onboarding, then `startGame()`. `currentUid` stays null, so `pushCloud()` writes nothing to Firestore. The harness used for the design pass lives only in that session's scratchpad.

## 6. Admin-only flags

`isAdmin`, `banned` and `emailGateExempt` live on the user's own doc, but `firestore.rules` stops the owner from granting or changing them (`keepsPrivilegedFlags()`). The rules compare values with a `false` default rather than changed keys, because the client always saves the whole of `S`. Only an admin, or the Firebase console, can set them.

Two client pieces keep this working:

- **The sync watcher.** `startSyncWatcher()` copies those three flags from the server into `S`, so a ban or console change made while the app is open doesn't make that tab's next save fail.
- **Backup restore.** Restoring a backup keeps the account's current flags rather than the file's.

If you add another admin-only field, add it to all three places: the rules, the sync watcher and the restore.

## 7. Building your own app from this

This repo is meant as a **reference and starting point**. It is not a template to deploy as-is. Its Firebase keys point at the original owner's project, so an unmodified copy would read and write their users' data. Before anything else, set up separate infrastructure:

1. **Create your own Firebase project** (free Spark plan is enough):
   - Authentication → enable **Email/Password**.
   - Create a **Firestore** database.
   - Add a **Web app** and copy its config.
2. **Copy the code** (fork or download) into a new repo, and delete `backups/`.
3. **Point everything at your project:**
   - In `index.html`, replace `firebaseConfig`. (The emails are a separate job, not included; build your own if you want them.)
   - In `.firebaserc` and `.github/workflows/firebase-hosting-deploy.yml`, change `solo-leveling-fdd0f` to your project id.
   - Delete `deploy-pages.yml` if you don't want a GitHub Pages copy.
4. **Remove owner-specific bits.**
   - The `txetxe`-only tweaks: `isTxetxeAccount`, `GRIP_GATE_TIERS`, the "Quest - Grip Gate" section and the generic Flexibility text in `render()`.
   - The workout content in `GATES`, `WARMUPS`, `MYSTERY_QUESTS` and `FLEXIBILITY_TIERS`. This is the owner's personal training plan, so rewrite it for your own sport.
5. **Deploy** the rules and the app:
   - Install the CLI and log in: `npm i -g firebase-tools`, then `firebase login`.
   - Run `firebase deploy --only firestore:rules,hosting`.
6. **Make yourself admin.** Sign up in your app, then in the Firebase console set `isAdmin: true` on your own `users/{uid}` doc.
7. **Rename and rebrand.** `<title>`, `manifest.json`, the icons, and the copy and theme in the CSS `:root` variables.

### Advice for adapting it

- **Decide what to keep.** The core loop (daily workout → XP → level/rank → streak) is the part worth reusing. Social, admin, avatar and custom routines are optional layers; dropping them makes the file far easier to work with.
- **One file is fine at this size.** If the app grows much beyond this one, splitting it into modules with a small build step (e.g. Vite) is reasonable.
- **Change one thing at a time** and test it in the browser before moving on. Most bugs in this app came from rewards and the streak getting out of sync, so test both claim orders and the next-day rollover whenever a reward or streak rule changes.

## Top gap fix (2026-12-09)
- The electric pass had set `body` padding-top to `max(8px, inset)`, so on iPhone the header sat flush under the status bar. Now `calc(20px + env(safe-area-inset-top))` (raised from 12px after Josu asked for a bit more), and `.refresh-btn` top follows it. sw cache `ascension-system-v6`. Commit after 9249eba, deployed. Not checked on a real iPhone.

## Christmas challenge (2026-12-17)
- `XMAS` block above `render()`. 8 training days (Gate or sport, rest days excluded) between 2026-12-17 and 2027-01-06 unlock one wish: 500 XP, a one-use streak shield (`S.streakShield`), double XP for 7 days (`S.doubleXpUntil`, added by `xmasBonus()` on every live XP award) or a feature request. State in `S.xmas` {seen, wish, day, text}. The card can be claimed until 2027-01-13. The private mailer repo (`olantzero.mjs`) emails the owner each wish. The shield and double XP stay in the code after the season.

## Sync between devices (2026-12-24)
- Never `setDoc` the user doc directly. `flushCloud()` writes in a transaction and only if the server content is the one this device started from (`sync.known`, content signatures, no extra field in the doc). Loading no longer pushes.
- With no user change on this device (`sync.user`, changes made inside `render()` do not count) the server version is adopted, live too. If both sides changed, `showSyncConflict()` asks, and the discarded copy stays in localStorage `ascension_conflict_<uid>`.
- Unsent changes live in localStorage `ascension_pending_<uid>` until the server confirms them. A failed first read shows `renderLoadRetry()`, never the onboarding.
- A day one ahead of `today()` (another device's clock or time zone) is not rolled back.
- `recordedWeakDay()` makes the timeline engine use the day a break was really paid (`S.breakLog`, then `S.led`).
- Another account's data goes through `safeState()` before an admin dive. `streakOk()` in the rules only accepts a number, or the value already stored.

## Audit fixes (2026-12-24)
- **Dates.** `nextDay`, `prevDayOf` and `yesterday` use `shiftDay` (pure calendar arithmetic, safe with clock changes and any time zone). `bumpStreak()` counts `S.day`, not the clock. `rollIfNewDay()` rolls the day over when the app comes back to the foreground, except for an unfinished session before 04:00. A corrected clock (`gap<0`) is never a break.
- **Timeline engine.** `reflowTimeline()` keeps what an existing day was really paid (`weakAfter`) unless the edit itself changes its weakened status. Before, a manual day older than `S.led` was halved by any later edit. Breaks keep the day they already had (`hints`).
- **Double XP.** `xmasBonus(n, part)` records the doubled part in `S.led[day].x`, and `dayParts(h, weak, l, d)` returns it as `bonus`, so removing or editing a day takes back exactly what it gave.
- **Level of the day.** `dayLevel()` keeps the level of the first tick (`S.gateLvl`) while the day has ticks, so levelling up mid-session does not change today's list. Use it, not `levelFromXp`, for today's exercises.
- **Flags.** `keptFlags` preserves the admin-only flags through "erase all progress". A ban signs out an open session.
- **Rules.** Messages, DMs and requests must carry the sender's own stored username, a username cannot change once set, banned accounts cannot send anything or delete their doc, `dmId` must match the participants, and `contactEmails` only takes the account's own Auth email. Two accounts can still sign up with the same username through the API.
