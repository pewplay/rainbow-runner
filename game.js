/* Rainbow Runner — PewPlay original. One-button endless runner written from
   scratch: graphics and sounds are generated in code, no external assets. */
(function () {
  'use strict';

  var W = 960, H = 540, GROUND = 452, PX = 170, PR = 21;
  var STEP = 1 / 120, GRAV = 2400;
  var MODES = {
    gentle:   { label: 'Gentle',        speed0: 300, accel: 4.5, cap: 560, gapMul: 1.18, mult: 1,   shield: true },
    classic:  { label: 'Classic',       speed0: 340, accel: 7,   cap: 690, gapMul: 1,    mult: 1,   shield: false },
    spectrum: { label: 'Spectrum ×1.5', speed0: 395, accel: 10,  cap: 830, gapMul: 0.94, mult: 1.5, shield: false }
  };
  var BANDS = ['#ff6b5e', '#ffb454', '#ffe45e', '#58d68a', '#2ee6c8', '#4da3ff', '#7c5cff', '#ff5ea8'];

  function $(id) { return document.getElementById(id); }
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var els = {
    start: $('start'), overlay: $('overlay'), banner: $('banner'),
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'),
    score: $('stat-score'), dist: $('stat-dist'), stars: $('stat-stars'), shield: $('stat-shield'),
    log: $('log'), record: $('record'), modeDesc: $('mode-desc'),
    ovTitle: $('ov-title'), ovName: $('ov-name'), ovText: $('ov-text'), ovStats: $('ov-stats'),
    ovMain: $('ov-main'), ovMenu: $('ov-menu'), btnPlay: $('btn-play'), btnPause: $('btn-pause'),
    btnSound: $('btn-sound'), btnFs: $('btn-fullscreen'), btnJump: $('btn-jump')
  };
  var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  /* vista: il mondo logico resta 960x540 (fisica invariata), ma il canvas
     riempie lo schermo: si vede più pista a destra sugli schermi larghi e
     il suolo sta in basso in verticale. viewW = larghezza visibile in unità mondo. */
  var VW = 960, VH = 540, viewScale = 1, viewW = 960, viewTop = 0, viewBot = 540, groundY = GROUND;
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    VW = window.innerWidth; VH = window.innerHeight;
    canvas.width = Math.round(VW * dpr); canvas.height = Math.round(VH * dpr);
    viewScale = Math.max(VW / 1180, Math.min(VH / 540, VW / 620));
    viewW = VW / viewScale;
    groundY = Math.max(GROUND * viewScale, Math.min(VH * 0.76, VH - 64));
    var offY = groundY - GROUND * viewScale;
    viewTop = -offY / viewScale;
    viewBot = (VH - offY) / viewScale;
    canvas._dpr = dpr; canvas._offY = offY;
    draw();
  }
  window.addEventListener('resize', resize);
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function store(k, v) { try { if (v === undefined) return localStorage.getItem('rainbow-runner:' + k); localStorage.setItem('rainbow-runner:' + k, v); } catch (e) { return null; } }
  var mode = MODES[store('mode')] ? store('mode') : 'classic';
  var muted = store('muted') === '1';

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function beep(f0, f1, dur, type, vol) {
    if (muted) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
      o.type = type || 'sine';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
      g.gain.setValueAtTime(vol || 0.11, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* no audio */ }
  }
  function crashSound() {
    if (muted) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      var len = AC.sampleRate * 0.35, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var s = AC.createBufferSource(), g = AC.createGain(), f = AC.createBiquadFilter();
      s.buffer = buf; f.type = 'lowpass'; f.frequency.value = 850; g.gain.value = 0.24;
      s.connect(f); f.connect(g); g.connect(AC.destination); s.start();
    } catch (e) { /* no audio */ }
    beep(240, 45, 0.4, 'sawtooth', 0.1);
  }

  /* ---------- state ---------- */
  var S = null;
  function freshState() {
    var m = MODES[mode];
    return {
      running: false, paused: false, over: false,
      y: GROUND - PR, vy: 0, grounded: true, jumps: 0, coyote: 0, buffer: 0, holding: false,
      speed: m.speed0, distPx: 0, time: 0, score: 0, bonus: 0,
      obstacles: [], stars: [], trail: [], bursts: [],
      spawnIn: 620, shield: m.shield, invuln: 0,
      starsGot: 0, near: 0, milestone: 0, shake: 0, flash: 0, legPhase: 0
    };
  }
  S = freshState();

  function best(m) { return parseInt(store('best-' + m) || '0', 10) || 0; }
  function log(msg) { els.log.textContent = msg; }
  var bannerTimer = null;
  function banner(msg) {
    els.banner.textContent = msg;
    els.banner.classList.remove('hidden');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { els.banner.classList.add('hidden'); }, 1300);
  }
  function addScore(n, why) {
    var v = Math.round(n * MODES[mode].mult);
    S.bonus += v;
    if (why) banner(why + ' +' + v);
    return v;
  }
  function distM() { return S.distPx / 50; }

  /* ---------- spawning ---------- */
  function spawnObstacle(type, x) {
    var d = distM(), o;
    if (!type) {
      var r = Math.random();
      type = 'spike';
      if (d > 350 && r < 0.18) type = 'orb';
      else if (d > 180 && r < 0.42) type = 'shard';
      else if (d > 120 && r < 0.60) type = 'pit';
    }
    if (type === 'spike') {
      var tall = d > 260 && Math.random() < 0.45;
      o = { type: type, x: x, w: tall ? 40 + Math.random() * 26 : 32 + Math.random() * 20,
            h: tall ? 86 + Math.random() * 34 : 44 + Math.random() * 30, judged: false };
    } else if (type === 'shard') {
      o = { type: type, x: x, w: 46, h: 46, cy: GROUND - 148 - Math.random() * 42, judged: false, spin: Math.random() * 6.28 };
    } else if (type === 'orb') {
      o = { type: type, x: x, w: 52, h: 52, judged: false, roll: 0 };
    } else { /* pit */
      o = { type: type, x: x, w: 112 + Math.random() * 78, h: H - GROUND, judged: false };
    }
    S.obstacles.push(o);
    /* star arc over jumpable obstacles, sometimes */
    if (type !== 'shard' && Math.random() < 0.55) {
      var n = 5, cx = x + o.w / 2, top = (type === 'pit' ? GROUND - 92 : GROUND - o.h - 66);
      for (var i = 0; i < n; i++) {
        var t = i / (n - 1);
        S.stars.push({ x: cx + (t - 0.5) * 190, y: top + Math.pow(Math.abs(t - 0.5) * 2, 2) * 58, got: false, phase: Math.random() * 6.28 });
      }
    } else if (type === 'shard' && Math.random() < 0.6) {
      for (var j = 0; j < 4; j++) S.stars.push({ x: x - 70 + j * 52, y: GROUND - 46, got: false, phase: Math.random() * 6.28 });
    }
    return o;
  }
  function nextGap() {
    var m = MODES[mode];
    /* reaction room grows with speed; always landable between hazards */
    return Math.max(360, S.speed * (0.92 + Math.random() * 0.55) * m.gapMul);
  }

  /* ---------- jumping ---------- */
  function pressJump() {
    if (!S.running || S.paused || S.over) return false;
    S.holding = true;
    S.buffer = 0.12;
    return tryJump();
  }
  function releaseJump() {
    S.holding = false;
    if (S.running && !S.grounded && S.vy < -330) S.vy = -330; /* variable height */
  }
  function tryJump() {
    if (S.grounded || S.coyote > 0) {
      S.vy = -925; S.grounded = false; S.jumps = 1; S.coyote = 0; S.buffer = 0;
      beep(430, 760, 0.14, 'sine', 0.1);
      return true;
    }
    if (S.jumps === 1) {
      S.vy = -845; S.jumps = 2; S.buffer = 0;
      S.bursts.push({ x: PX, y: S.y + PR, age: 0 });
      beep(620, 1080, 0.16, 'triangle', 0.12);
      log('Double jump! Rainbow burst.');
      return true;
    }
    return false;
  }

  /* ---------- simulation (fixed step) ---------- */
  function overPit() {
    for (var i = 0; i < S.obstacles.length; i++) {
      var o = S.obstacles[i];
      if (o.type === 'pit' && PX + PR * 0.55 > o.x && PX - PR * 0.55 < o.x + o.w) return o;
    }
    return null;
  }
  function hitObstacle(o) {
    if (S.invuln > 0) return;
    if (S.shield) {
      S.shield = false; S.invuln = 1.4; S.flash = 0.25;
      if (o.type === 'pit') { S.vy = -880; S.jumps = 1; S.grounded = false; }
      else { S.vy = Math.min(S.vy, -560); S.jumps = Math.max(S.jumps, 1); }
      banner('◎ Shield saved you!');
      log('Your shield absorbed the hit. Keep running!');
      beep(300, 900, 0.25, 'triangle', 0.14);
      updateHud();
      return;
    }
    gameOver(o);
  }
  function step(dt) {
    var m = MODES[mode];
    S.time += dt;
    S.speed = Math.min(m.cap, S.speed + m.accel * dt);
    var dx = S.speed * dt;
    S.distPx += dx;
    S.legPhase += dt * S.speed * 0.045;
    if (S.invuln > 0) S.invuln -= dt;
    if (S.flash > 0) S.flash -= dt;
    if (S.shake > 0) S.shake -= dt;
    if (S.coyote > 0) S.coyote -= dt;
    if (S.buffer > 0) { S.buffer -= dt; if (S.buffer > 0) tryJump(); }

    /* vertical physics */
    var wasGrounded = S.grounded;
    S.vy += GRAV * dt;
    S.y += S.vy * dt;
    var pit = overPit();
    if (!pit && S.y >= GROUND - PR && S.vy >= 0) {
      if (!wasGrounded && S.buffer > 0) { S.y = GROUND - PR; S.grounded = true; S.jumps = 0; tryJump(); }
      else { S.y = GROUND - PR; S.vy = 0; S.grounded = true; S.jumps = 0; }
    } else {
      if (wasGrounded && S.vy >= 0 && pit) S.coyote = 0.09;
      S.grounded = false;
    }
    if (S.y - PR > H + 30) { hitObstacle(pit || { type: 'pit' }); if (!S.over && S.invuln > 0) S.y = GROUND - 190; return; }

    /* trail */
    S.trail.push({ x: PX - PR + 4, y: S.y + 4 });
    var maxTrail = reduced ? 14 : 34;
    while (S.trail.length > maxTrail) S.trail.shift();
    for (var ti = 0; ti < S.trail.length; ti++) S.trail[ti].x -= dx * 0.92;
    for (var bi = S.bursts.length - 1; bi >= 0; bi--) { S.bursts[bi].age += dt; if (S.bursts[bi].age > 0.55) S.bursts.splice(bi, 1); }

    /* spawning */
    S.spawnIn -= dx;
    if (S.spawnIn <= 0) {
      var o = spawnObstacle(null, viewW + 90);
      S.spawnIn = o.w + nextGap();
    }

    /* obstacles move + collide */
    for (var i = S.obstacles.length - 1; i >= 0; i--) {
      var ob = S.obstacles[i];
      ob.x -= dx + (ob.type === 'orb' ? 68 * dt : 0);
      if (ob.type === 'orb') ob.roll += (dx + 68 * dt) / 26;
      if (ob.type === 'shard') ob.spin += dt * 1.6;
      if (ob.x + ob.w < -120) { S.obstacles.splice(i, 1); continue; }
      if (S.over) return;
      /* near-miss + pass judgement */
      if (!ob.judged && ob.x + ob.w < PX - PR) {
        ob.judged = true;
        var clearance = null;
        if (ob.type === 'spike' || ob.type === 'orb') clearance = (GROUND - ob.h) - (S.y + PR);
        else if (ob.type === 'shard') clearance = (S.y - PR) - (ob.cy + ob.h / 2);
        else if (ob.type === 'pit') clearance = (GROUND) - (S.y + PR);
        if (clearance !== null && clearance >= -6 && clearance < 44 && !S.grounded) {
          S.near++; addScore(15, 'Near miss');
          log('Near miss! +' + Math.round(15 * m.mult) + ' — that was close.');
          beep(900, 1300, 0.1, 'sine', 0.08);
        }
      }
      /* collision (forgiving boxes) */
      var hit = false;
      if (ob.type === 'spike') {
        hit = PX + PR * 0.62 > ob.x + 5 && PX - PR * 0.62 < ob.x + ob.w - 5 && S.y + PR * 0.8 > GROUND - ob.h + 8;
      } else if (ob.type === 'orb') {
        var ox = ob.x + 26, oy = GROUND - 26;
        var ddx = PX - ox, ddy = S.y - oy;
        hit = ddx * ddx + ddy * ddy < Math.pow(PR * 0.82 + 23, 2);
      } else if (ob.type === 'shard') {
        var sx = ob.x + ob.w / 2;
        hit = Math.abs(PX - sx) < PR * 0.7 + 17 && Math.abs(S.y - ob.cy) < PR * 0.8 + 18;
      }
      if (hit) { hitObstacle(ob); if (S.over) return; }
    }

    /* stars */
    for (var si = S.stars.length - 1; si >= 0; si--) {
      var st = S.stars[si];
      st.x -= dx;
      if (st.x < -60) { S.stars.splice(si, 1); continue; }
      var sdx = PX - st.x, sdy = S.y - st.y;
      if (sdx * sdx + sdy * sdy < 42 * 42) {
        S.stars.splice(si, 1);
        S.starsGot++;
        addScore(25, null);
        beep(880 + (S.starsGot % 8) * 60, 1320 + (S.starsGot % 8) * 60, 0.12, 'sine', 0.09);
        if (S.starsGot % 10 === 0 && !S.shield) {
          S.shield = true;
          banner('◎ Shield earned!');
          log('Ten stars collected — shield earned.');
        } else log('★ Star collected (' + S.starsGot + ').');
        updateHud();
      }
    }

    /* milestones */
    var ms = Math.floor(distM() / 250);
    if (ms > S.milestone) {
      S.milestone = ms;
      banner('🌈 ' + (ms * 250) + ' m!');
      log((ms * 250) + ' metres! The track speeds up.');
      beep(660, 990, 0.18, 'triangle', 0.1);
    }
    S.score = Math.floor(distM() * m.mult) + S.bonus;
  }

  /* ---------- drawing ---------- */
  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }
  function starPath(x, y, r) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? r * 0.45 : r;
      var px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
  function draw() {
    var light = isLight();
    var dpr = canvas._dpr || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, canvas._offY ? canvas._offY * dpr : 0);
    ctx.scale(viewScale, viewScale);
    ctx.save();
    if (S.shake > 0 && !reduced) ctx.translate((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8);
    /* dawn sky (dusk teal in dark theme), full screen */
    var sky = ctx.createLinearGradient(0, viewTop, 0, GROUND);
    if (light) { sky.addColorStop(0, '#8fd0f2'); sky.addColorStop(0.55, '#cdeffb'); sky.addColorStop(0.85, '#ffe3c2'); sky.addColorStop(1, '#ffd9a8'); }
    else { sky.addColorStop(0, '#10233b'); sky.addColorStop(0.6, '#1d3a5f'); sky.addColorStop(0.88, '#7a4a52'); sky.addColorStop(1, '#c97a4e'); }
    ctx.fillStyle = sky; ctx.fillRect(-20, viewTop - 20, viewW + 40, GROUND - viewTop + 20);
    /* low sun on the horizon, slow parallax */
    var sunX = viewW - 160 - (S.distPx * 0.02) % 60, sunY = Math.max(viewTop + 120, GROUND - 235);
    ctx.beginPath(); ctx.arc(sunX, sunY, 58, 0, 6.29);
    ctx.fillStyle = light ? 'rgba(255,180,84,.32)' : 'rgba(255,150,90,.28)'; ctx.fill();
    ctx.beginPath(); ctx.arc(sunX, sunY, 40, 0, 6.29);
    ctx.fillStyle = light ? '#ffb454' : '#ff9a5e'; ctx.fill();
    /* distant rainbow arcs (parallax) */
    var arcOff = (S.distPx * 0.06) % 720;
    for (var a = -1; a * 720 < viewW + 360; a++) {
      var cx = a * 720 - arcOff + 360;
      for (var b = 0; b < 6; b++) {
        ctx.beginPath();
        ctx.arc(cx, GROUND + 6, 300 - b * 17, Math.PI, 2 * Math.PI);
        ctx.strokeStyle = BANDS[b];
        ctx.globalAlpha = light ? 0.55 : 0.4;
        ctx.lineWidth = 15;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    /* hills */
    ctx.fillStyle = light ? 'rgba(88,214,138,.34)' : 'rgba(46,230,200,.15)';
    var hillOff = (S.distPx * 0.25) % 360;
    ctx.beginPath(); ctx.moveTo(-20, GROUND);
    for (var hx = -1; hx * 360 < viewW + 360; hx++) ctx.arc(hx * 360 - hillOff + 180, GROUND + 78, 190, Math.PI, 2 * Math.PI);
    ctx.lineTo(viewW + 20, GROUND); ctx.closePath(); ctx.fill();
    /* clouds / sparkles */
    ctx.fillStyle = light ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.75)';
    var clOff = (S.distPx * 0.12) % 480;
    for (var c = -1; c * 480 < viewW + 480; c++) {
      var cxx = c * 480 - clOff + 200, cyy = viewTop + 92 + Math.abs(c % 2) * 46;
      ctx.beginPath();
      ctx.arc(cxx, cyy, 24, 0, 6.29); ctx.arc(cxx + 28, cyy + 4, 18, 0, 6.29); ctx.arc(cxx - 28, cyy + 5, 17, 0, 6.29);
      ctx.fill();
    }

    /* extra cloud rows and birds: tall portrait sky stays alive */
    if (viewTop < -80) {
      for (var row = 0; row < 2; row++) {
        var ry = viewTop + (GROUND - viewTop) * (0.34 + row * 0.3);
        var roff = (S.distPx * (0.08 + row * 0.05) + row * 240) % 560;
        ctx.fillStyle = light ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.5)';
        for (var rc = -1; rc * 560 < viewW + 560; rc++) {
          var rx = rc * 560 - roff + 260, rs = row ? 0.8 : 1.05;
          ctx.beginPath();
          ctx.arc(rx, ry, 24 * rs, 0, 6.29); ctx.arc(rx + 28 * rs, ry + 4 * rs, 18 * rs, 0, 6.29);
          ctx.arc(rx - 28 * rs, ry + 5 * rs, 17 * rs, 0, 6.29);
          ctx.fill();
        }
      }
      ctx.strokeStyle = light ? 'rgba(38,50,74,.55)' : 'rgba(253,243,227,.6)';
      ctx.lineWidth = 3; ctx.lineCap = 'round';
      var boff = (S.distPx * 0.18) % 700;
      for (var bd = -1; bd * 700 < viewW + 700; bd++) {
        var bx = bd * 700 - boff + 420, by = viewTop + (GROUND - viewTop) * 0.46 + Math.sin(S.time * 2 + bd) * 6;
        ctx.beginPath();
        ctx.arc(bx - 11, by, 11, Math.PI * 1.15, Math.PI * 1.85);
        ctx.arc(bx + 11, by, 11, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }

    /* ground with rainbow bands, minus pits */
    var pits = S.obstacles.filter(function (o) { return o.type === 'pit'; });
    function groundSeg(x0, x1) {
      if (x1 <= x0) return;
      /* rainbow bands run down the side of the track to the bottom edge */
      for (var g = 0; GROUND + g * 15 < viewBot + 15; g++) {
        ctx.fillStyle = BANDS[(g + S.milestone) % BANDS.length];
        ctx.globalAlpha = Math.max(0.35, 0.94 - g * 0.09);
        ctx.fillRect(x0, GROUND + g * 15, x1 - x0, 15);
      }
      ctx.globalAlpha = 1;
      /* scrolling dashes on the running line */
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      var dash = 64, off = S.distPx % dash;
      for (var dxx = x0 - off; dxx < x1; dxx += dash) {
        var sx = Math.max(x0, dxx), ex = Math.min(x1, dxx + 34);
        if (ex > sx) ctx.fillRect(sx, GROUND + 3, ex - sx, 5);
      }
    }
    var cursor = -20;
    pits.slice().sort(function (p, q) { return p.x - q.x; }).forEach(function (p) {
      groundSeg(cursor, p.x);
      /* pit: dark hole + striped warning edges */
      ctx.fillStyle = light ? '#5a4632' : '#0a1626';
      ctx.fillRect(p.x, GROUND, p.w, viewBot - GROUND + 20);
      [-1, 1].forEach(function (side) {
        var ex = side < 0 ? p.x - 10 : p.x + p.w;
        for (var s2 = 0; s2 < 4; s2++) {
          ctx.fillStyle = s2 % 2 ? '#1b1035' : '#ffe45e';
          ctx.fillRect(ex, GROUND + s2 * 13, 10, 13);
        }
      });
      cursor = p.x + p.w;
    });
    groundSeg(cursor, viewW + 20);

    /* stars */
    S.stars.forEach(function (st) {
      var bob = reduced ? 0 : Math.sin(S.time * 4 + st.phase) * 3;
      starPath(st.x, st.y + bob, 15);
      ctx.fillStyle = '#ffe45e'; ctx.fill();
      ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 2; ctx.stroke();
    });

    /* obstacles */
    S.obstacles.forEach(function (o) {
      if (o.type === 'spike') {
        var peaks = o.w > 52 ? 2 : 1;
        for (var pk = 0; pk < peaks; pk++) {
          var px0 = o.x + pk * (o.w / peaks), pw = o.w / peaks;
          ctx.beginPath();
          ctx.moveTo(px0, GROUND); ctx.lineTo(px0 + pw / 2, GROUND - o.h); ctx.lineTo(px0 + pw, GROUND);
          ctx.closePath();
          ctx.fillStyle = '#ff6b5e'; ctx.fill();
          ctx.save(); ctx.clip();
          ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 5;
          for (var sy = GROUND - o.h + 12; sy < GROUND; sy += 17) {
            ctx.beginPath(); ctx.moveTo(px0 - 4, sy); ctx.lineTo(px0 + pw + 4, sy - 9); ctx.stroke();
          }
          ctx.restore();
          ctx.strokeStyle = light ? '#8c2b21' : '#ffd9d4'; ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px0, GROUND); ctx.lineTo(px0 + pw / 2, GROUND - o.h); ctx.lineTo(px0 + pw, GROUND);
          ctx.stroke();
        }
      } else if (o.type === 'orb') {
        var ox = o.x + 26, oy = GROUND - 26;
        ctx.beginPath(); ctx.arc(ox, oy, 25, 0, 6.29);
        ctx.fillStyle = '#4da3ff'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(ox, oy, 15, o.roll, o.roll + 4.2); ctx.stroke();
        ctx.beginPath(); ctx.arc(ox, oy, 6, 0, 6.29); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.strokeStyle = light ? '#1d4e89' : '#cfe8ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(ox, oy, 25, 0, 6.29); ctx.stroke();
      } else if (o.type === 'shard') {
        var sx2 = o.x + o.w / 2;
        ctx.save(); ctx.translate(sx2, o.cy); ctx.rotate(reduced ? 0 : Math.sin(o.spin) * 0.22);
        ctx.beginPath();
        ctx.moveTo(0, -24); ctx.lineTo(19, 0); ctx.lineTo(0, 24); ctx.lineTo(-19, 0); ctx.closePath();
        ctx.fillStyle = '#5b8def'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.stroke();
        ctx.fillStyle = '#fff';
        [[0, -11], [-8, 3], [8, 3], [0, 12]].forEach(function (pt) {
          ctx.beginPath(); ctx.arc(pt[0], pt[1], 3, 0, 6.29); ctx.fill();
        });
        ctx.restore();
        /* dashed guide showing the safe lane under it */
        ctx.strokeStyle = light ? 'rgba(27,16,53,.4)' : 'rgba(255,255,255,.4)';
        ctx.setLineDash([5, 6]); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(sx2, o.cy + 30); ctx.lineTo(sx2, GROUND - 4); ctx.stroke();
        ctx.setLineDash([]);
      }
    });

    /* rainbow trail */
    if (S.trail.length > 1) {
      for (var tb = 0; tb < 6; tb++) {
        ctx.beginPath();
        for (var tp = 0; tp < S.trail.length; tp++) {
          var p = S.trail[tp], yy = p.y - 14 + tb * 5.4;
          if (tp === 0) ctx.moveTo(p.x, yy); else ctx.lineTo(p.x, yy);
        }
        ctx.strokeStyle = BANDS[tb];
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = 4.6;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    /* double-jump bursts */
    S.bursts.forEach(function (bu) {
      var r = 12 + bu.age * 95;
      for (var bb = 0; bb < 4; bb++) {
        ctx.beginPath();
        ctx.arc(bu.x, bu.y, Math.max(2, r - bb * 7), 0.15 * Math.PI, 0.85 * Math.PI);
        ctx.strokeStyle = BANDS[bb];
        ctx.globalAlpha = Math.max(0, 0.9 - bu.age * 1.6);
        ctx.lineWidth = 5;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    });

    /* runner: round prism sprite with coral scarf */
    var blink = S.invuln > 0 && Math.floor(S.time * 14) % 2 === 0;
    ctx.save();
    ctx.translate(PX, S.y);
    if (!S.grounded) ctx.rotate(Math.max(-0.28, Math.min(0.4, S.vy / 2600)));
    if (blink) ctx.globalAlpha = 0.45;
    /* scarf */
    var flap = reduced ? 0 : Math.sin(S.legPhase * 2.2) * 5;
    ctx.beginPath();
    ctx.moveTo(-14, -4); ctx.lineTo(-46, 2 + flap); ctx.lineTo(-15, 9); ctx.closePath();
    ctx.fillStyle = '#ff6b5e'; ctx.fill();
    /* legs */
    ctx.strokeStyle = light ? '#1b1035' : '#fff';
    ctx.lineWidth = 5; ctx.lineCap = 'round';
    var l1 = S.grounded ? Math.sin(S.legPhase) * 13 : 9;
    var l2 = S.grounded ? Math.sin(S.legPhase + Math.PI) * 13 : -7;
    ctx.beginPath(); ctx.moveTo(-5, 16); ctx.lineTo(-5 + l1, 27); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(7, 16); ctx.lineTo(7 + l2, 27); ctx.stroke();
    /* body */
    var body = ctx.createLinearGradient(-PR, -PR, PR, PR);
    body.addColorStop(0, '#ffffff'); body.addColorStop(0.55, '#ffe9f4'); body.addColorStop(1, '#cfe8ff');
    ctx.beginPath(); ctx.arc(0, 0, PR, 0, 6.29);
    ctx.fillStyle = body; ctx.fill();
    ctx.strokeStyle = '#2f6fd6'; ctx.lineWidth = 3; ctx.stroke();
    /* prism facet + eye + smile */
    ctx.beginPath();
    ctx.moveTo(-4, -PR + 3); ctx.lineTo(PR - 5, 2); ctx.lineTo(-8, PR - 6); ctx.closePath();
    ctx.fillStyle = 'rgba(47,111,214,.25)'; ctx.fill();
    ctx.beginPath(); ctx.arc(8, -5, 3.4, 0, 6.29); ctx.fillStyle = '#1b1035'; ctx.fill();
    ctx.beginPath(); ctx.arc(9.2, -6.2, 1.2, 0, 6.29); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.beginPath(); ctx.arc(9, 3, 6, 0.15 * Math.PI, 0.75 * Math.PI);
    ctx.strokeStyle = '#1b1035'; ctx.lineWidth = 2.4; ctx.stroke();
    ctx.beginPath(); ctx.arc(15, 3, 4, 0, 6.29); ctx.fillStyle = 'rgba(255,94,168,.65)'; ctx.fill();
    /* headband */
    ctx.beginPath(); ctx.arc(0, -3, PR - 1, Math.PI * 1.08, Math.PI * 1.92);
    ctx.strokeStyle = '#ff5ea8'; ctx.lineWidth = 6; ctx.stroke();
    ctx.restore();

    /* shield ring */
    if (S.shield) {
      ctx.beginPath(); ctx.arc(PX, S.y, PR + 11, 0, 6.29);
      ctx.strokeStyle = '#2ee6c8'; ctx.lineWidth = 3.5;
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = reduced ? 0 : -S.time * 40;
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (S.flash > 0) {
      ctx.fillStyle = 'rgba(46,230,200,' + (S.flash * 0.9) + ')';
      ctx.fillRect(-20, viewTop - 20, viewW + 40, viewBot - viewTop + 40);
    }
    ctx.restore();
  }

  /* ---------- UI flow ---------- */
  function updateHud() {
    els.score.textContent = Math.floor(S.score);
    els.dist.textContent = Math.floor(distM()) + ' m';
    els.stars.textContent = '★ ' + S.starsGot;
    els.shield.textContent = S.shield ? '◎ SHIELD ON' : 'NO SHIELD';
    els.hudModeName.textContent = MODES[mode].label;
    els.hudModeSub.textContent = 'Best ' + best(mode);
  }
  function updateRecord() {
    els.record.textContent = 'Best — Gentle ' + best('gentle') + ' · Classic ' + best('classic') + ' · Spectrum ' + best('spectrum');
  }
  var MODE_DESC = {
    gentle: 'Gentle: slower track, shield fitted from the start.',
    classic: 'Classic: the pure run at full speed.',
    spectrum: 'Spectrum ×1.5: everything faster, score and a half.'
  };
  function setMode(m) {
    if (!MODES[m]) return;
    mode = m; store('mode', m);
    var btns = document.querySelectorAll('[data-mode]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-mode') === m;
      btns[i].classList.toggle('active', on);
      btns[i].setAttribute('aria-pressed', String(on));
    }
    if (els.modeDesc) els.modeDesc.textContent = MODE_DESC[m];
  }
  function showHud(on) {
    els.hudMode.classList.toggle('hidden', !on);
    els.scoreboard.classList.toggle('hidden', !on);
    els.btnPause.classList.toggle('hidden', !on);
    els.btnSound.classList.toggle('hidden', !on);
    els.btnJump.classList.toggle('hidden', !(on && coarse));
  }
  function showStart() {
    S.running = false;
    showHud(false);
    els.banner.classList.add('hidden');
    els.overlay.classList.add('hidden');
    els.start.classList.remove('hidden');
    updateRecord();
    draw();
  }
  function startRun() {
    S = freshState();
    S.running = true;
    els.start.classList.add('hidden');
    els.overlay.classList.add('hidden');
    showHud(true);
    log('Run! Tap, click or press Space to jump — hold for higher, again in the air to double-jump.');
    updateHud(); draw();
  }
  function pauseGame(on) {
    if (!S.running || S.over) return;
    S.paused = on === undefined ? !S.paused : on;
    if (S.paused) {
      els.ovTitle.textContent = 'Paused';
      els.ovName.textContent = 'Catch your breath';
      els.ovText.textContent = 'The rainbow waits for you. Resume when ready — Esc or the button below.';
      els.ovStats.innerHTML = '<dt>Score</dt><dd>' + Math.floor(S.score) + '</dd><dt>Distance</dt><dd>' + Math.floor(distM()) + ' m</dd>';
      els.ovMain.textContent = 'Resume';
      els.overlay.classList.remove('hidden');
    } else {
      els.overlay.classList.add('hidden');
    }
  }
  function gameOver(cause) {
    S.over = true; S.running = false; S.shake = reduced ? 0 : 0.4;
    crashSound();
    var score = Math.floor(S.score);
    var isBest = score > best(mode);
    if (isBest) store('best-' + mode, String(score));
    var what = cause.type === 'pit' ? 'You tumbled into a pit in the spectrum.'
      : cause.type === 'shard' ? 'A floating shard clipped you mid-leap — stay low under those.'
      : cause.type === 'orb' ? 'A rolling orb bowled you over.'
      : 'A crystal spike stopped the run.';
    els.ovTitle.textContent = MODES[mode].label + (isBest ? ' · New best!' : '');
    els.ovName.textContent = 'Run over — ' + Math.floor(distM()) + ' m';
    els.ovText.textContent = what + ' The rainbow is still there whenever you are ready to run it again.';
    els.ovStats.innerHTML =
      '<dt>Score</dt><dd>' + score + '</dd>' +
      '<dt>Distance</dt><dd>' + Math.floor(distM()) + ' m</dd>' +
      '<dt>Stars</dt><dd>★ ' + S.starsGot + '</dd>' +
      '<dt>Near misses</dt><dd>' + S.near + '</dd>' +
      '<dt>Best (' + MODES[mode].label + ')</dt><dd>' + best(mode) + '</dd>';
    els.ovMain.textContent = 'Run again';
    els.overlay.classList.remove('hidden');
    log('Run over at ' + Math.floor(distM()) + ' metres. Score ' + score + '.');
    updateHud(); draw();
  }

  /* ---------- main loop ---------- */
  var last = null, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (last === null) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    if (S.running && !S.paused && !S.over) {
      acc += dt;
      while (acc >= STEP) { step(STEP); acc -= STEP; if (S.over) { acc = 0; break; } }
      updateHud();
    }
    draw();
  }
  requestAnimationFrame(frame);

  /* ---------- input ---------- */
  function isJumpKey(e) { return e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Enter'; }
  document.addEventListener('keydown', function (e) {
    if (e.code === 'KeyM') { toggleSound(); return; }
    if (e.code === 'Escape' && fsElement()) return; /* Esc exits fullscreen, no pause */
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (S.running && !S.over) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (isJumpKey(e)) {
      if (!els.start.classList.contains('hidden')) return; /* let buttons work */
      if (S.paused) return;
      if (!e.repeat) pressJump();
      e.preventDefault();
    }
  });
  document.addEventListener('keyup', function (e) { if (isJumpKey(e)) releaseJump(); });
  canvas.addEventListener('pointerdown', function (e) { e.preventDefault(); pressJump(); });
  /* JUMP button (touch only): ghost at rest, solid while held; same press as a tap */
  els.btnJump.addEventListener('pointerdown', function (e) {
    e.preventDefault(); e.stopPropagation();
    els.btnJump.classList.add('on'); pressJump();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
    els.btnJump.addEventListener(ev, function () { els.btnJump.classList.remove('on'); });
  });
  /* fullscreen: red button inside the game, also in the menu.
     iPhone Safari has no element fullscreen: button hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { els.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) els.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  els.btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { els.btnFs.classList.add('hidden'); });
    } catch (err) { els.btnFs.classList.add('hidden'); }
  });
  window.addEventListener('pointerup', releaseJump);
  window.addEventListener('pointercancel', releaseJump);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && S.running && !S.paused && !S.over) pauseGame(true);
  });

  function toggleSound() {
    muted = !muted;
    store('muted', muted ? '1' : '0');
    els.btnSound.setAttribute('aria-pressed', String(!muted));
    els.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    els.btnSound.classList.toggle('muted', muted);
    if (!muted) beep(660, 880, 0.1, 'sine', 0.08);
  }
  els.btnSound.addEventListener('click', toggleSound);
  if (muted) { els.btnSound.setAttribute('aria-pressed', 'false'); els.btnSound.setAttribute('aria-label', 'Sound off'); els.btnSound.classList.add('muted'); }
  els.btnPause.addEventListener('click', function () { pauseGame(); });
  els.btnPlay.addEventListener('click', startRun);
  els.ovMain.addEventListener('click', function () { if (S.paused) pauseGame(false); else startRun(); });
  els.ovMenu.addEventListener('click', showStart);
  var modeBtns = document.querySelectorAll('[data-mode]');
  for (var i = 0; i < modeBtns.length; i++) {
    modeBtns[i].addEventListener('click', function () { setMode(this.getAttribute('data-mode')); });
  }
  setMode(mode);
  updateRecord();
  resize();
  draw();

  /* ---------- test / screenshot hooks ---------- */
  window.RainbowRunner = {
    arrange: function (kind) {
      if (kind === 'gentle') setMode('gentle');
      else if (kind === 'spectrum') setMode('spectrum');
      else setMode('classic');
      startRun();
      S.distPx = 620 * 50; S.time = 42; S.milestone = 2;
      S.speed = 450;
      S.y = GROUND - 230; S.vy = -620; S.grounded = false; S.jumps = 1;
      S.starsGot = 7; S.near = 3; S.bonus = 290;
      S.obstacles = []; S.stars = []; S.trail = [];
      for (var t = 0; t < 30; t++) S.trail.push({ x: PX - 18 - t * 9, y: S.y + 26 + Math.sin(t * 0.5) * 7 });
      spawnObstacle('spike', 760);
      spawnObstacle('shard', 925);
      spawnObstacle('orb', 470);
      S.stars = [];
      for (var s3 = 0; s3 < 5; s3++) S.stars.push({ x: 590 + s3 * 52, y: GROUND - 235 + Math.pow(Math.abs(s3 - 2), 2) * 13, got: false, phase: s3 });
      if (kind === 'gentle') S.shield = true;
      S.spawnIn = 99999;
      S.score = Math.floor(distM() * MODES[mode].mult) + S.bonus;
      updateHud(); draw();
      if (kind === 'over') { S.score = 1240; gameOver({ type: 'spike' }); }
      return this.state();
    },
    state: function () {
      return {
        mode: mode, running: S.running, paused: S.paused, over: S.over,
        score: Math.floor(S.score), dist: Math.floor(distM()), speed: Math.round(S.speed),
        y: Math.round(S.y), vy: Math.round(S.vy), grounded: S.grounded, jumps: S.jumps,
        shield: S.shield, stars: S.starsGot, near: S.near,
        obstacles: S.obstacles.map(function (o) { return { type: o.type, x: Math.round(o.x), w: Math.round(o.w), h: Math.round(o.h) }; }),
        best: best(mode)
      };
    },
    jump: function () { return pressJump(); },
    release: function () { releaseJump(); },
    spawn: function (type, x) { var o = spawnObstacle(type, x === undefined ? viewW + 90 : x); S.spawnIn = 99999; return o.type; }
  };
})();
