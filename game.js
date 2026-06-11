/* ╔══════════════════════════════════════════════════════════╗
   ║  DUELO ARISTOCRÁTICO — lógica del juego                   ║
   ║  Duelo de cachetadas infinito (estilo Rose & Camellia)    ║
   ║  Canvas 2D + Telegram Web App + Vercel KV (gameId)        ║
   ╚══════════════════════════════════════════════════════════╝ */

(() => {
  "use strict";

  const GAME_ID = "slap_duel";

  // ════════════ Telegram Web App ════════════
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const player = { id: null, name: "Aristócrata", initData: "", chatId: null, inTelegram: false };

  if (tg) {
    try {
      tg.ready();
      tg.expand();
      if (typeof tg.disableVerticalSwipes === "function") tg.disableVerticalSwipes();
      if (typeof tg.setHeaderColor === "function") tg.setHeaderColor("#2b1430");
      if (typeof tg.setBackgroundColor === "function") tg.setBackgroundColor("#2b1430");
    } catch (_) {}

    const u = tg.initDataUnsafe && tg.initDataUnsafe.user;
    if (u) {
      player.id = u.id;
      player.name = [u.first_name, u.last_name].filter(Boolean).join(" ") || u.username || "Aristócrata";
      player.inTelegram = true;
    }
    player.initData = tg.initData || "";
    const chat = tg.initDataUnsafe && tg.initDataUnsafe.chat;
    if (chat && chat.id) player.chatId = chat.id;
  }

  if (!player.inTelegram) {
    let gid = localStorage.getItem("duelo_guest_id");
    if (!gid) { gid = "guest_" + Math.random().toString(36).slice(2, 10); localStorage.setItem("duelo_guest_id", gid); }
    player.id = gid;
    player.name = "Aristócrata";
  }

  // Grupo desde start_param (link de grupo: t.me/BOT/duelo?startapp=g<absId>).
  player.groupId = null;
  {
    const sp = tg && tg.initDataUnsafe ? tg.initDataUnsafe.start_param : null;
    const gm = sp ? /^g(\d{4,20})$/.exec(sp) : null;
    if (gm) player.groupId = Number("-" + gm[1]);
    else if (player.chatId && player.chatId < 0) player.groupId = player.chatId;
  }
  const SCOPE = player.groupId ? String(player.groupId) : "global";
  const IS_GROUP = !!player.groupId;
  const BEST_KEY = "duelo_best:" + SCOPE;

  function haptic(kind) {
    if (!tg || !tg.HapticFeedback) return;
    try {
      if (kind === "success") tg.HapticFeedback.notificationOccurred("success");
      else if (kind === "error") tg.HapticFeedback.notificationOccurred("error");
      else if (kind === "warning") tg.HapticFeedback.notificationOccurred("warning");
      else tg.HapticFeedback.impactOccurred(kind || "light");
    } catch (_) {}
  }

  // ════════════ Utilidades ════════════
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ════════════ Canvas ════════════
  const canvas = $("game");
  const ctx = canvas.getContext("2d");
  let W = 0, H = 0, DPR = 1;
  let FX = 0, FY = 0, RX = 0, RY = 0; // marco ovalado: centro y radios

  function recalcMetrics() {
    FX = W / 2;
    FY = H * 0.40;
    RX = clamp(W * 0.40, 120, 280);
    RY = RX * 1.18;
    const maxRy = H * 0.40;
    if (RY > maxRy) { RY = maxRy; RX = RY / 1.18; }
  }
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2.5);
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    recalcMetrics();
  }

  // ════════════ Estado ════════════
  let state = "ready"; // ready | playing | over
  let lives = 3, score = 0, best = 0;
  best = Number(localStorage.getItem(BEST_KEY) || 0) || 0;

  // Fases del encuentro
  // enter -> idle -> wind(ventana de esquive) -> stunned(ventana de cachetada)
  // struck (te golpean) / defeated (la vencés) / recover
  let phase = "enter", phaseT = 0, windDur = 1, stunDur = 1;
  let rivalIndex = 0;
  let look = null;

  // Animaciones
  let breathe = 0;            // balanceo sutil
  let handRaise = 0;          // 0..1 mano levantada (wind)
  let strikeProg = 0;         // 0..1 golpe hacia cámara
  let dizzy = 0;              // giro de aturdimiento
  let defeatProg = 0;         // 0..1 sale volando
  let leanTimer = 0;          // inclinación al esquivar

  let dodgeReadyAt = 0, slapReadyAt = 0; // anti-spam
  let lastTime = 0, overAt = 0, overShown = false;

  const LOOKS = [
    { hair: "#3a2a4a", dress: "#7a2d52", accent: "#f3dd92", skin: "#f6d4c2", lip: "#c14a63" },
    { hair: "#6b3b22", dress: "#2e5a73", accent: "#e7a6bd", skin: "#f7e0cf", lip: "#b8425a" },
    { hair: "#1f1f2e", dress: "#5b3a82", accent: "#b7e0cf", skin: "#f3cdb6", lip: "#a83f57" },
    { hair: "#7a4a1f", dress: "#9c2f3c", accent: "#f7d9e1", skin: "#f8e4d4", lip: "#c0405a" },
    { hair: "#caa6d8", dress: "#356b5a", accent: "#f3dd92", skin: "#f6dccb", lip: "#c34e66" },
    { hair: "#20202e", dress: "#b5642a", accent: "#a9c8e8", skin: "#f1cdb6", lip: "#b34055" },
  ];

  // ════════════ Ritmo / dificultad ════════════
  function windDuration() { return clamp(0.95 - score * 0.035, 0.34, 0.95); }
  function stunDuration() { return clamp(1.15 - score * 0.04, 0.42, 1.15); }
  function idleDuration() {
    const lo = clamp(0.85 - score * 0.028, 0.30, 0.85);
    return rand(lo, lo + clamp(0.85 - score * 0.02, 0.28, 0.85));
  }

  // ════════════ Encuentro ════════════
  function newRival() {
    look = LOOKS[rivalIndex % LOOKS.length];
    rivalIndex++;
    phase = "enter"; phaseT = 0.45;
    handRaise = 0; strikeProg = 0; dizzy = 0; defeatProg = 0;
    enterFrom = Math.random() < 0.5 ? -1 : 1;
  }
  let enterFrom = -1;

  function resetGame() {
    lives = 3; score = 0;
    rivalIndex = 0;
    updateScoreHud(); updateLives();
    newRival();
  }

  function toWind() {
    phase = "wind"; windDur = windDuration(); phaseT = windDur;
    setDanger(true);
    setCue("¡PELIGRO!", "danger");
    haptic("warning");
  }

  function loseLife() {
    lives--;
    updateLives();
    if (lives <= 0) { gameOver(); }
  }

  function gameOver() {
    state = "over";
    overAt = performance.now();
    overShown = false;
    setDanger(false);
    hideCue();
    document.body.classList.remove("playing");
    document.body.classList.add("shake");
    setTimeout(() => document.body.classList.remove("shake"), 420);
    haptic("error");
  }

  // ════════════ Acciones del jugador ════════════
  function doDodge() {
    if (state !== "playing") return;
    const now = performance.now() / 1000;
    if (now < dodgeReadyAt) return;          // en enfriamiento
    dodgeReadyAt = now + 0.42;

    if (phase === "wind") {
      // Esquive correcto
      setDanger(false);
      lean(enterFrom < 0 ? 1 : -1);
      phase = "stunned"; stunDur = stunDuration(); phaseT = stunDur;
      dizzy = 0.0001;
      setCue("¡AHORA! ✋", "go");
      flashBtn("dodge", true);
      haptic("light");
    } else {
      // Finta en falso → quedás en enfriamiento (riesgo si viene el golpe)
      flashBtn("dodge", false);
      lean(Math.random() < 0.5 ? 1 : -1);
    }
  }

  function doSlap() {
    if (state !== "playing") return;
    const now = performance.now() / 1000;
    if (now < slapReadyAt) return;
    slapReadyAt = now + 0.26;

    if (phase === "stunned") {
      // ¡Cachetada certera! Rival derrotada
      score++;
      updateScoreHud(); popScore();
      phase = "defeated"; phaseT = 0.7; defeatProg = 0.0001;
      hideCue();
      burstSfx(pick(["¡PLAF!", "¡ZAS!", "¡PAF!", "¡PUM!"]));
      flashBtn("slap", true);
      haptic("success");
      document.body.classList.add("shake");
      setTimeout(() => document.body.classList.remove("shake"), 260);
    } else {
      // Cachetada al aire
      flashBtn("slap", false);
    }
  }

  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  // ════════════ Bucle ════════════
  function loop(t) {
    const dt = Math.min((t - lastTime) / 1000 || 0, 0.05);
    lastTime = t;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  function update(dt) {
    breathe += dt;
    if (leanTimer > 0) leanTimer = Math.max(0, leanTimer - dt);

    if (state === "playing") {
      phaseT -= dt;

      if (phase === "enter") {
        if (phaseT <= 0) { phase = "idle"; phaseT = idleDuration(); }
      } else if (phase === "idle") {
        if (phaseT <= 0) toWind();
      } else if (phase === "wind") {
        handRaise = Math.min(1, handRaise + dt * 6);
        if (phaseT <= 0) {
          // No esquivó → golpe a cámara
          setDanger(false);
          hideCue();
          phase = "struck"; phaseT = 0.5; strikeProg = 0.0001;
          burstSfx(pick(["¡PLAF!", "¡SLAP!", "¡PAF!"]));
          document.body.classList.add("shake");
          setTimeout(() => document.body.classList.remove("shake"), 360);
          haptic("error");
          loseLife();
        }
      } else if (phase === "struck") {
        strikeProg = Math.min(1, strikeProg + dt * 4);
        if (phaseT <= 0 && state === "playing") { phase = "recover"; phaseT = 0.35; handRaise = 0; }
      } else if (phase === "stunned") {
        dizzy += dt;
        handRaise = Math.max(0, handRaise - dt * 4);
        if (phaseT <= 0) { hideCue(); phase = "recover"; phaseT = 0.3; } // perdió la oportunidad
      } else if (phase === "recover") {
        if (phaseT <= 0) { phase = "idle"; phaseT = idleDuration(); }
      } else if (phase === "defeated") {
        defeatProg = Math.min(1, defeatProg + dt * 1.8);
        if (phaseT <= 0) newRival();
      }
    }

    // El golpe a cámara sigue animándose aunque sea el golpe final
    if (state === "over" && phase === "struck") strikeProg = Math.min(1, strikeProg + dt * 4);

    // Revelar overlay tras la caída
    if (state === "over" && !overShown && performance.now() - overAt > 480) {
      overShown = true;
      showGameOver();
    }
  }

  function lean(dir) { leanDir = dir; leanTimer = 0.34; }
  let leanDir = 1;

  // ════════════ Dibujo ════════════
  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    // Inclinación de cámara al esquivar
    const lt = leanTimer > 0 ? easeOut(leanTimer / 0.34) : 0;
    ctx.save();
    if (lt > 0) {
      ctx.translate(FX, FY);
      ctx.rotate(leanDir * 0.07 * lt);
      ctx.translate(-FX + leanDir * 26 * lt, -FY);
    }

    drawFrame();
    if (look) drawRival();

    ctx.restore();

    // Golpe a cámara (cuando NO esquivás) por encima del marco
    drawStrikeOverlay();
  }

  // Marco ovalado dorado (camafeo)
  function drawFrame() {
    ctx.save();
    // Sombra del marco
    ctx.beginPath();
    ctx.ellipse(FX, FY + 8, RX + 18, RY + 18, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fill();

    // Aro exterior dorado
    const g = ctx.createLinearGradient(FX - RX, FY - RY, FX + RX, FY + RY);
    g.addColorStop(0, "#f3dd92"); g.addColorStop(0.5, "#c9a14a"); g.addColorStop(1, "#8a6d2c");
    ctx.lineWidth = 14;
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.ellipse(FX, FY, RX + 8, RY + 8, 0, 0, Math.PI * 2);
    ctx.stroke();
    // Filete interior
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(255,247,220,0.7)";
    ctx.beginPath();
    ctx.ellipse(FX, FY, RX, RY, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Fondo interior (clip)
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(FX, FY, RX, RY, 0, 0, Math.PI * 2);
    ctx.clip();
    const bg = ctx.createRadialGradient(FX, FY - RY * 0.3, RX * 0.2, FX, FY, RY * 1.2);
    const dress = look ? look.dress : "#5b2340";
    bg.addColorStop(0, "#fbf2e2");
    bg.addColorStop(1, shade(dress, 0.55));
    ctx.fillStyle = bg;
    ctx.fillRect(FX - RX, FY - RY, RX * 2, RY * 2);
    ctx.restore();

    // Flores decorativas en las esquinas del marco
    drawFlourish(FX, FY - RY - 6, 1);
    drawFlourish(FX, FY + RY + 6, -1);
    ctx.restore();
  }

  function drawFlourish(x, y, dir) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "#f3dd92";
    ctx.strokeStyle = "#8a6d2c"; ctx.lineWidth = 1.5;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.ellipse(i * 13, dir * 4, 6, 10, i * 0.5, 0, Math.PI * 2);
      ctx.fill(); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fillStyle = "#c9a14a"; ctx.fill();
    ctx.restore();
  }

  // Aclara/oscurece un hex
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f);
    return `rgb(${r},${g},${b})`;
  }

  function drawRival() {
    const sway = Math.sin(breathe * 2) * (phase === "idle" || phase === "enter" ? 4 : 1.5);
    let cx = FX + sway, cy = FY;
    let alpha = 1, rot = 0, scale = 1;

    // Entrada deslizante
    if (phase === "enter") {
      const p = 1 - clamp(phaseT / 0.45, 0, 1);
      cx += enterFrom * (1 - easeOut(p)) * RX * 1.6;
      alpha = easeOut(p);
    }
    // Aturdida: tambaleo
    if (phase === "stunned") { rot = Math.sin(dizzy * 14) * 0.10; }
    // Derrotada: sale volando girando
    if (phase === "defeated") {
      const p = easeOut(defeatProg);
      cx += enterFrom * p * RX * 2.2;
      cy -= p * RY * 0.5;
      rot = enterFrom * p * 1.4;
      scale = 1 - p * 0.3;
      alpha = 1 - clamp((defeatProg - 0.5) / 0.5, 0, 1);
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    // Recorte al óvalo para que el personaje quede dentro del camafeo
    ctx.beginPath();
    ctx.ellipse(FX, FY, RX - 2, RY - 2, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    const U = RX * 0.5; // unidad de tamaño

    // Hombros / vestido
    ctx.fillStyle = look.dress;
    ctx.beginPath();
    ctx.moveTo(-U * 1.7, RY * 0.9);
    ctx.quadraticCurveTo(-U * 1.5, U * 0.5, -U * 0.7, U * 0.2);
    ctx.lineTo(U * 0.7, U * 0.2);
    ctx.quadraticCurveTo(U * 1.5, U * 0.5, U * 1.7, RY * 0.9);
    ctx.closePath();
    ctx.fill();
    // Cuello de encaje
    ctx.fillStyle = "#fbf3e6";
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath(); ctx.arc(i * U * 0.22, U * 0.2, U * 0.16, 0, Math.PI * 2); ctx.fill();
    }
    // Cuello
    ctx.fillStyle = look.skin;
    ctx.fillRect(-U * 0.22, -U * 0.2, U * 0.44, U * 0.5);

    // Cabello (detrás)
    ctx.fillStyle = look.hair;
    ctx.beginPath();
    ctx.ellipse(0, -U * 0.55, U * 0.95, U * 1.05, 0, 0, Math.PI * 2);
    ctx.fill();
    // Moño alto + adorno
    ctx.beginPath(); ctx.arc(0, -U * 1.45, U * 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = look.accent;
    ctx.beginPath(); ctx.arc(U * 0.34, -U * 1.45, U * 0.13, 0, Math.PI * 2); ctx.fill();

    // Cara
    ctx.fillStyle = look.skin;
    ctx.beginPath();
    ctx.ellipse(0, -U * 0.5, U * 0.62, U * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();
    // Rubor
    ctx.fillStyle = "rgba(231,120,150,0.45)";
    ctx.beginPath(); ctx.arc(-U * 0.34, -U * 0.34, U * 0.16, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(U * 0.34, -U * 0.34, U * 0.16, 0, Math.PI * 2); ctx.fill();
    // Flequillo
    ctx.fillStyle = look.hair;
    ctx.beginPath();
    ctx.moveTo(-U * 0.66, -U * 0.7);
    ctx.quadraticCurveTo(0, -U * 1.3, U * 0.66, -U * 0.7);
    ctx.quadraticCurveTo(U * 0.3, -U * 0.86, 0, -U * 0.8);
    ctx.quadraticCurveTo(-U * 0.3, -U * 0.86, -U * 0.66, -U * 0.7);
    ctx.closePath(); ctx.fill();

    drawFace(U);
    drawHand(U);

    ctx.restore();
  }

  function drawFace(U) {
    const eyeY = -U * 0.46, eo = U * 0.28;
    ctx.lineCap = "round";
    if (phase === "stunned") {
      // Ojos en espiral @_@
      ctx.strokeStyle = "#3a2030"; ctx.lineWidth = 2.4;
      for (const sx of [-eo, eo]) {
        ctx.beginPath();
        for (let a = 0; a < Math.PI * 4; a += 0.3) {
          const r = 1.5 + a * 1.3;
          const px = sx + Math.cos(a + dizzy * 6) * r * 0.18;
          const py = eyeY + Math.sin(a + dizzy * 6) * r * 0.18;
          if (a === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
    } else if (phase === "defeated" || (phase === "struck" && false)) {
      // Ojos X X
      ctx.strokeStyle = "#3a2030"; ctx.lineWidth = 3;
      for (const sx of [-eo, eo]) {
        ctx.beginPath();
        ctx.moveTo(sx - 6, eyeY - 6); ctx.lineTo(sx + 6, eyeY + 6);
        ctx.moveTo(sx + 6, eyeY - 6); ctx.lineTo(sx - 6, eyeY + 6);
        ctx.stroke();
      }
    } else {
      const angry = phase === "wind";
      // Ojos
      ctx.fillStyle = "#fff";
      for (const sx of [-eo, eo]) {
        ctx.beginPath(); ctx.ellipse(sx, eyeY, U * 0.15, U * 0.19, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = "#2a1622";
      for (const sx of [-eo, eo]) {
        ctx.beginPath(); ctx.arc(sx, eyeY + (angry ? 2 : 0), U * 0.09, 0, Math.PI * 2); ctx.fill();
      }
      // Cejas
      ctx.strokeStyle = "#3a2030"; ctx.lineWidth = 3;
      ctx.beginPath();
      if (angry) {
        ctx.moveTo(-eo - 8, eyeY - U * 0.34); ctx.lineTo(-eo + 8, eyeY - U * 0.24);
        ctx.moveTo(eo + 8, eyeY - U * 0.34); ctx.lineTo(eo - 8, eyeY - U * 0.24);
      } else {
        ctx.moveTo(-eo - 8, eyeY - U * 0.28); ctx.lineTo(-eo + 8, eyeY - U * 0.30);
        ctx.moveTo(eo + 8, eyeY - U * 0.28); ctx.lineTo(eo - 8, eyeY - U * 0.30);
      }
      ctx.stroke();
    }
    // Labios
    ctx.fillStyle = look.lip;
    if (phase === "wind") {
      ctx.beginPath(); ctx.ellipse(0, -U * 0.12, U * 0.12, U * 0.14, 0, 0, Math.PI * 2); ctx.fill(); // grito
    } else if (phase === "defeated") {
      ctx.beginPath(); ctx.ellipse(0, -U * 0.10, U * 0.10, U * 0.08, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.lineWidth = 4; ctx.strokeStyle = look.lip; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(-U * 0.14, -U * 0.12); ctx.quadraticCurveTo(0, -U * 0.06, U * 0.14, -U * 0.12); ctx.stroke();
    }
  }

  // Mano enguantada: se levanta en wind, golpea hacia cámara en struck
  function drawHand(U) {
    if (phase === "wind" || (phase === "idle" && handRaise > 0.02)) {
      const lift = handRaise;
      const hx = enterFrom < 0 ? U * 1.5 : -U * 1.5;
      const hy = -U * (0.8 + lift * 0.9);
      ctx.save();
      ctx.fillStyle = "#fbf3e6"; // guante
      ctx.strokeStyle = "#d9c4a0"; ctx.lineWidth = 2;
      ctx.translate(hx, hy);
      ctx.rotate(enterFrom < 0 ? -0.4 : 0.4);
      ctx.beginPath(); ctx.ellipse(0, 0, U * 0.34, U * 0.26, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // dedos
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath(); ctx.ellipse(i * U * 0.11, -U * 0.22, U * 0.06, U * 0.16, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Golpe a cámara (cuando NO esquivás): palma gigante + flash
  function drawStrikeOverlay() {
    if (phase !== "struck" || strikeProg <= 0) return;
    const p = easeOut(strikeProg);
    ctx.save();
    ctx.globalAlpha = clamp(1 - (strikeProg - 0.6) / 0.4, 0, 1);
    const hx = lerp(enterFrom < 0 ? W * 0.8 : W * 0.2, W / 2, p);
    const hy = lerp(FY, H * 0.6, p);
    const sz = lerp(W * 0.1, W * 0.7, p);
    ctx.fillStyle = "#f7e6d2";
    ctx.strokeStyle = "#caa", ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(hx, hy, sz * 0.5, sz * 0.62, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath(); ctx.ellipse(hx + i * sz * 0.2, hy - sz * 0.55, sz * 0.1, sz * 0.3, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // ════════════ HUD ════════════
  const elScore = $("score"), elHudBest = $("hudBest");
  const liveEls = () => Array.from(document.querySelectorAll("#lives .rose"));
  function updateScoreHud() { elScore.textContent = score; elHudBest.textContent = Math.max(best, score); }
  function updateLives() {
    liveEls().forEach((el, i) => el.classList.toggle("lost", i >= lives));
  }
  function popScore() { elScore.classList.remove("pop"); void elScore.offsetWidth; elScore.classList.add("pop"); }

  // SFX / cue / danger
  const elSfx = $("sfx"), elCue = $("cue"), elDanger = $("dangerVig");
  let cueTimer = null;
  function burstSfx(text) {
    elSfx.textContent = text;
    elSfx.classList.remove("boom"); void elSfx.offsetWidth; elSfx.classList.add("boom");
  }
  function setCue(text, kind) {
    elCue.textContent = text;
    elCue.className = "cue show " + (kind || "");
    if (cueTimer) clearTimeout(cueTimer);
  }
  function hideCue() { elCue.className = "cue"; }
  function setDanger(on) { elDanger.classList.toggle("on", !!on); }
  function flashBtn(which, ok) {
    const el = which === "dodge" ? $("dodgeBtn") : $("slapBtn");
    const cls = ok ? "flash-ok" : "flash-bad";
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 340);
  }

  // ════════════ Pantallas ════════════
  const startScreen = $("startScreen"), overScreen = $("overScreen"), boardScreen = $("boardScreen");

  function startPlaying() {
    resetGame();
    state = "playing";
    startScreen.classList.remove("show");
    overScreen.classList.remove("show");
    boardScreen.classList.remove("show");
    document.body.classList.add("playing");
    if (tg && tg.BackButton) tg.BackButton.hide();
  }

  function showGameOver() {
    if (score > best) { best = score; localStorage.setItem(BEST_KEY, String(best)); }
    $("finalScore").textContent = score;
    $("finalBest").textContent = best;
    const ss = $("saveState"); ss.textContent = ""; ss.className = "save-state";
    overScreen.classList.add("show");
    submitScore();
  }

  // ════════════ API / Leaderboard ════════════
  const API = "/api/scores";
  let lastTop = null, lastYou = null;

  async function submitScore() {
    const ss = $("saveState");
    if (score <= 0) return;
    ss.textContent = "Guardando tu honor…"; ss.className = "save-state";
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gameId: GAME_ID,
          score,
          initData: player.initData,
          groupId: player.groupId,
          guest: player.inTelegram ? null : { id: player.id, name: player.name },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        ss.textContent = "Abrí el juego desde Telegram para guardar tu puntaje.";
        ss.className = "save-state warn";
        return;
      }
      if (!res.ok || !data.ok) throw new Error(data.error || "fallo");
      if (typeof data.best === "number") {
        best = Math.max(best, data.best);
        localStorage.setItem(BEST_KEY, String(best));
        $("finalBest").textContent = best;
      }
      ss.textContent = data.record ? "🏆 ¡Nuevo récord en el salón!" : `Puntaje guardado · Puesto #${data.rank ?? "—"}`;
      ss.className = "save-state";
      lastTop = data.top || null; lastYou = data.you || null;
    } catch (_) {
      ss.textContent = "No se pudo guardar el puntaje. Reintentá más tarde.";
      ss.className = "save-state err";
    }
  }

  async function openBoard() {
    boardScreen.classList.add("show");
    if (tg && tg.BackButton) { tg.BackButton.show(); tg.BackButton.onClick(closeBoard); }
    const loader = $("boardLoader"), podium = $("podium"), list = $("ranklist"), empty = $("boardEmpty"), youRow = $("youRow");
    const scopeEl = $("boardScope");
    if (scopeEl) scopeEl.textContent = IS_GROUP ? "Este salón · Grupo" : "Salón global";
    podium.innerHTML = ""; list.innerHTML = ""; empty.hidden = true; youRow.hidden = true;
    loader.style.display = lastTop ? "none" : "flex";

    let top = lastTop, you = lastYou;
    if (!top) {
      try {
        const qs = new URLSearchParams();
        qs.set("gameId", GAME_ID);
        if (player.id) qs.set("userId", player.id);
        if (player.groupId) qs.set("groupId", String(player.groupId));
        const res = await fetch(API + "?" + qs.toString());
        const data = await res.json();
        top = data.top || []; you = data.you || null;
      } catch (_) { top = []; }
    }
    loader.style.display = "none";
    renderBoard(top || [], you);
  }

  function closeBoard() {
    boardScreen.classList.remove("show");
    if (tg && tg.BackButton) tg.BackButton.hide();
  }

  function medalCard(rank, name, scoreVal) {
    const div = document.createElement("div");
    div.className = `pod pod-${rank}`;
    div.innerHTML =
      (rank === 1 ? '<div class="crown">👑</div>' : "") +
      `<div class="medal">${rank}</div>` +
      `<div class="pod-name">${escapeHtml(name)}</div>` +
      `<div class="pod-score">${scoreVal}<small> duelos</small></div>`;
    return div;
  }

  function renderBoard(top, you) {
    const podium = $("podium"), list = $("ranklist"), empty = $("boardEmpty"), youRow = $("youRow");
    if (!top.length) { empty.hidden = false; return; }
    top.slice(0, 3).forEach((row, i) => podium.appendChild(medalCard(i + 1, row.name, row.score)));
    top.slice(3, 20).forEach((row, i) => {
      const rank = i + 4;
      const isMe = player.id != null && String(row.id) === String(player.id);
      const li = document.createElement("li");
      li.className = "rank-row" + (isMe ? " me" : "");
      li.style.animationDelay = `${i * 0.03}s`;
      li.innerHTML =
        `<span class="rk">${rank}</span>` +
        `<span class="nm">${escapeHtml(row.name)}</span>` +
        `<span class="sc">${row.score}<small>✦</small></span>`;
      list.appendChild(li);
    });
    if (you && you.rank > 20) {
      youRow.hidden = false; youRow.className = "you-row me";
      youRow.innerHTML =
        `<span class="rk">#${you.rank}</span>` +
        `<span class="nm">${escapeHtml(you.name || player.name)}</span>` +
        `<span class="sc">${you.score}</span>`;
    }
  }

  // ════════════ Entrada ════════════
  $("dodgeBtn").addEventListener("pointerdown", (e) => { e.preventDefault(); doDodge(); }, { passive: false });
  $("slapBtn").addEventListener("pointerdown", (e) => { e.preventDefault(); doSlap(); }, { passive: false });
  window.addEventListener("keydown", (e) => {
    if (e.code === "ArrowLeft" || e.code === "KeyA") { e.preventDefault(); doDodge(); }
    else if (e.code === "ArrowRight" || e.code === "KeyD" || e.code === "Space") { e.preventDefault(); doSlap(); }
  });

  // ════════════ Saludo + botones ════════════
  if (player.inTelegram) {
    $("hello").innerHTML = `<b>${escapeHtml(player.name)}</b>, el salón aguarda.<br />Esquivá su bofetada… y devolvé el golpe.`;
  }
  $("playBtn").addEventListener("click", () => { haptic("light"); startPlaying(); });
  $("retryBtn").addEventListener("click", () => { haptic("light"); startPlaying(); });
  $("boardBtnStart").addEventListener("click", () => { haptic("light"); openBoard(); });
  $("boardBtnOver").addEventListener("click", () => { haptic("light"); openBoard(); });
  $("boardClose").addEventListener("click", () => { haptic("light"); closeBoard(); });

  // ════════════ Arranque ════════════
  window.addEventListener("resize", resize);
  resize();
  resetGame();
  state = "ready";
  lastTime = performance.now();
  requestAnimationFrame(loop);
})();
