/* ============================================================================
 * main.js — input, the main loop, and UI wiring
 * ==========================================================================*/
(() => {
  "use strict";

  const canvas = document.getElementById("game");
  const centerMsg = document.getElementById("center-msg");
  const pauseMsg = document.getElementById("pause-msg");
  const startBtn = document.getElementById("start-btn");
  const resumeBtn = document.getElementById("resume-btn");

  Game.attach(canvas);
  Cheats.init();

  const input = Game.input;
  let started = false;

  // ---- keyboard ----------------------------------------------------------
  const keyMap = {
    KeyW: "up", ArrowUp: "up",
    KeyS: "down", ArrowDown: "down",
    KeyA: "left", ArrowLeft: "left",
    KeyD: "right", ArrowRight: "right",
    ShiftLeft: "sprint", ShiftRight: "sprint",
  };

  window.addEventListener("keydown", (e) => {
    if (keyMap[e.code]) { input[keyMap[e.code]] = true; e.preventDefault(); }
    if (e.code === "KeyR") startReload();
    if (e.code === "Space") { input.wantDash = true; e.preventDefault(); }
    if (e.code === "Insert" || (e.code === "KeyC" && started)) {
      Cheats.toggleMenu();
      e.preventDefault();
    }
    if (e.code === "Escape") togglePause();
  });

  window.addEventListener("keyup", (e) => {
    if (keyMap[e.code]) { input[keyMap[e.code]] = false; e.preventDefault(); }
  });

  function startReload() {
    // reload is handled inside game via ammo state; trigger by emptying flag
    const p = Game.state.player;
    if (p && p.alive && !p.reloading && p.ammo < Game.config.PLAYER.magazine) {
      p.reloading = true;
      p.reloadT = Game.config.PLAYER.reloadTime;
    }
  }

  // ---- mouse -------------------------------------------------------------
  canvas.addEventListener("mousemove", (e) => {
    const r = canvas.getBoundingClientRect();
    input.mouseX = e.clientX - r.left;
    input.mouseY = e.clientY - r.top;
  });
  canvas.addEventListener("mousedown", (e) => { if (e.button === 0) input.firing = true; });
  window.addEventListener("mouseup", (e) => { if (e.button === 0) input.firing = false; });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- start / pause -----------------------------------------------------
  function beginGame() {
    Game.start(24);
    started = true;
    centerMsg.classList.remove("visible");
    pauseMsg.classList.remove("visible");
  }
  startBtn.addEventListener("click", beginGame);
  resumeBtn.addEventListener("click", () => togglePause(false));

  function togglePause(force) {
    if (!started || Game.state.over) return;
    const paused = force !== undefined ? force : !Game.state.paused;
    Game.setPaused(paused);
    pauseMsg.classList.toggle("visible", paused);
  }

  // ---- end screen --------------------------------------------------------
  let endShown = false;
  function showEndScreen() {
    if (endShown) return;
    endShown = true;
    const won = Game.state.won;
    centerMsg.innerHTML = `
      <h1>${won ? "VICTORY <span>ROYALE</span>" : "ELIMINATED"}</h1>
      <p class="sub">${won
        ? "Last one standing — every bot on the island is down."
        : "You were taken out. The bots don't pull punches."}</p>
      <p class="sub" style="margin-top:-6px">Kills: <b>${Game.state.kills}</b> &nbsp;·&nbsp; Survived: <b>${Game.state.time.toFixed(0)}s</b></p>
      <button id="again-btn">PLAY AGAIN</button>
      <p class="disclaimer">Tip: open the cheat menu (<b>Insert</b> / <b>C</b>) and experiment with the AI aim &amp; vision assists.</p>`;
    centerMsg.classList.add("visible");
    document.getElementById("again-btn").addEventListener("click", () => {
      endShown = false;
      beginGame();
    });
  }

  // ---- HUD ---------------------------------------------------------------
  const hpFill = document.getElementById("hp-fill");
  const hpText = document.getElementById("hp-text");
  const ammoText = document.getElementById("ammo-text");
  const killsEl = document.getElementById("kills");
  const aliveEl = document.getElementById("alive");
  const stormTimeEl = document.getElementById("storm-time");

  function updateHud() {
    const s = Game.state;
    const p = s.player;
    if (!p) return;
    hpFill.style.width = Math.max(0, (p.hp / p.maxHp) * 100) + "%";
    hpText.textContent = Math.max(0, Math.round(p.hp));
    ammoText.textContent = p.reloading ? "reloading…" : `${p.ammo} / ${Game.config.PLAYER.magazine}`;
    killsEl.textContent = s.kills;
    aliveEl.textContent = s.bots.filter(b => b.alive).length + (p.alive ? 1 : 0);
    const st = s.storm;
    if (s.time < st.shrinkAt) stormTimeEl.textContent = "closes " + Math.ceil(st.shrinkAt - s.time) + "s";
    else stormTimeEl.textContent = st.radius <= st.minRadius ? "final" : "closing";
  }

  // ---- main loop ---------------------------------------------------------
  let last = performance.now();
  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    dt = Math.min(dt, 0.05); // clamp to avoid tunneling on tab refocus

    if (started && !Game.state.paused && !Game.state.over) {
      // let the cheat suite read the world and set aim/fire intent first
      Cheats.update(Game.api, dt);
      Game.update(dt);
      updateHud();
      if (Game.state.over) showEndScreen();
    }

    Game.render();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
