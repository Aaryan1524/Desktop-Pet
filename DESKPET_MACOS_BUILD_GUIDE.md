# DeskPet — macOS Build Guide

**Stack:** Tauri 2 (Rust core + TypeScript/Canvas2D frontend)
**Target:** macOS 13+ (Ventura and newer), Apple Silicon + Intel
**Architecture:** Sensors (Rust) → Brain (Rust) → Body (WebView renderer)
**Prime directive:** <0.5% CPU idle, <100MB RAM, zero jank.

---

## 0. Read This First — macOS Reality Check

macOS is the most locked-down of the three platforms. Know exactly what is free, what needs a permission prompt, and what is impossible **before** writing code, so you never build a feature that dies in review.

| Capability | API | Permission needed | Phase |
|---|---|---|---|
| Transparent, always-on-top, click-through window | NSWindow via Tauri | None | 1 |
| Cursor position (polling) | `NSEvent.mouseLocation` | None | 2 |
| Window positions + sizes of other apps | `CGWindowListCopyWindowInfo` (bounds, owner PID) | None | 2 |
| Window **titles** of other apps | same API, `kCGWindowName` | Screen Recording | skip (don't need titles) |
| Global keystroke/click **timing** | `CGEventTap` | Accessibility | 4 (opt-in) |
| Desktop icon positions | AX API on Finder (`AXUIElement`) | Accessibility | 5 (opt-in) |
| Screenshots (to render pet "behind" an icon) | ScreenCaptureKit | Screen Recording | 5 (opt-in) |
| Shell / git command events | Your own opt-in shell hook → Unix socket | None (user installs it) | 3 |
| Moving other apps' windows / "biting" them | AX API `AXPosition` set | Accessibility | never in MVP |

**Design consequence:** Phases 1–3 require **zero permission prompts**. That's your frictionless first-run experience. Accessibility-gated features are progressive enhancement the pet "asks for" later. This ordering is deliberate — do not reorder it.

**Two coordinate systems (the #1 macOS bug source):**
- **Quartz/CGWindow:** origin at **top-left** of the main display, Y grows downward.
- **Cocoa/NSEvent:** origin at **bottom-left**, Y grows upward.

You will mix `CGWindowListCopyWindowInfo` (Quartz) with `NSEvent.mouseLocation` (Cocoa). Convert everything to **one canonical space at the sensor boundary** (recommend Quartz top-left, since your canvas also uses top-left). Write the conversion function in Phase 2, unit-test it, never touch it again:

```
cocoa_y_to_quartz_y(y) = main_display_height - y
```

---

## 1. Phase 1 — The Ghost Window (foundation, ~2–3 days)

**Goal:** A transparent, click-through, always-on-top window covering the screen, with a sprite that walks along the bottom edge, and **0% CPU when idle**.

### 1.1 Prerequisites

```bash
xcode-select --install          # Xcode Command Line Tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
brew install node pnpm
cargo install create-tauri-app
```

### 1.2 Scaffold

```bash
pnpm create tauri-app deskpet
# choose: TypeScript / vanilla (NOT React — you don't need a framework for one canvas)
cd deskpet
pnpm install
pnpm tauri dev   # verify the default app opens before changing anything
```

### 1.3 Window configuration

`src-tauri/tauri.conf.json`:

```json
{
  "app": {
    "macOSPrivateApi": true,
    "windows": [
      {
        "label": "pet",
        "transparent": true,
        "decorations": false,
        "alwaysOnTop": true,
        "shadow": false,
        "resizable": false,
        "fullscreen": false,
        "skipTaskbar": true,
        "acceptFirstMouse": true,
        "title": "deskpet"
      }
    ]
  }
}
```

Notes:
- `macOSPrivateApi: true` is **required** for true window transparency on macOS in Tauri. It uses a private API — fine for a GitHub open-source app, disqualifying for the Mac App Store. Accept this now: **you are distributing via GitHub + Homebrew, not the App Store.**
- Don't use `"fullscreen": true` — you'll size the window to the screen manually so it never enters macOS's fullscreen Space behavior.

### 1.4 Native window tweaks (Rust)

Tauri exposes most things, but three behaviors need raw NSWindow access. In `src-tauri/src/main.rs` setup hook:

```rust
use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let win = app.get_webview_window("pet").unwrap();

            // 1. Cover the full screen
            let monitor = win.current_monitor()?.unwrap();
            win.set_size(monitor.size().to_logical::<f64>(monitor.scale_factor()))?;
            win.set_position(tauri::LogicalPosition::new(0.0, 0.0))?;

            // 2. Click-through: all mouse events pass to apps underneath
            win.set_ignore_cursor_events(true)?;

            // 3. NSWindow-level behavior (needs the `objc2` / raw pointer path)
            #[cfg(target_os = "macos")]
            unsafe {
                use cocoa::appkit::{NSWindow, NSWindowCollectionBehavior};
                use cocoa::base::id;
                let ns: id = win.ns_window()? as id;
                // Float above normal windows but below screensaver/system UI
                ns.setLevel_((cocoa::appkit::NSMainMenuWindowLevel - 1) as i64);
                // Follow the user across Spaces, coexist with fullscreen apps
                ns.setCollectionBehavior_(
                    NSWindowCollectionBehavior::NSWindowCollectionBehaviorCanJoinAllSpaces
                    | NSWindowCollectionBehavior::NSWindowCollectionBehaviorFullScreenAuxiliary
                    | NSWindowCollectionBehavior::NSWindowCollectionBehaviorStationary
                );
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running deskpet");
}
```

Add to `src-tauri/Cargo.toml`:

```toml
[dependencies]
cocoa = "0.26"
objc = "0.2"
```

Also set the app as a **menu-bar accessory** (no Dock icon, no Cmd-Tab entry) in `src-tauri/Info.plist`:

```xml
<key>LSUIElement</key>
<true/>
```

### 1.5 The render loop (TypeScript)

One `<canvas>` sized to the window, `image-rendering: pixelated` if you're doing pixel art. The single most important rule:

**The requestAnimationFrame loop must fully stop when the pet is idle.**

```ts
class Renderer {
  private rafId: number | null = null;

  start() {                       // called when an animation begins
    if (this.rafId !== null) return;
    const tick = (t: number) => {
      this.draw(t);
      this.rafId = this.hasActiveAnimation() ? requestAnimationFrame(tick) : null;
    };
    this.rafId = requestAnimationFrame(tick);
  }
  // When idle/sleeping: rafId is null → 0 GPU/CPU work. Wake via events only.
}
```

For Phase 1, hardcode a simple loop: walk right along `y = screenHeight - petHeight`, occasionally stop, sit, sleep (RAF stops), wake after a timer (RAF restarts).

**App Nap:** macOS will throttle background timers. When an animation is running, take an activity assertion in Rust (`NSProcessInfo beginActivityWithOptions:`) or simply accept RAF-driven timing in the visible webview (usually fine since the window is technically frontmost-ish). Test: sleep the pet, wait 5 minutes, wake it — if timing drifts badly, add the assertion.

### 1.6 Checkpoint — Phase 1 is done when:

- [ ] Sprite walks along the bottom of your screen over your real desktop.
- [ ] You can click "through" the pet onto icons/windows underneath.
- [ ] The pet stays visible when you switch Spaces and over fullscreen apps.
- [ ] Activity Monitor shows **~0.0% CPU** while the pet sleeps, and the "Energy Impact" column stays low while walking.
- [ ] No Dock icon; app quits cleanly from a menu-bar item.

**Common mistakes:** forgetting `macOSPrivateApi` (window renders black); using window level too high (pet draws over the screenshot picker and system dialogs — annoying); running RAF at 60fps forever (kills battery, kills the project).

---

## 2. Phase 2 — Eyes and Terrain (sensors, ~3–4 days)

**Goal:** Pet's eyes track your cursor; window edges become walkable platforms. Still zero permission prompts. This is your first "whoa" demo.

### 2.1 Sensor thread design

All sensors live in Rust on dedicated threads, emitting typed events over a `tokio::sync::mpsc` channel into the Brain. The WebView never polls anything.

```rust
enum SensorEvent {
    CursorMoved { x: f64, y: f64, speed: f64 },        // canonical Quartz coords
    WindowsChanged { windows: Vec<WinRect> },           // top-level visible windows
    ScreenChanged { w: f64, h: f64, scale: f64 },
}

struct WinRect { id: u32, app: String, x: f64, y: f64, w: f64, h: f64, layer: i32 }
```

### 2.2 Cursor sensor (no permissions)

Poll `NSEvent.mouseLocation` (via `cocoa` crate) at **10Hz idle / 30Hz when the pet is in a cursor-interested state**. Compute speed as a rolling average — that one float drives "stalk slowly-moving cursor" vs "flinch from fast cursor" later. Remember to flip Y (Cocoa → Quartz).

Do **not** use a CGEventTap here. Taps require Accessibility permission; polling location does not. Polling a single point at 10Hz is nanoseconds of work.

### 2.3 Window terrain sensor (no permissions)

```rust
// CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly
//   | kCGWindowListExcludeDesktopElements, kCGNullWindowID)
```

Use the `core-graphics` crate. From each dict take `kCGWindowBounds` (already Quartz coords — no flip), `kCGWindowOwnerName`, `kCGWindowLayer`. Filter: `layer == 0` only (normal app windows — excludes menu bar, dock, overlays, and your own pet window; also explicitly exclude your own PID).

**Polling policy (this is the perf make-or-break):**
- Pet idle/sleeping → poll at **0.5Hz** (every 2s) just to keep the world model warm.
- Pet walking/climbing on a window → **5Hz**.
- Diff the results; only emit `WindowsChanged` when a rect actually moved >2px. The Brain and Body must never re-plan on identical data.

**Terrain model:** each window contributes two walkable segments — the **top edge** (title bar, full width) and optionally the **side edges** as climbable. Merge overlapping segments, drop segments occluded by higher windows (you have z-order from list order: front-to-back). Keep it to a flat `Vec<Segment>` sorted by y; that's enough for pathing.

### 2.4 Body: eye tracking + platform locomotion

- **Eyes:** a dedicated 2-frame-per-direction pupil overlay drawn on top of the base sprite, aimed at the cursor vector. Update eyes on `CursorMoved` events only — no RAF needed when otherwise idle. **Ship this before anything else in Phase 2; it's 10% of the work and 60% of the perceived life.**
- **Locomotion:** pet can `walk(segment)`, `jump_to(segment)` (only if gap < threshold), `fall()` (when its current segment disappears — window closed/moved — play a tumble, land on next segment below or floor). The fall-and-recover animation when you close a window the pet was standing on is a signature charming moment. Build it deliberately.

### 2.5 Checkpoint — Phase 2 is done when:

- [ ] Eyes visibly track your cursor everywhere, even while pet is "asleep" (lazy one-eye-open at low frequency is even better).
- [ ] Pet walks onto your browser's title bar and sits on its corner.
- [ ] Dragging that window slowly carries the pet with it (re-anchor to segment each `WindowsChanged`).
- [ ] Closing the window makes the pet fall, tumble, and recover.
- [ ] Still zero permission prompts. CPU while pet idles on a window: <0.5%.

**Common mistakes:** the Y-flip bug (pet walks on an invisible line 40px off from real windows — always this); polling window list at high frequency permanently; treating every 1px window jitter as terrain change (spams re-planning, pet looks epileptic).

---

## 3. Phase 3 — The Dev Pet Identity (shell/git hooks, ~2–3 days)

**Goal:** Pet reacts to your real dev workflow in <200ms. This is the feature no other desktop pet has — your differentiator and your launch demo.

### 3.1 Event transport: Unix domain socket

Rust listens on `~/Library/Application Support/deskpet/events.sock` (tokio `UnixListener`). Anything can write one JSON line to it. No parsing shell logs, no reading history files, no privacy landmines — **the user's shell voluntarily reports, and only exit codes/durations/command *names*, never arguments or content.**

Event shape:

```json
{"src":"shell","cmd":"cargo","exit":101,"dur_ms":8412}
{"src":"git","hook":"pre-push","branch":"main","force":true}
```

### 3.2 Shell hook (zsh — macOS default)

Installed by the pet via a menu item ("Enable dev senses"), which appends one line to `~/.zshrc`: `source ~/.config/deskpet/hook.zsh`. The hook:

```zsh
# ~/.config/deskpet/hook.zsh
deskpet_preexec() { __DESKPET_T0=$EPOCHREALTIME; __DESKPET_CMD=${1%% *} }
deskpet_precmd() {
  local ec=$?
  [[ -z $__DESKPET_T0 ]] && return
  local dur=$(( (EPOCHREALTIME - __DESKPET_T0) * 1000 ))
  print -u1 "{\"src\":\"shell\",\"cmd\":\"$__DESKPET_CMD\",\"exit\":$ec,\"dur_ms\":${dur%.*}}" \
    | nc -U ~/Library/Application\ Support/deskpet/events.sock -w 0 2>/dev/null &!
  unset __DESKPET_T0
}
autoload -Uz add-zsh-hook
add-zsh-hook preexec deskpet_preexec
add-zsh-hook precmd  deskpet_precmd
```

Critical details: the `nc` write is backgrounded (`&!`) and errors are swallowed — **the hook must never slow down or break the user's shell, even when the pet isn't running.** Only `${1%% *}` (first word) of the command is sent.

### 3.3 Git hooks

`deskpet install-git-hooks` drops a global `core.hooksPath` shim (or a `pre-push` template) that emits `{"src":"git","hook":"pre-push","force":true}` when it sees `--force`/`--force-with-lease` in the push spec, then **always exits 0** — the pet warns, it never blocks. Blocking someone's push from a toy is how you get uninstalled and dragged on HN.

### 3.4 Brain reactions (deterministic rules first, personality later)

| Event | Reaction |
|---|---|
| `exit != 0` on build/test cmd (`cargo`, `npm`, `pnpm`, `pytest`, `make`, `xcodebuild`) | Panic dash toward frontmost terminal window's rect, alarmed animation |
| `exit == 0` after a previous failure of same cmd | Celebration (this contrast is the dopamine loop — track last-exit per cmd) |
| `dur_ms > 30_000` starts (detectable only at end for zsh; optional `preexec` "started" event if you want live) | Pet naps against terminal window edge, wakes when done |
| `git force push` | Highest-priority interrupt: pet leaps to terminal, "NO NO NO" animation |
| `dur_ms > 120_000` succeeded | Extra-big celebration ("we survived the long build") |

Latency budget: socket read → Brain rule → intent event → Body animation start must be **<200ms**. It will be ~5ms. Instant reaction to *your* action is what makes the pet feel sentient rather than scripted.

### 3.5 Checkpoint — Phase 3 is done when:

- [ ] `cargo build` with an error → pet panics at your terminal within a blink.
- [ ] Fixing it → visible celebration.
- [ ] `git push --force` to any repo → intervention animation; push still goes through.
- [ ] Removing the zshrc line cleanly disables everything; shell startup time unchanged (measure with `time zsh -ic exit`).

---

## 4. Phase 4 — The Soul (needs system + memory, ~3–4 days)

**Goal:** Autonomous, non-robotic behavior. No random-timer FSM.

### 4.1 Utility AI core

Four needs as floats 0–1, drifting over time in the Brain tick (1Hz is plenty — the Brain does not need frames):

```rust
struct Needs { energy: f32, curiosity: f32, attention: f32, mischief: f32 }
```

- `energy` drains while active, refills while sleeping.
- `curiosity` rises when new windows appear / desktop changes.
- `attention` drains when ignored; refills on cursor proximity to pet, clicks on pet.
- `mischief` rises slowly, spikes when user is idle.

Every behavior implements a score function over `(needs, world)`:

```rust
trait Behavior {
    fn score(&self, n: &Needs, w: &World) -> f32;   // 0 = impossible
    fn run(&self) -> Intent;
}
// Selector: softmax over scores with temperature ~0.3, 
// hysteresis bonus for continuing current behavior (prevents thrashing)
```

Behaviors for this phase: `Sleep`, `Wander`, `SitOnWindow`, `StalkCursor` (score high when cursor speed is low and attention need high), `WatchUserType` (sit near active window when keystroke events flow — Phase 4.5 if you add input timing), `Explore` (walk to a screen region it hasn't visited recently).

**Imperfection pass (do not skip):** 5% chance any `jump_to` plays a fail animation (miss, tumble, shake off, retry). A `Trip` micro-behavior during long walks. Scripted failure is the cheapest personality money can buy.

### 4.2 Memory (SQLite via `rusqlite`)

Tables: `interactions(ts, kind)`, `cmd_stats(cmd, fails, passes, last_exit)`, `daily(day, active_minutes, pets_received)`. Uses:

- Greeting differs by hour and by gap since last session ("you were gone 3 days" sulk).
- Build-fail reaction intensity scales with how *rare* failures are for you (a fail on a usually-green project = bigger panic — it read your history).
- Attention need drains faster if user historically pets it often (it got used to you).

### 4.3 Cursor interactivity (petting)

The window is click-through, so clicks can't reach the pet. Solution: when cursor is within N px of the pet **and** cursor speed is low, flip `set_ignore_cursor_events(false)`; flip back when cursor leaves the pet's bounding box. Debounce (200ms) so you never trap the user's clicks. Now hover-to-pet, click-to-poke, drag-to-relocate all work.

### 4.4 Checkpoint — Phase 4 is done when:

- [ ] Watching the pet for 10 minutes, you cannot predict its next action, but every action makes sense in hindsight ("it was ignored all morning, of course it's stalking my cursor").
- [ ] Petting it visibly changes short-term behavior.
- [ ] It behaves differently at 9am vs 2am.
- [ ] Someone you demo it to says "wait, did it just—" at least once.

---

## 5. Phase 5 — Advanced macOS Tricks (opt-in permissions, ~1 week)

Now, and only now, ask for Accessibility permission — **in character**: pet holds a sign, "let me see your icons?" → opens System Settings → Privacy & Security → Accessibility via `AXIsProcessTrustedWithOptions` prompt.

### 5.1 Desktop icons (Accessibility API)

Get Finder's PID → `AXUIElementCreateApplication` → walk to the desktop's icon list → read each icon's `AXPosition`/`AXSize`/`AXTitle`. Now icons are world objects: hide behind one (see 5.2), sleep against one, "sniff" a new file that appeared. **Do not move the user's icons in MVP** — even via AX it's the feature people *say* they want and then uninstall over. Ship "pretends to push icon, icon doesn't move, pet looks embarrassed" instead. Funnier, and harmless.

### 5.2 Hiding behind icons (Screen Recording permission)

To render the pet *behind* an icon you composite a screenshot patch of that icon on top of the pet sprite. `ScreenCaptureKit`, capture only the icon's rect, cache it, invalidate on desktop change. This needs Screen Recording permission — heavy ask. Alternative that needs **no permission**: hide behind the pet's *own props* (pet drags in a cardboard box asset, hides behind it, peeks). Do the prop version first; icon-hiding is a v2 flex.

### 5.3 Input-timing frustration model (Accessibility)

CGEventTap in listen-only mode, keep **only** timestamps: keys/sec, backspace ratio, click velocity → one `frustration: f32`. Pet goes quiet and moves to screen edge when you're grinding (respectful), celebrates when a frustration spike is followed by a passing build. State loudly in README + in-app: **timing only, key contents never read, nothing leaves the machine.** Make the sensor's source file tiny and obvious for auditors.

---

## 6. Character Pipeline (build alongside Phases 1–4)

Decoupled from day one — this is your community-skins distribution mechanic.

```
assets/characters/<name>/
  character.json
  sheets/*.png        # one sheet per state, horizontal strips
```

```json
{
  "schema": 1,
  "name": "Blob",
  "size": { "w": 64, "h": 64 },
  "anchor": { "x": 32, "y": 60 },
  "eyes": { "cx": 32, "cy": 24, "radius": 6 },
  "states": {
    "idle":      { "sheet": "sheets/idle.png",      "frames": 6,  "fps": 6,  "loop": true  },
    "walk":      { "sheet": "sheets/walk.png",      "frames": 8,  "fps": 12, "loop": true  },
    "sleep":     { "sheet": "sheets/sleep.png",     "frames": 4,  "fps": 2,  "loop": true  },
    "panic":     { "sheet": "sheets/panic.png",     "frames": 10, "fps": 18, "loop": false },
    "celebrate": { "sheet": "sheets/celebrate.png", "frames": 12, "fps": 14, "loop": false },
    "climb":     { "sheet": "sheets/climb.png",     "frames": 6,  "fps": 10, "loop": true  },
    "fall":      { "sheet": "sheets/fall.png",      "frames": 5,  "fps": 15, "loop": false },
    "pet_react": { "sheet": "sheets/pet.png",       "frames": 8,  "fps": 12, "loop": false }
  },
  "fallbacks": { "climb": "walk", "pet_react": "celebrate" }
}
```

Rules: the Brain emits intents by **state name string**; the Body resolves via this manifest; missing states use `fallbacks` then `idle`. A character pack with just `idle` + `walk` must still function. That low floor is what gets community art contributions. For MVP art: 64×64 pixel art, ~8 states — commission or generate placeholder sheets, don't block engineering on art.

---

## 7. Repo Layout

```
deskpet/
├── src-tauri/
│   └── src/
│       ├── main.rs            # window setup, tauri plumbing
│       ├── sensors/
│       │   ├── cursor.rs
│       │   ├── windows.rs     # CGWindowList terrain
│       │   ├── socket.rs      # shell/git event listener
│       │   └── coords.rs      # THE canonical coordinate conversions + tests
│       ├── brain/
│       │   ├── needs.rs
│       │   ├── behaviors/     # one file per behavior
│       │   ├── selector.rs    # softmax + hysteresis
│       │   └── memory.rs      # rusqlite
│       └── protocol.rs        # SensorEvent, Intent — the ONLY shared types
├── src/                       # webview
│   ├── main.ts
│   ├── renderer.ts            # RAF discipline lives here
│   ├── character.ts           # manifest loader + state machine
│   └── locomotion.ts          # segments, walking, jumping, falling
├── hooks/
│   ├── hook.zsh
│   └── pre-push
├── assets/characters/blob/
└── docs/PERMISSIONS.md        # every permission, why, how to revoke
```

---

## 8. Ship It

1. **Signing:** ad-hoc signing works for you locally; for anyone else, unsigned apps trigger Gatekeeper quarantine. Get an Apple Developer ID ($99/yr), sign + **notarize** (`xcrun notarytool`) in CI (`tauri-action` GitHub workflow handles this). Non-negotiable for real distribution — "right-click → Open" instructions kill 80% of downloads.
2. **Distribution:** GitHub Releases `.dmg` + a Homebrew cask (`brew install --cask deskpet`). Devs are your audience; meet them in their package manager.
3. **Launch demo GIF** (this is the whole marketing plan): 20 seconds — pet asleep on VS Code title bar → you run a build in terminal → build fails → pet panic-dashes to terminal → you fix → push → celebration. That clip *is* the product.

## Build order recap

| Phase | Time | Unlocks |
|---|---|---|
| 1. Ghost window + sprite + 0% idle | 2–3 days | Foundation works at all |
| 2. Cursor eyes + window terrain | 3–4 days | First shareable demo |
| 3. Shell/git senses | 2–3 days | The unique identity |
| 4. Needs AI + memory + petting | 3–4 days | Feels alive |
| 5. AX/icon tricks (opt-in) | 1 week | The flex features |
| 6. Sign, notarize, brew, GIF | 2 days | Other people can have it |

Do not start Phase N+1 until Phase N's checkpoint list is fully green. Every phase ends with a runnable, demoable app — post each one.
