/* ============================================================================
 * game.js — self-contained top-down battle-royale sandbox
 * ----------------------------------------------------------------------------
 * A Fortnite-inspired arena. The player fights AI bots inside a walled map
 * with a shrinking storm. Everything runs locally in the browser; there is no
 * network, no server and no real opponents. The `Game` global exposes state
 * and helpers so the cheat module (cheats.js) can read the world and inject
 * aim / fire intent, exactly the way a real external cheat would hook a game.
 * ==========================================================================*/

const Game = (() => {
  "use strict";

  // ---- tunables ----------------------------------------------------------
  const WORLD = { w: 2600, h: 2600 };
  const PLAYER = {
    radius: 15,
    speed: 210,          // px/s
    sprint: 320,
    maxHp: 100,
    fireDelay: 0.11,     // s between shots
    magazine: 30,
    reloadTime: 1.4,
    bulletSpeed: 900,
    bulletDamage: 18,
    spread: 0.05,        // radians of base inaccuracy
    dashSpeed: 720,
    dashTime: 0.16,
    dashCooldown: 1.1,
  };
  const BOT = {
    radius: 15,
    speed: 130,
    maxHp: 100,
    fireDelay: 0.5,
    bulletSpeed: 560,
    bulletDamage: 8,
    viewRange: 620,
    spread: 0.11,
    wanderChange: 2.2,
  };

  // ---- runtime state -----------------------------------------------------
  const state = {
    running: false,
    paused: false,
    time: 0,
    player: null,
    bots: [],
    bullets: [],
    walls: [],
    pickups: [],
    particles: [],
    storm: null,
    camera: { x: 0, y: 0 },
    kills: 0,
    startAlive: 0,
    over: false,
    won: false,
  };

  // cheat "intent" the main loop applies each frame (filled by cheats.js)
  const intent = { aimAngle: null, forceFire: false, noRecoil: false, godmode: false, speed: 1, infiniteAmmo: false };

  let canvas, ctx;
  const input = { up: false, down: false, left: false, right: false, sprint: false,
                  mouseX: 0, mouseY: 0, firing: false, wantDash: false };

  // ---- math / geometry helpers ------------------------------------------
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const angleTo = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);

  // shortest signed angular difference b - a, in (-PI, PI]
  function angleDiff(a, b) {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  // segment (x1,y1)->(x2,y2) intersects axis-aligned rect?
  function segIntersectsRect(x1, y1, x2, y2, r) {
    if (pointInRect(x1, y1, r) || pointInRect(x2, y2, r)) return true;
    return (
      segSeg(x1, y1, x2, y2, r.x, r.y, r.x + r.w, r.y) ||
      segSeg(x1, y1, x2, y2, r.x + r.w, r.y, r.x + r.w, r.y + r.h) ||
      segSeg(x1, y1, x2, y2, r.x + r.w, r.y + r.h, r.x, r.y + r.h) ||
      segSeg(x1, y1, x2, y2, r.x, r.y + r.h, r.x, r.y)
    );
  }
  function pointInRect(x, y, r) {
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }
  function segSeg(x1, y1, x2, y2, x3, y3, x4, y4) {
    const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
    if (d === 0) return false;
    const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
    const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1;
  }

  // is there a clear line of sight between two entities (no wall blocks)?
  function lineOfSight(a, b) {
    for (const w of state.walls) {
      if (segIntersectsRect(a.x, a.y, b.x, b.y, w)) return false;
    }
    return true;
  }

  function worldToScreen(x, y) {
    return { x: x - state.camera.x, y: y - state.camera.y };
  }
  function screenToWorld(x, y) {
    return { x: x + state.camera.x, y: y + state.camera.y };
  }

  // ---- world generation --------------------------------------------------
  function makeWalls() {
    const walls = [];
    // outer boundary
    const t = 40;
    walls.push({ x: 0, y: 0, w: WORLD.w, h: t });
    walls.push({ x: 0, y: WORLD.h - t, w: WORLD.w, h: t });
    walls.push({ x: 0, y: 0, w: t, h: WORLD.h });
    walls.push({ x: WORLD.w - t, y: 0, w: t, h: WORLD.h });

    // scattered "buildings" — clusters of blocks that create cover & sightlines
    const blocks = [
      [380, 360, 260, 60], [380, 360, 60, 300], [560, 560, 260, 60],
      [1500, 300, 60, 340], [1500, 300, 360, 60], [1800, 560, 60, 300],
      [900, 1000, 320, 60], [900, 1000, 60, 320], [1180, 1260, 320, 60],
      [1900, 1400, 60, 360], [1700, 1720, 320, 60], [1960, 1400, 300, 60],
      [500, 1700, 60, 360], [500, 1700, 340, 60], [780, 2000, 60, 300],
      [2050, 900, 60, 380], [1250, 1900, 340, 60], [1250, 1900, 60, 300],
      [300, 1150, 260, 60], [2200, 1900, 60, 340],
    ];
    for (const [x, y, w, h] of blocks) walls.push({ x, y, w, h });
    return walls;
  }

  function spawnClearOf(radius) {
    // find a spot not overlapping walls
    for (let i = 0; i < 300; i++) {
      const x = rand(120, WORLD.w - 120);
      const y = rand(120, WORLD.h - 120);
      let ok = true;
      for (const w of state.walls) {
        if (
          x + radius > w.x - 6 && x - radius < w.x + w.w + 6 &&
          y + radius > w.y - 6 && y - radius < w.y + w.h + 6
        ) { ok = false; break; }
      }
      if (ok) return { x, y };
    }
    return { x: WORLD.w / 2, y: WORLD.h / 2 };
  }

  const BOT_NAMES = ["Ripsaw", "Vex", "Nova", "Krypt", "Blaze", "Echo", "Sable",
    "Onyx", "Talon", "Wraith", "Cipher", "Rogue", "Ghost", "Fury", "Zephyr", "Havoc"];

  function makeBot(i) {
    const p = spawnClearOf(BOT.radius);
    return {
      id: "bot" + i,
      kind: "bot",
      name: BOT_NAMES[i % BOT_NAMES.length],
      x: p.x, y: p.y,
      vx: 0, vy: 0,
      radius: BOT.radius,
      hp: BOT.maxHp,
      maxHp: BOT.maxHp,
      angle: rand(0, Math.PI * 2),
      wander: rand(0, Math.PI * 2),
      wanderT: 0,
      fireCd: rand(0, BOT.fireDelay),
      alive: true,
      hue: (i * 47) % 360,
      state: "wander",
    };
  }

  function reset(botCount = 24) {
    state.walls = makeWalls();
    state.bullets = [];
    state.particles = [];
    state.pickups = [];
    state.time = 0;
    state.kills = 0;
    state.over = false;
    state.won = false;

    const ps = spawnClearOf(PLAYER.radius);
    state.player = {
      id: "player", kind: "player",
      x: ps.x, y: ps.y, vx: 0, vy: 0,
      radius: PLAYER.radius,
      hp: PLAYER.maxHp, maxHp: PLAYER.maxHp,
      angle: 0,
      ammo: PLAYER.magazine,
      reloading: false,
      reloadT: 0,
      fireCd: 0,
      dashCd: 0,
      dashT: 0,
      dashAngle: 0,
      alive: true,
    };

    state.bots = [];
    for (let i = 0; i < botCount; i++) state.bots.push(makeBot(i));
    state.startAlive = botCount + 1;

    state.storm = {
      cx: WORLD.w / 2, cy: WORLD.h / 2,
      radius: Math.hypot(WORLD.w, WORLD.h) / 2,
      targetRadius: Math.hypot(WORLD.w, WORLD.h) / 2,
      shrinkAt: 8,        // seconds before it starts closing
      shrinkRate: 26,     // px/s
      minRadius: 240,
      damage: 6,          // hp/s outside
    };

    state.camera.x = state.player.x - canvas.width / 2;
    state.camera.y = state.player.y - canvas.height / 2;
  }

  // ---- collision (circle vs walls) --------------------------------------
  function resolveWalls(ent) {
    for (const w of state.walls) {
      const nx = clamp(ent.x, w.x, w.x + w.w);
      const ny = clamp(ent.y, w.y, w.y + w.h);
      const dx = ent.x - nx;
      const dy = ent.y - ny;
      const d2 = dx * dx + dy * dy;
      if (d2 < ent.radius * ent.radius) {
        const d = Math.sqrt(d2) || 0.0001;
        const push = ent.radius - d;
        ent.x += (dx / d) * push;
        ent.y += (dy / d) * push;
      }
    }
    ent.x = clamp(ent.x, ent.radius, WORLD.w - ent.radius);
    ent.y = clamp(ent.y, ent.radius, WORLD.h - ent.radius);
  }

  // ---- combat ------------------------------------------------------------
  function fireBullet(owner, angle, cfg, ownerTag) {
    state.bullets.push({
      x: owner.x + Math.cos(angle) * (owner.radius + 4),
      y: owner.y + Math.sin(angle) * (owner.radius + 4),
      vx: Math.cos(angle) * cfg.bulletSpeed,
      vy: Math.sin(angle) * cfg.bulletSpeed,
      damage: cfg.bulletDamage,
      life: 1.4,
      owner: ownerTag,
    });
    muzzle(owner, angle, ownerTag);
  }

  function muzzle(owner, angle, tag) {
    for (let i = 0; i < 4; i++) {
      state.particles.push({
        x: owner.x + Math.cos(angle) * (owner.radius + 6),
        y: owner.y + Math.sin(angle) * (owner.radius + 6),
        vx: Math.cos(angle + rand(-0.4, 0.4)) * rand(60, 200),
        vy: Math.sin(angle + rand(-0.4, 0.4)) * rand(60, 200),
        life: rand(0.1, 0.25), maxLife: 0.25,
        color: tag === "player" ? "#8fe4ff" : "#ffb04a",
        r: rand(1, 2.5),
      });
    }
  }

  function burst(x, y, color, n = 14) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, Math.PI * 2);
      const s = rand(40, 260);
      state.particles.push({
        x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: rand(0.25, 0.6), maxLife: 0.6, color, r: rand(1.5, 3.5),
      });
    }
  }

  function playerShoot() {
    const p = state.player;
    if (p.reloading || p.fireCd > 0) return;
    if (p.ammo <= 0 && !intent.infiniteAmmo) { startReload(); return; }
    const spread = intent.noRecoil ? 0 : PLAYER.spread;
    const a = p.angle + rand(-spread, spread);
    fireBullet(p, a, PLAYER, "player");
    p.fireCd = PLAYER.fireDelay;
    if (!intent.infiniteAmmo) p.ammo--;
  }

  function startReload() {
    const p = state.player;
    if (p.reloading || p.ammo === PLAYER.magazine) return;
    p.reloading = true;
    p.reloadT = PLAYER.reloadTime;
  }

  function startDash() {
    const p = state.player;
    if (p.dashCd > 0 || p.dashT > 0) return;
    const moving = input.up || input.down || input.left || input.right;
    p.dashAngle = moving ? Math.atan2(
      (input.down ? 1 : 0) - (input.up ? 1 : 0),
      (input.right ? 1 : 0) - (input.left ? 1 : 0)
    ) : p.angle;
    p.dashT = PLAYER.dashTime;
    p.dashCd = PLAYER.dashCooldown;
    burst(p.x, p.y, "#8a5cff", 8);
  }

  // ---- AI ----------------------------------------------------------------
  function updateBot(b, dt) {
    if (!b.alive) return;
    const p = state.player;
    const dPlayer = dist(b, p);
    const canSee = p.alive && dPlayer < BOT.viewRange && lineOfSight(b, p);

    if (canSee) {
      b.state = "engage";
      b.angle = angleTo(b, p) + rand(-BOT.spread, BOT.spread);
      // strafe: keep some distance, orbit a little
      const desired = 260;
      const toP = angleTo(b, p);
      let moveA = toP;
      if (dPlayer < desired - 60) moveA = toP + Math.PI;          // back off
      else if (dPlayer > desired + 60) moveA = toP;               // close in
      else moveA = toP + (Math.PI / 2) * (b.hue % 2 ? 1 : -1);    // strafe
      b.vx = Math.cos(moveA) * BOT.speed;
      b.vy = Math.sin(moveA) * BOT.speed;
      // shoot
      b.fireCd -= dt;
      if (b.fireCd <= 0) {
        fireBullet(b, angleTo(b, p) + rand(-BOT.spread, BOT.spread), BOT, "bot");
        b.fireCd = BOT.fireDelay + rand(-0.1, 0.25);
      }
    } else {
      b.state = "wander";
      b.wanderT -= dt;
      if (b.wanderT <= 0) {
        b.wander = rand(0, Math.PI * 2);
        b.wanderT = rand(1, BOT.wanderChange);
      }
      // drift toward storm center if outside, else wander
      const dStorm = Math.hypot(b.x - state.storm.cx, b.y - state.storm.cy);
      if (dStorm > state.storm.radius - 80) {
        b.wander = Math.atan2(state.storm.cy - b.y, state.storm.cx - b.x);
      }
      b.vx = Math.cos(b.wander) * BOT.speed * 0.6;
      b.vy = Math.sin(b.wander) * BOT.speed * 0.6;
      b.angle = Math.atan2(b.vy, b.vx);
    }

    b.x += b.vx * dt;
    b.y += b.vy * dt;
    resolveWalls(b);

    // storm damage
    const dStorm = Math.hypot(b.x - state.storm.cx, b.y - state.storm.cy);
    if (dStorm > state.storm.radius) b.hp -= state.storm.damage * dt;
    if (b.hp <= 0) killBot(b);
  }

  function killBot(b, byPlayer = false) {
    if (!b.alive) return;
    b.alive = false;
    burst(b.x, b.y, `hsl(${b.hue},80%,60%)`, 22);
    if (byPlayer) state.kills++;
    // small chance to drop a health pickup
    if (Math.random() < 0.5) {
      state.pickups.push({ x: b.x, y: b.y, r: 11, kind: "hp", amount: 25, bob: rand(0, 6.28) });
    }
  }

  // ---- update loop -------------------------------------------------------
  function update(dt) {
    if (!state.running || state.paused || state.over) return;
    state.time += dt;
    const p = state.player;

    // ---- storm shrink ----
    const st = state.storm;
    if (state.time > st.shrinkAt && st.radius > st.minRadius) {
      st.radius = Math.max(st.minRadius, st.radius - st.shrinkRate * dt);
    }

    // ---- player movement ----
    if (p.alive) {
      if (p.dashT > 0) {
        p.dashT -= dt;
        p.x += Math.cos(p.dashAngle) * PLAYER.dashSpeed * dt;
        p.y += Math.sin(p.dashAngle) * PLAYER.dashSpeed * dt;
      } else {
        let mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        let my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
        const len = Math.hypot(mx, my) || 1;
        const spd = (input.sprint ? PLAYER.sprint : PLAYER.speed) * intent.speed;
        p.x += (mx / len) * spd * dt;
        p.y += (my / len) * spd * dt;
      }
      if (p.dashCd > 0) p.dashCd -= dt;
      resolveWalls(p);

      // aim: cheat override or mouse
      if (intent.aimAngle !== null) {
        p.angle = intent.aimAngle;
      } else {
        const world = screenToWorld(input.mouseX, input.mouseY);
        p.angle = angleTo(p, world);
      }

      // reload
      if (p.reloading) {
        p.reloadT -= dt;
        if (p.reloadT <= 0) { p.reloading = false; p.ammo = PLAYER.magazine; }
      }
      if (p.fireCd > 0) p.fireCd -= dt;

      // firing (mouse held or triggerbot)
      if ((input.firing || intent.forceFire) && !state.over) playerShoot();

      if (input.wantDash) { startDash(); input.wantDash = false; }

      // storm damage
      const dStorm = Math.hypot(p.x - st.cx, p.y - st.cy);
      if (dStorm > st.radius && !intent.godmode) p.hp -= st.damage * dt;

      if (p.hp <= 0) { p.hp = 0; p.alive = false; state.over = true; state.won = false; }
    }

    // ---- bots ----
    for (const b of state.bots) updateBot(b, dt);

    // ---- bullets ----
    for (const bl of state.bullets) {
      bl.x += bl.vx * dt;
      bl.y += bl.vy * dt;
      bl.life -= dt;
      if (bl.life <= 0) { bl.dead = true; continue; }
      // walls
      for (const w of state.walls) {
        if (pointInRect(bl.x, bl.y, w)) { bl.dead = true; burst(bl.x, bl.y, "#5a6bbf", 5); break; }
      }
      if (bl.dead) continue;
      // hits
      if (bl.owner === "player") {
        for (const b of state.bots) {
          if (b.alive && dist(bl, b) < b.radius) {
            b.hp -= bl.damage; bl.dead = true;
            burst(bl.x, bl.y, `hsl(${b.hue},80%,60%)`, 6);
            if (b.hp <= 0) killBot(b, true);
            break;
          }
        }
      } else {
        if (p.alive && dist(bl, p) < p.radius) {
          if (!intent.godmode) p.hp -= bl.damage;
          bl.dead = true;
          burst(bl.x, bl.y, "#8fe4ff", 6);
          if (p.hp <= 0 && !intent.godmode) { p.hp = 0; p.alive = false; state.over = true; }
        }
      }
    }
    state.bullets = state.bullets.filter(b => !b.dead);

    // ---- pickups ----
    for (const pk of state.pickups) {
      pk.bob += dt * 3;
      if (p.alive && dist(pk, p) < p.radius + pk.r) {
        p.hp = Math.min(p.maxHp, p.hp + pk.amount);
        pk.taken = true;
        burst(pk.x, pk.y, "#37e39b", 12);
      }
    }
    state.pickups = state.pickups.filter(pk => !pk.taken);

    // ---- particles ----
    for (const pt of state.particles) {
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vx *= 0.92; pt.vy *= 0.92;
      pt.life -= dt;
    }
    state.particles = state.particles.filter(pt => pt.life > 0);

    // ---- win check ----
    const aliveBots = state.bots.filter(b => b.alive).length;
    if (aliveBots === 0 && p.alive && !state.over) { state.over = true; state.won = true; }

    // ---- camera ----
    const cx = clamp(p.x - canvas.width / 2, 0, WORLD.w - canvas.width);
    const cy = clamp(p.y - canvas.height / 2, 0, WORLD.h - canvas.height);
    state.camera.x += (cx - state.camera.x) * Math.min(1, dt * 8);
    state.camera.y += (cy - state.camera.y) * Math.min(1, dt * 8);
  }

  // ---- rendering ---------------------------------------------------------
  function render() {
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = "#0a0e1c";
    ctx.fillRect(0, 0, w, h);

    // grid floor
    ctx.save();
    ctx.strokeStyle = "rgba(90,110,190,0.10)";
    ctx.lineWidth = 1;
    const grid = 80;
    const ox = -state.camera.x % grid;
    const oy = -state.camera.y % grid;
    ctx.beginPath();
    for (let x = ox; x < w; x += grid) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = oy; y < h; y += grid) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    ctx.restore();

    // walls
    for (const wl of state.walls) {
      const s = worldToScreen(wl.x, wl.y);
      if (s.x + wl.w < -40 || s.x > w + 40 || s.y + wl.h < -40 || s.y > h + 40) continue;
      ctx.fillStyle = "#1a2246";
      ctx.strokeStyle = "#3a4a8f";
      ctx.lineWidth = 2;
      roundRect(s.x, s.y, wl.w, wl.h, 4);
      ctx.fill(); ctx.stroke();
    }

    // pickups
    for (const pk of state.pickups) {
      const s = worldToScreen(pk.x, pk.y);
      const bob = Math.sin(pk.bob) * 3;
      ctx.save();
      ctx.translate(s.x, s.y + bob);
      ctx.fillStyle = "#37e39b";
      ctx.shadowColor = "#37e39b"; ctx.shadowBlur = 12;
      roundRect(-pk.r, -pk.r, pk.r * 2, pk.r * 2, 4); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#0a1a12";
      ctx.fillRect(-2, -6, 4, 12); ctx.fillRect(-6, -2, 12, 4);
      ctx.restore();
    }

    // bots
    for (const b of state.bots) {
      if (!b.alive) continue;
      const s = worldToScreen(b.x, b.y);
      if (s.x < -40 || s.x > w + 40 || s.y < -40 || s.y > h + 40) continue;
      drawActor(s.x, s.y, b.radius, b.angle, `hsl(${b.hue},70%,55%)`, `hsl(${b.hue},70%,40%)`);
      // hp bar
      const hpw = 34;
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(s.x - hpw / 2, s.y - b.radius - 14, hpw, 5);
      ctx.fillStyle = b.hp > 40 ? "#ff5470" : "#ffcf4a";
      ctx.fillRect(s.x - hpw / 2, s.y - b.radius - 14, hpw * (b.hp / b.maxHp), 5);
    }

    // player
    const p = state.player;
    if (p && p.alive) {
      const s = worldToScreen(p.x, p.y);
      drawActor(s.x, s.y, p.radius, p.angle, "#35d0ff", "#1c7fb8");
      // aim line
      ctx.strokeStyle = "rgba(53,208,255,0.35)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(p.angle) * 60, s.y + Math.sin(p.angle) * 60);
      ctx.stroke();
    }

    // bullets
    for (const bl of state.bullets) {
      const s = worldToScreen(bl.x, bl.y);
      ctx.fillStyle = bl.owner === "player" ? "#8fe4ff" : "#ffb04a";
      ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 8;
      ctx.beginPath(); ctx.arc(s.x, s.y, 3, 0, Math.PI * 2); ctx.fill();
      ctx.shadowBlur = 0;
    }

    // particles
    for (const pt of state.particles) {
      const s = worldToScreen(pt.x, pt.y);
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(s.x, s.y, pt.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // storm ring (draw darkened area outside the safe circle)
    if (state.storm) drawStorm();

    // let cheats draw their overlays (ESP etc.) on top of the world
    if (window.Cheats && Cheats.render) Cheats.render(ctx, api);
  }

  function drawStorm() {
    const st = state.storm;
    const c = worldToScreen(st.cx, st.cy);
    ctx.save();
    // fill whole screen with storm tint, then punch a hole for the safe zone
    ctx.fillStyle = "rgba(120,60,220,0.16)";
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.arc(c.x, c.y, st.radius, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    // ring
    ctx.strokeStyle = "rgba(180,120,255,0.8)";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(c.x, c.y, st.radius, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  function drawActor(x, y, r, angle, fill, stroke) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    // body
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // gun barrel
    ctx.fillStyle = stroke;
    ctx.fillRect(r - 2, -3, r + 8, 6);
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---- public API --------------------------------------------------------
  function attach(canvasEl) {
    canvas = canvasEl;
    ctx = canvas.getContext("2d");
    resize();
    window.addEventListener("resize", resize);
  }
  function resize() {
    if (!canvas) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }

  function start(botCount) {
    reset(botCount);
    state.running = true;
    state.paused = false;
  }

  // object handed to cheats.js: read-only-ish view + geometry helpers + intent
  const api = {
    state,
    intent,
    input,
    config: { PLAYER, BOT, WORLD },
    dist, angleTo, angleDiff, lineOfSight, worldToScreen, screenToWorld, clamp,
    get ctx() { return ctx; },
    get canvas() { return canvas; },
    aliveBots: () => state.bots.filter(b => b.alive),
  };

  return {
    attach, start, reset, update, render,
    state, intent, input, api,
    config: { PLAYER, BOT, WORLD },
    isRunning: () => state.running && !state.paused && !state.over,
    setPaused: (v) => { state.paused = v; },
  };
})();

window.Game = Game;
