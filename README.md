# Battle Royale Sandbox — AI Cheats Demo

A **self-contained, Fortnite-inspired arena shooter** that runs entirely in your
browser, plus an **"AI cheat suite"** that operates only on this local game.

There is **no network, no server, and no real opponents** — every enemy is a
local AI bot defined in `js/game.js`. The cheats are a hands-on demonstration of
how external game cheats actually work (target selection, aim prediction,
smoothing, ESP/wallhack, radar), applied to a game you own and run yourself.

> ⚠️ **This is not, and cannot be, a cheat for the real Fortnite or any online
> game.** It never touches another process, another player, or any anti-cheat
> system. It exists so you can *see the techniques* in a safe sandbox — the same
> way a lock-picking practice kit teaches how locks work without breaking into
> anyone's house.

## Run it

No build step, no dependencies. Just open the file:

```bash
# from the repo root
open index.html          # macOS
xdg-open index.html      # Linux
# ...or drag index.html into any browser
```

Or serve it locally:

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

## Controls

| Key | Action |
| --- | --- |
| `W` `A` `S` `D` | Move |
| Mouse | Aim |
| Left click | Shoot |
| `R` | Reload |
| `Shift` | Sprint |
| `Space` | Dash |
| `Insert` or `C` | Toggle the cheat menu |
| `Esc` | Pause |

Drop in, fight the 24 AI bots, survive the shrinking storm, and be the last one
standing for a Victory Royale.

## The AI cheat suite

Open the cheat menu (`Insert` / `C`) to toggle and tune each assist:

### Aim
- **Aimbot** — an AI target selector picks the best bot in your field of view
  and steers your aim onto it. Tunable:
  - *FOV cone* — how wide an angle it will lock within.
  - *Smoothing* — 100% snaps instantly; lower values glide the aim over
    several frames (the "legit-looking" setting real cheats use to hide).
  - *Target priority* — **Smart (AI threat)**, closest-to-crosshair, nearest,
    or lowest-HP. The smart mode scores each bot by distance, whether it can
    see and is facing you, and how close it is to death.
  - *Lead prediction* — solves the bullet-intercept equation so shots lead
    moving targets.
  - *Ignore targets behind walls* — respect line of sight, or not.
- **Triggerbot** — auto-fires the instant a valid target crosses your crosshair.
- **No spread** — removes weapon inaccuracy.

### Vision
- **ESP / Wallhack** — draws boxes, health bars, names and distances on every
  bot *through walls*, with optional snaplines and visibility colouring.
- **Radar** — a top-down minimap of every actor, the walls, and the storm.

### Sandbox toys
- **Godmode**, **Infinite ammo**, and a **Speed hack** for experimenting with
  bot behaviour without dying.

## How it fits together

```
index.html      – page shell, HUD, cheat menu, radar canvas
css/style.css   – all styling
js/game.js      – the game: world, AI bots, physics, line-of-sight, storm,
                  rendering. Exposes a read/helper API + an "intent" object.
js/cheats.js    – reads the world through that API and injects aim/fire intent,
                  plus draws ESP/radar overlays. This is the interesting part.
js/main.js      – input handling, the main loop, and UI wiring.
```

The design deliberately mirrors how a real external cheat hooks a game: the
cheat module never mutates game internals directly — it *reads* published state
(positions, velocities, health, line-of-sight) and writes an **intent** that the
game applies (aim angle, fire, no-spread, etc.). That separation is what makes
the aim/vision logic in `js/cheats.js` a clean, readable reference for how these
techniques are built.

## Why this is fine to build

Cheating in a live multiplayer game harms real people and breaks anti-cheat
rules. None of that applies here: this is a single self-contained page where the
"victims" are AI bots you spawned. It's a game-dev and game-AI exercise — build
a shooter, then build the aim/vision AI that plays against it.
