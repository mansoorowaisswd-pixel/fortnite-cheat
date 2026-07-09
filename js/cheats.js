/* ============================================================================
 * cheats.js — the "AI cheat suite" for the sandbox
 * ----------------------------------------------------------------------------
 * This module reads the game world through the read/helper API that game.js
 * exposes and injects aim + fire intent back into it. It demonstrates, on a
 * game you own and run locally, the exact techniques real external cheats use:
 *
 *   • Aimbot         – AI target selection + intercept prediction + smoothing
 *   • Triggerbot     – auto-fire when a valid target is under the crosshair
 *   • ESP / Wallhack – draw enemies, health, names & snaplines through walls
 *   • Radar          – top-down minimap of every actor
 *   • No-spread      – remove weapon inaccuracy
 *   • Sandbox toys   – godmode / infinite ammo / speed for experimenting
 *
 * Nothing here reaches outside the page. It only ever manipulates the local
 * AI bots defined in game.js.
 * ==========================================================================*/

const Cheats = (() => {
  "use strict";

  // ---- config schema (drives both behaviour and the menu UI) -------------
  const SCHEMA = [
    {
      title: "Aim",
      items: [
        {
          key: "aimbot", name: "Aimbot", default: false,
          desc: "AI picks the best target and steers your aim onto it.",
          params: [
            { key: "fov", label: "FOV cone", type: "range", min: 5, max: 180, step: 5, default: 70, fmt: v => v + "°" },
            { key: "smooth", label: "Smoothing", type: "range", min: 1, max: 100, step: 1, default: 35, fmt: v => v + "%" },
            {
              key: "priority", label: "Target priority", type: "select", default: "smart",
              options: [
                ["smart", "Smart (AI threat)"],
                ["crosshair", "Closest to crosshair"],
                ["distance", "Nearest"],
                ["health", "Lowest HP"],
              ],
            },
            { key: "predict", label: "Lead prediction", type: "toggle", default: true },
            { key: "visibleOnly", label: "Ignore targets behind walls", type: "toggle", default: true },
          ],
        },
        {
          key: "triggerbot", name: "Triggerbot", default: false,
          desc: "Fires automatically the instant a valid target crosses your crosshair.",
          params: [
            { key: "trigFov", label: "Trigger window", type: "range", min: 1, max: 30, step: 1, default: 7, fmt: v => v + "°" },
          ],
        },
        {
          key: "nospread", name: "No spread", default: false,
          desc: "Removes weapon inaccuracy — every shot lands exactly on your aim.",
        },
      ],
    },
    {
      title: "Vision",
      items: [
        {
          key: "esp", name: "ESP / Wallhack", default: false,
          desc: "See every enemy through walls with boxes, HP and distance.",
          params: [
            { key: "espBox", label: "Boxes", type: "toggle", default: true },
            { key: "espHp", label: "Health bars", type: "toggle", default: true },
            { key: "espName", label: "Names & distance", type: "toggle", default: true },
            { key: "espLine", label: "Snaplines", type: "toggle", default: false },
            { key: "espVis", label: "Colour by visibility", type: "toggle", default: true },
          ],
        },
        {
          key: "radar", name: "Radar", default: false,
          desc: "Top-down minimap showing every actor and the storm.",
        },
      ],
    },
    {
      title: "Sandbox toys",
      items: [
        { key: "godmode", name: "Godmode", default: false, desc: "You take no damage. Handy for studying bot behaviour." },
        { key: "infammo", name: "Infinite ammo", default: false, desc: "Never run dry, never reload." },
        {
          key: "speed", name: "Speed hack", default: false,
          desc: "Move faster than normal.",
          params: [{ key: "speedMul", label: "Multiplier", type: "range", min: 10, max: 40, step: 1, default: 18, fmt: v => (v / 10).toFixed(1) + "×" }],
        },
      ],
    },
  ];

  // flat config store with defaults
  const C = {};
  for (const g of SCHEMA) for (const it of g.items) {
    C[it.key] = it.default;
    if (it.params) for (const p of it.params) C[p.key] = p.default;
  }

  let menuEl, bodyEl, cheatCountEl, radarCanvas, radarCtx, toastEl;

  // ---- target selection --------------------------------------------------
  // Solve the intercept time so a bullet fired now meets a moving target.
  // Returns the predicted point, or the current point if no solution.
  function predictIntercept(shooter, target, bulletSpeed) {
    const vx = target.vx || 0, vy = target.vy || 0;
    const dx = target.x - shooter.x, dy = target.y - shooter.y;
    const a = vx * vx + vy * vy - bulletSpeed * bulletSpeed;
    const b = 2 * (dx * vx + dy * vy);
    const c = dx * dx + dy * dy;
    let t = 0;
    if (Math.abs(a) < 1e-6) {
      if (Math.abs(b) > 1e-6) t = -c / b;
    } else {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t1 = (-b - sq) / (2 * a);
        const t2 = (-b + sq) / (2 * a);
        t = Math.min(...[t1, t2].filter(v => v > 0), Infinity);
        if (!isFinite(t)) t = 0;
      }
    }
    t = Math.max(0, Math.min(t, 1.2));
    return { x: target.x + vx * t, y: target.y + vy * t };
  }

  function pickTarget(api) {
    const { state, dist, angleTo, angleDiff, lineOfSight } = api;
    const p = state.player;
    const bots = api.aliveBots();
    if (!bots.length || !p.alive) return null;

    const fovRad = (C.fov * Math.PI / 180) / 2;
    let best = null, bestScore = Infinity;

    for (const b of bots) {
      const visible = lineOfSight(p, b);
      if (C.visibleOnly && !visible) continue;

      const d = dist(p, b);
      const aim = angleTo(p, b);
      const off = Math.abs(angleDiff(p.angle, aim));      // angle away from current aim
      if (off > fovRad) continue;                          // outside FOV cone

      let score;
      switch (C.priority) {
        case "distance":  score = d; break;
        case "health":    score = b.hp * 4 + d * 0.05; break;
        case "crosshair": score = off; break;
        case "smart":
        default: {
          // AI "threat" heuristic: prefer close targets that can see & are
          // aiming at you, plus a nudge toward low-HP easy finishes.
          const sees = (b.state === "engage") ? 1 : 0;
          const facing = 1 - Math.min(1, Math.abs(angleDiff(b.angle, angleTo(b, p))) / Math.PI);
          const threat = sees * (0.6 + 0.4 * facing);
          score = d * 0.05 + off * 40 - threat * 120 + b.hp * 0.6;
          if (!visible) score += 300;                      // deprioritise occluded
          break;
        }
      }
      if (score < bestScore) { bestScore = score; best = b; }
    }
    return best;
  }

  // ---- per-frame update (called by main loop) ----------------------------
  function update(api, dt) {
    const { state, intent, angleTo, angleDiff, dist, lineOfSight } = api;
    const p = state.player;

    // sandbox toys map straight onto intent
    intent.godmode = C.godmode;
    intent.infiniteAmmo = C.infammo;
    intent.noRecoil = C.nospread;
    intent.speed = C.speed ? C.speedMul / 10 : 1;

    // reset aim/fire intent each frame; only set when a cheat wants control
    intent.aimAngle = null;
    intent.forceFire = false;

    if (!p || !p.alive || !api.state.running) return;

    let target = null;
    if (C.aimbot) {
      target = pickTarget(api);
      if (target) {
        const point = C.predict
          ? predictIntercept(p, target, api.config.PLAYER.bulletSpeed)
          : target;
        const desired = angleTo(p, point);
        // frame-rate independent smoothing: 100% = instant snap
        const s = C.smooth / 100;
        const k = 1 - Math.pow(1 - s, Math.max(dt, 0.0001) * 60);
        intent.aimAngle = p.angle + angleDiff(p.angle, desired) * k;
      }
    }

    if (C.triggerbot) {
      // find any target under the (current) crosshair with clear LOS
      const win = (C.trigFov * Math.PI / 180) / 2;
      for (const b of api.aliveBots()) {
        if (!lineOfSight(p, b)) continue;
        const off = Math.abs(angleDiff(p.angle, angleTo(p, b)));
        // account for target radius at range so we fire when the body is covered
        const angularRadius = Math.atan2(b.radius, Math.max(1, dist(p, b)));
        if (off <= win + angularRadius) { intent.forceFire = true; break; }
      }
    }

    updateRadar(api);
  }

  // ---- ESP overlay (drawn on the game canvas) ----------------------------
  function render(ctx, api) {
    const { state, worldToScreen, dist, lineOfSight } = api;
    const p = state.player;
    if (!p) return;

    if (C.esp) {
      for (const b of api.aliveBots()) {
        const s = worldToScreen(b.x, b.y);
        const visible = lineOfSight(p, b);
        const col = C.espVis ? (visible ? "#ff5470" : "#ffcf4a") : "#ff5470";
        const boxH = b.radius * 3.0, boxW = b.radius * 2.2;
        const left = s.x - boxW / 2, top = s.y - boxH * 0.62;

        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = col;
        ctx.globalAlpha = visible ? 1 : 0.7;

        if (C.espLine) {
          ctx.beginPath();
          ctx.moveTo(api.canvas.width / 2, api.canvas.height);
          ctx.lineTo(s.x, s.y);
          ctx.globalAlpha = 0.35;
          ctx.stroke();
          ctx.globalAlpha = visible ? 1 : 0.7;
        }

        if (C.espBox) {
          ctx.strokeRect(left, top, boxW, boxH);
        }
        if (C.espHp) {
          const hpH = boxH * (b.hp / b.maxHp);
          ctx.fillStyle = "rgba(0,0,0,0.6)";
          ctx.fillRect(left - 6, top, 3, boxH);
          ctx.fillStyle = b.hp > 40 ? "#37e39b" : "#ffcf4a";
          ctx.fillRect(left - 6, top + (boxH - hpH), 3, hpH);
        }
        if (C.espName) {
          ctx.fillStyle = col;
          ctx.font = "11px 'Segoe UI', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(b.name, s.x, top - 6);
          ctx.globalAlpha = 0.8;
          ctx.fillStyle = "#cfd6ff";
          ctx.fillText(Math.round(dist(p, b)) + "m", s.x, top + boxH + 13);
        }
        ctx.restore();
      }
    }

    // draw the aimbot FOV cone + lock indicator when aimbot is on
    if (C.aimbot && p.alive) {
      const s = worldToScreen(p.x, p.y);
      const fovRad = (C.fov * Math.PI / 180) / 2;
      ctx.save();
      ctx.strokeStyle = "rgba(53,208,255,0.25)";
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(p.angle - fovRad) * 220, s.y + Math.sin(p.angle - fovRad) * 220);
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x + Math.cos(p.angle + fovRad) * 220, s.y + Math.sin(p.angle + fovRad) * 220);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---- radar minimap -----------------------------------------------------
  function updateRadar(api) {
    if (!radarCtx) return;
    radarCanvas.classList.toggle("on", !!C.radar);
    if (!C.radar) return;

    const { state, lineOfSight } = api;
    const W = api.config.WORLD;
    const size = radarCanvas.width;
    const sx = size / W.w, sy = size / W.h;

    radarCtx.clearRect(0, 0, size, size);
    radarCtx.fillStyle = "rgba(10,14,28,0.6)";
    radarCtx.fillRect(0, 0, size, size);

    // walls
    radarCtx.fillStyle = "rgba(90,110,190,0.35)";
    for (const w of state.walls) radarCtx.fillRect(w.x * sx, w.y * sy, w.w * sx, w.h * sy);

    // storm
    radarCtx.strokeStyle = "rgba(180,120,255,0.8)";
    radarCtx.lineWidth = 1.5;
    radarCtx.beginPath();
    radarCtx.arc(state.storm.cx * sx, state.storm.cy * sy, state.storm.radius * sx, 0, Math.PI * 2);
    radarCtx.stroke();

    // bots
    const p = state.player;
    for (const b of api.aliveBots()) {
      radarCtx.fillStyle = lineOfSight(p, b) ? "#ff5470" : "#ffcf4a";
      radarCtx.beginPath();
      radarCtx.arc(b.x * sx, b.y * sy, 2.6, 0, Math.PI * 2);
      radarCtx.fill();
    }
    // player
    if (p && p.alive) {
      radarCtx.fillStyle = "#35d0ff";
      radarCtx.beginPath();
      radarCtx.arc(p.x * sx, p.y * sy, 3.2, 0, Math.PI * 2);
      radarCtx.fill();
      radarCtx.strokeStyle = "#8fe4ff";
      radarCtx.beginPath();
      radarCtx.moveTo(p.x * sx, p.y * sy);
      radarCtx.lineTo((p.x + Math.cos(p.angle) * 120) * sx, (p.y + Math.sin(p.angle) * 120) * sy);
      radarCtx.stroke();
    }
  }

  // ---- menu UI -----------------------------------------------------------
  function buildMenu() {
    bodyEl.innerHTML = "";
    for (const group of SCHEMA) {
      const g = document.createElement("div");
      g.className = "cheat-group";
      g.innerHTML = `<div class="group-title">${group.title}</div>`;
      for (const it of group.items) g.appendChild(buildItem(it));
      bodyEl.appendChild(g);
    }
    updateCheatCount();
  }

  function buildItem(it) {
    const wrap = document.createElement("div");
    wrap.className = "cheat-item" + (C[it.key] ? " active" : "");

    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `
      <div>
        <div class="name">${it.name}</div>
        <div class="desc">${it.desc}</div>
      </div>`;
    const sw = document.createElement("label");
    sw.className = "switch";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = C[it.key];
    cb.addEventListener("change", () => {
      C[it.key] = cb.checked;
      wrap.classList.toggle("active", cb.checked);
      updateCheatCount();
      toast(`${it.name} ${cb.checked ? "ON" : "OFF"}`);
    });
    sw.appendChild(cb);
    sw.appendChild(Object.assign(document.createElement("span"), { className: "slider" }));
    row.appendChild(sw);
    wrap.appendChild(row);

    if (it.params) {
      const pw = document.createElement("div");
      pw.className = "range-wrap";
      for (const prm of it.params) pw.appendChild(buildParam(prm));
      wrap.appendChild(pw);
    }
    return wrap;
  }

  function buildParam(prm) {
    const box = document.createElement("div");
    box.style.marginTop = "8px";
    if (prm.type === "range") {
      const lab = document.createElement("label");
      lab.innerHTML = `<span>${prm.label}</span><b>${prm.fmt ? prm.fmt(C[prm.key]) : C[prm.key]}</b>`;
      const r = document.createElement("input");
      r.type = "range"; r.min = prm.min; r.max = prm.max; r.step = prm.step; r.value = C[prm.key];
      r.addEventListener("input", () => {
        C[prm.key] = parseFloat(r.value);
        lab.querySelector("b").textContent = prm.fmt ? prm.fmt(C[prm.key]) : C[prm.key];
      });
      box.appendChild(lab); box.appendChild(r);
    } else if (prm.type === "select") {
      const lab = document.createElement("label");
      lab.innerHTML = `<span>${prm.label}</span>`;
      const sel = document.createElement("select");
      for (const [val, txt] of prm.options) {
        const o = document.createElement("option");
        o.value = val; o.textContent = txt; if (val === C[prm.key]) o.selected = true;
        sel.appendChild(o);
      }
      sel.addEventListener("change", () => { C[prm.key] = sel.value; });
      box.appendChild(lab); box.appendChild(sel);
    } else if (prm.type === "toggle") {
      const lab = document.createElement("label");
      lab.style.cursor = "pointer";
      lab.innerHTML = `<span>${prm.label}</span>`;
      const sw = document.createElement("label");
      sw.className = "switch"; sw.style.transform = "scale(0.8)";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = C[prm.key];
      cb.addEventListener("change", () => { C[prm.key] = cb.checked; });
      sw.appendChild(cb);
      sw.appendChild(Object.assign(document.createElement("span"), { className: "slider" }));
      lab.appendChild(sw);
      box.appendChild(lab);
    }
    return box;
  }

  function updateCheatCount() {
    let n = 0;
    for (const g of SCHEMA) for (const it of g.items) if (C[it.key]) n++;
    if (cheatCountEl) cheatCountEl.textContent = n;
  }

  let toastTimer;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1100);
  }

  function toggleMenu(force) {
    const show = force !== undefined ? force : menuEl.classList.contains("hidden");
    menuEl.classList.toggle("hidden", !show);
  }
  function isMenuOpen() { return menuEl && !menuEl.classList.contains("hidden"); }

  // ---- init --------------------------------------------------------------
  function init() {
    menuEl = document.getElementById("cheat-menu");
    bodyEl = document.getElementById("cheat-body");
    cheatCountEl = document.getElementById("cheat-count");
    radarCanvas = document.getElementById("radar");
    radarCtx = radarCanvas.getContext("2d");

    toastEl = document.createElement("div");
    toastEl.className = "toast";
    document.getElementById("app").appendChild(toastEl);

    buildMenu();
    document.getElementById("cheat-close").addEventListener("click", () => toggleMenu(false));
  }

  return { init, update, render, toggleMenu, isMenuOpen, config: C };
})();

window.Cheats = Cheats;
