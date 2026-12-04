'use strict';
/*
 * Finger Foot — football vu du dessus, contrôlé avec deux doigts.
 * Unités du monde : mètres. Terrain : x ∈ [0, FW], y ∈ [0, FL].
 * L'équipe 0 (bleue, celle du joueur) attaque vers y = 0, l'équipe 1 (rouge) vers y = FL.
 * Angle de cap `a` : direction (cos a, sin a) avec y vers le bas (sens horaire positif).
 */

// ---------- Constantes ----------
const FW = 68, FL = 105;
const CX = FW / 2;
const GOAL_HW = 3.66, GOAL_H = 2.44;
const BALL_DECEL = 4.5;          // décélération au sol (m/s²)
const USER_MAX_SPEED = 15;
const AI_SPEED = 7.0;
const AI_DRIBBLE_SPEED = 5.0;
const MATCH_LEN = 240;
const SHOT_RANGE = 28;            // au-delà, une frappe forte devient une passe longue           // secondes réelles
const TEAM_COLORS = [
  { shirt: '#2b6cff', dark: '#173f99', gk: '#22c55e' },
  { shirt: '#e63946', dark: '#8f1d27', gk: '#f59e0b' },
];
// Positions de base pour l'équipe qui défend en bas (équipe 0). L'équipe 1 est en miroir.
const FORMATION = [
  { role: 'GK', x: 0.50, y: 0.965 },
  { role: 'DF', x: 0.30, y: 0.80 },
  { role: 'DF', x: 0.70, y: 0.80 },
  { role: 'MF', x: 0.50, y: 0.66 },
  { role: 'FW', x: 0.28, y: 0.55 },
  { role: 'FW', x: 0.72, y: 0.55 },
];

// Stratégies collectives, choisies à chaque arrêt de jeu.
// width : écartement, push/drop : montée avec / repli sans ballon, line : hauteur du bloc,
// compact : rapprochement vers le porteur, pressers : joueurs qui harcèlent le porteur.
const TACTICS = {
  equilibre: { name: 'Équilibré', icon: '⚖️', desc: 'Chacun tient son poste, l\'équipe monte et recule ensemble.',
    width: 1, wingW: 1, push: 9, drop: 3, line: 0, compact: 0.1, pressers: 1, tackle: 0, fwRun: 6, fwHold: false },
  possession: { name: 'Possession', icon: '🔁', desc: 'Jeu court : les partenaires viennent près du porteur pour offrir des passes sûres.',
    width: 0.8, wingW: 0.85, push: 6, drop: 3, line: 0, compact: 0.35, pressers: 1, tackle: 0, fwRun: 2, fwHold: false, safe: true },
  ailes: { name: 'Sur les ailes', icon: '↔️', desc: 'Les attaquants écartent le jeu le long des lignes pour ouvrir l\'axe.',
    width: 1.15, wingW: 1.65, push: 10, drop: 3, line: 0, compact: 0, pressers: 1, tackle: 0, fwRun: 9, fwHold: false },
  contre: { name: 'Contre-attaque', icon: '⚡', desc: 'Les attaquants restent devant, prêts pour la passe en profondeur.',
    width: 1, wingW: 1.1, push: 12, drop: 7, line: -3, compact: 0, pressers: 1, tackle: 0, fwRun: 14, fwHold: true },
  pressing: { name: 'Pressing', icon: '🔥', desc: 'Tout le bloc monte, deux joueurs harcèlent le porteur adverse.',
    width: 0.95, wingW: 1, push: 10, drop: -2, line: 7, compact: 0.1, pressers: 2, tackle: 0.12, fwRun: 6, fwHold: false },
  blocbas: { name: 'Bloc bas', icon: '🧱', desc: 'L\'équipe défend groupée devant sa surface et relance en contre.',
    width: 0.85, wingW: 0.9, push: 6, drop: 9, line: -10, compact: 0.05, pressers: 1, tackle: 0.05, fwRun: 8, fwHold: false },
};
const TACTIC_KEYS = Object.keys(TACTICS);

// ---------- Utilitaires ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hypot = Math.hypot;
const rand = (a, b) => a + Math.random() * (b - a);
const angNorm = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const angDiff = (from, to) => angNorm(to - from);
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y);
const ownGoalY = (team) => (team === 0 ? FL : 0);
const attackGoalY = (team) => (team === 0 ? 0 : FL);
const attackDir = (team) => (team === 0 ? -1 : 1);

// ---------- Canvas ----------
const cvs = document.getElementById('game');
const ctx = cvs.getContext('2d');
let SW = 0, SH = 0, DPR = 1, PPM = 20;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  SW = window.innerWidth; SH = window.innerHeight;
  cvs.width = Math.round(SW * DPR); cvs.height = Math.round(SH * DPR);
  cvs.style.width = SW + 'px'; cvs.style.height = SH + 'px';
  PPM = Math.min(SH / 34, SW / 17);
}
window.addEventListener('resize', resize);
resize();

// ---------- État ----------
const state = {
  mode: 'intro', score: [0, 0], time: 0, pause: 0, pendingKickoff: null,
  msg: '', msgT: 0, kickFx: null, switchCd: 0,
  tactic: ['equilibre', 'equilibre'], tacticsOpen: false, tacticsT: 0, passHint: null, arrowHits: [],
};
const tac = (team) => TACTICS[state.tactic[team]];
let players = [];
let user = null;
const ball = { x: CX, y: FL / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: null, lastTouch: 0,
  lockPlayer: null, lockT: 0, shot: false, target: null, checked: new Set(), push: 0 };
const cam = { x: CX, y: FL / 2, a: -Math.PI / 2, zoom: 1 };

function makePlayers() {
  players = [];
  for (let team = 0; team < 2; team++) {
    FORMATION.forEach((f, i) => {
      const hx = team === 0 ? f.x * FW : (1 - f.x) * FW;
      const hy = team === 0 ? f.y * FL : (1 - f.y) * FL;
      players.push({
        team, role: f.role, num: i + 1, hx, hy,
        x: hx, y: hy, vx: 0, vy: 0, a: team === 0 ? -Math.PI / 2 : Math.PI / 2,
        speed: 0, anim: Math.random() * 6, stun: 0, slide: 0, slideA: 0,
        tackleCd: 0, decT: 0, hold: 0, receiving: 0,
      });
    });
  }
}

function showMsg(text, dur = 1.4) { state.msg = text; state.msgT = dur; }

function kickoff(team) {
  players.forEach((p) => {
    p.x = p.hx; p.y = p.hy; p.vx = p.vy = 0; p.speed = 0;
    p.stun = p.slide = 0; p.receiving = 0; p.hold = 0;
    p.a = p.team === 0 ? -Math.PI / 2 : Math.PI / 2;
  });
  ball.x = CX; ball.y = FL / 2; ball.z = ball.vx = ball.vy = ball.vz = 0;
  ball.shot = false; ball.checked.clear();
  const kicker = players.find((p) => p.team === team && p.role === 'MF');
  kicker.x = CX; kicker.y = FL / 2 - attackDir(team) * 0.8;
  ball.owner = kicker; ball.lastTouch = team;
  setUser(team === 0 ? kicker : players.find((p) => p.team === 0 && p.role === 'MF'));
  user.a = -Math.PI / 2;
  cam.x = user.x; cam.y = user.y; cam.a = user.a;
  state.pause = 0.8;
  openTactics('Coup d\'envoi');
}

// Oriente un joueur vers le but adverse (à la réception du ballon).
function faceGoal(p) { p.a = Math.atan2(attackGoalY(p.team) - p.y, CX - p.x); }

// Surface de réparation du gardien (avec la marge pour sortir).
function inBoxOf(gk, x, y, margin = 0) {
  const gy = ownGoalY(gk.team);
  return Math.abs(x - CX) < 20.16 + margin && Math.abs(y - gy) < 16.5 + margin;
}

function setUser(p) {
  if (user === p) return;
  if (user) user.receiving = 0;
  user = p;
  user.speed = Math.max(0, user.vx * Math.cos(user.a) + user.vy * Math.sin(user.a));
}

function startMatch() {
  makePlayers();
  state.score = [0, 0]; state.time = 0; state.mode = 'play';
  state.tactic = ['equilibre', 'equilibre'];
  kickoff(0);
  showMsg('Coup d\'envoi !', 1.5);
}

// ---------- Ballon ----------
function kickBall(p, vx, vy, vz, isShot) {
  ball.owner = null;
  ball.vx = vx; ball.vy = vy; ball.vz = vz; ball.z = Math.max(ball.z, 0.05);
  ball.lockPlayer = p; ball.lockT = 0.3;
  ball.lastTouch = p.team; ball.shot = !!isShot; ball.checked.clear(); ball.target = null;
  p.hold = 0;
}
function passSpeed(d) { const arrive = 5; return Math.sqrt(arrive * arrive + 2 * BALL_DECEL * d); }

function passTo(p, mate, scale = 1) {
  const lead = 0.5;
  const tx = mate.x + mate.vx * lead, ty = mate.y + mate.vy * lead;
  const d = hypot(tx - ball.x, ty - ball.y) || 1;
  const s = passSpeed(d) * scale;
  kickBall(p, (tx - ball.x) / d * s, (ty - ball.y) / d * s, 0, false);
  ball.target = mate; ball.grace = 0.25;
  const pa = Math.atan2(ty - ball.y, tx - ball.x);
  // Le passeur fait un appel de balle vers l'avant (une-deux).
  if (p.role !== 'GK') {
    const dir = attackDir(p.team);
    p.runT = 2.4; p.runX = clamp(p.x + (CX - p.x) * 0.25, 4, FW - 4); p.runY = clamp(p.y + dir * 14, 6, FL - 6);
  }
  if (mate.team === 0) {
    // Le receveur devient le joueur contrôlé, face au ballon.
    setUser(mate);
    mate.a = Math.atan2(ball.y - mate.y, ball.x - mate.x); mate.speed = 0; mate.receiving = 3;
    state.switchCd = 1.5;
  }
  return pa;
}

function updateBall(dt) {
  if (ball.lockT > 0) ball.lockT -= dt;
  if (ball.grace > 0) ball.grace -= dt;
  const o = ball.owner;
  if (o) {
    // Conduite de balle : le ballon reste devant les pieds, poussé à chaque foulée.
    ball.push = Math.max(0, ball.push - dt * 1.6);
    const off = 0.65 + ball.push;
    const tx = o.x + Math.cos(o.a) * off, ty = o.y + Math.sin(o.a) * off;
    const k = 1 - Math.exp(-30 * dt);
    ball.x += (tx - ball.x) * k; ball.y += (ty - ball.y) * k;
    ball.vx = o.vx; ball.vy = o.vy; ball.z = 0; ball.vz = 0;
    return;
  }
  const tg = ball.target;
  if (tg && !ball.shot) {
    // Passe : le ballon s'ajuste pour arriver dans les pieds du receveur.
    const fx = tg.x + Math.cos(tg.a) * 0.5, fy = tg.y + Math.sin(tg.a) * 0.5;
    const dx = fx - ball.x, dy = fy - ball.y, d = hypot(dx, dy);
    const sp = hypot(ball.vx, ball.vy);
    if (d < 0.4 || tg.stun > 0) ball.target = tg.stun > 0 ? null : tg;
    else if (sp > 0.1) {
      const cur = Math.atan2(ball.vy, ball.vx);
      const na = cur + clamp(angDiff(cur, Math.atan2(dy, dx)), -2.5 * dt, 2.5 * dt);
      const ns = Math.max(sp, Math.min(4.5, d * 2 + 1.5));
      ball.vx = Math.cos(na) * ns; ball.vy = Math.sin(na) * ns;
    }
  }
  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  if (ball.z > 0 || ball.vz > 0) {
    ball.vz -= 9.8 * dt; ball.z += ball.vz * dt;
    if (ball.z <= 0) { ball.z = 0; ball.vz = ball.vz < -2 ? -ball.vz * 0.45 : 0; }
  }
  const sp = hypot(ball.vx, ball.vy);
  if (sp > 0) {
    const dec = ball.z > 0.05 ? sp * 0.12 : BALL_DECEL + sp * 0.04;
    const ns = Math.max(0, sp - dec * dt);
    ball.vx *= ns / sp; ball.vy *= ns / sp;
  }
  if (sp < 9) ball.shot = false;
}

function checkBallOut() {
  if (state.pause > 0) return;
  const { x, y, z } = ball;
  if (y < 0 || y > FL) {
    const scorer = y < 0 ? 0 : 1;
    if (Math.abs(x - CX) < GOAL_HW && z < GOAL_H) { goal(scorer); return; }
    // Sortie de but : corner ou six mètres.
    const defending = y < 0 ? 1 : 0;
    if (ball.lastTouch === defending) {
      const cx = x < CX ? 0.6 : FW - 0.6, cy = y < 0 ? 0.6 : FL - 0.6;
      restart(1 - defending, cx, cy, 'Corner');
    } else {
      const gk = players.find((p) => p.team === defending && p.role === 'GK');
      restart(defending, CX + (x < CX ? -6 : 6), y < 0 ? 5.5 : FL - 5.5, 'Six mètres', gk);
    }
    return;
  }
  if (x < 0 || x > FW) {
    restart(1 - ball.lastTouch, x < 0 ? 0.5 : FW - 0.5, clamp(y, 1, FL - 1), 'Touche');
  }
}

function restart(team, x, y, label, forced) {
  let taker = forced;
  if (!taker) {
    let best = 1e9;
    players.forEach((p) => {
      if (p.team !== team || p.role === 'GK') return;
      const d = hypot(p.x - x, p.y - y);
      if (d < best) { best = d; taker = p; }
    });
  }
  ball.x = x; ball.y = y; ball.z = ball.vx = ball.vy = ball.vz = 0; ball.shot = false;
  taker.a = Math.atan2(FL / 2 - y, CX - x);
  taker.x = x - Math.cos(taker.a) * 0.65; taker.y = y - Math.sin(taker.a) * 0.65;
  taker.vx = taker.vy = 0; taker.speed = 0; taker.hold = 0; taker.decT = 0.6;
  ball.owner = taker; ball.lastTouch = team;
  players.forEach((p) => {
    if (p.team !== team && hypot(p.x - x, p.y - y) < 5) {
      const d = hypot(p.x - x, p.y - y) || 1;
      p.x = x + (p.x - x) / d * 5; p.y = y + (p.y - y) / d * 5;
    }
  });
  if (team === 0 && taker.role !== 'GK') { setUser(taker); user.a = taker.a; }
  state.pause = 0.9;
  showMsg(label, 1.1);
  openTactics(label);
}

function goal(team) {
  state.score[team]++;
  showMsg(team === 0 ? 'BUT !' : 'But adverse…', 2.2);
  if (navigator.vibrate) navigator.vibrate(team === 0 ? [80, 60, 80] : 60);
  state.pause = 2.2;
  state.pendingKickoff = 1 - team;
  ball.vx *= 0.2; ball.vy *= 0.2;
}

// ---------- Contrôles tactiles (pointer events) ----------
const pointers = new Map();
let lastStrideFoot = null;
const footHome = { L: { x: 0.42, y: 0.72 }, R: { x: 0.58, y: 0.72 } };
const footOffset = { L: 0, R: 0 };   // pour l'animation des jambes du joueur contrôlé

function onPointerDown(e) {
  if (state.mode !== 'play') return;
  e.preventDefault();
  try { cvs.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  if (hitCompassBtn(e.clientX, e.clientY)) {
    pointers.set(e.pointerId, { id: e.pointerId, ui: true, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, foot: 'L' });
    return;
  }
  let foot;
  const others = [...pointers.values()];
  if (e.pointerType === 'mouse') foot = lastStrideFoot === 'L' ? 'R' : 'L';
  else if (others.length) foot = others[0].foot === 'L' ? 'R' : 'L';
  else {
    const dL = hypot(e.clientX - footHome.L.x * SW, e.clientY - footHome.L.y * SH);
    const dR = hypot(e.clientX - footHome.R.x * SW, e.clientY - footHome.R.y * SH);
    foot = dL < dR ? 'L' : 'R';
  }
  const t = performance.now();
  pointers.set(e.pointerId, { id: e.pointerId, foot, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY,
    t, t0: t, maxMove: 0, phase: 'none', segX: e.clientX, segY: e.clientY, segT: t, kicked: false, eff: 1 });
}

function onPointerMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p || state.mode !== 'play') return;
  e.preventDefault();
  if (p.ui) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (evs.length ? evs : [e])) handleMove(p, ev.clientX, ev.clientY, performance.now());
}

function handleMove(p, x, y, t) {
  const dx = x - p.x, dy = y - p.y;
  if (Math.abs(dx) + Math.abs(dy) < 0.5) return;
  let ph = p.phase;
  if (dy > 0 && dy >= Math.abs(dx) * 0.3) ph = 'back';
  else if (dy < 0 && -dy >= Math.abs(dx) * 0.5) ph = 'fwd';
  if (ph !== p.phase) {
    p.phase = ph; p.segX = p.x; p.segY = p.y; p.segT = p.t; p.kicked = false;
    if (ph === 'back') strideStart(p);
  }
  if (state.pause <= 0 && user && user.stun <= 0 && user.slide <= 0) {
    // Mouvement de "jambe" : vers l'arrière = propulsion, latéral = rotation.
    if (dy > -0.5 * Math.abs(dx)) {
      if (dy > 0) user.speed = Math.min(USER_MAX_SPEED, user.speed + (dy / SH) * 50 * p.eff);
      user.a = angNorm(user.a - (dx / SW) * 2.4);
    }
  }
  p.x = x; p.y = y; p.t = t;
  p.maxMove = Math.max(p.maxMove, hypot(x - p.sx, y - p.sy));
  footHome[p.foot].x = x / SW; footHome[p.foot].y = y / SH;
  if (p.phase === 'fwd' && !p.kicked) checkKick(p, t, false);
}

function strideStart(p) {
  p.eff = p.foot !== lastStrideFoot ? 1 : 0.4;  // alterner les doigts = courir efficacement
  lastStrideFoot = p.foot;
  if (user && ball.owner === user && user.speed > 1.5) ball.push = 0.55;
}

function onPointerUp(e) {
  const p = pointers.get(e.pointerId);
  if (!p) return;
  pointers.delete(e.pointerId);
  if (state.mode !== 'play') return;
  const now = performance.now();
  if (p.ui) {
    if (hitCompassBtn(e.clientX, e.clientY)) toggleCompass();
    return;
  }
  if (p.phase === 'fwd' && !p.kicked) checkKick(p, now, true);
  // Tap court et presque immobile : tacle sur un adversaire ou double tap pour feinter.
  if (p.maxMove < 24 && now - p.t0 < 400) handleTap(p.sx, p.sy, now);
}

// ---------- Tap : tacle ciblé et feinte ----------
let lastTap = null;
function handleTap(x, y, t) {
  if (!user || state.pause > 0 || user.stun > 0 || user.slide > 0) return;
  if (ball.owner === user) {
    // Tap sur un partenaire (ou sur sa flèche au bord de l'écran) : passe directe.
    const reachM = Math.max(46, 1.6 * PPM * cam.zoom);
    let mate = null, md = 1e9;
    players.forEach((m) => {
      if (m.team !== 0 || m === user) return;
      const sp = worldToScreen(m.x, m.y);
      const d = hypot(sp.x - x, sp.y - y);
      if (d < reachM && d < md) { md = d; mate = m; }
    });
    state.arrowHits.forEach((h) => {
      const d = hypot(h.x - x, h.y - y);
      if (d < 40 && d < md) { md = d; mate = h.p; }
    });
    if (mate) { lastTap = null; userPassTo(mate); return; }
    if (lastTap && t - lastTap.t < 350 && hypot(x - lastTap.x, y - lastTap.y) < 90) {
      lastTap = null;
      userFeint(x < SW / 2 ? -1 : 1);
    } else lastTap = { x, y, t };
    return;
  }
  lastTap = null;
  // Adversaire le plus proche du doigt à l'écran (le porteur du ballon est prioritaire).
  const reach = Math.max(60, 2.2 * PPM * cam.zoom);
  let best = null, bd = 1e9;
  players.forEach((o) => {
    if (o.team !== 1) return;
    const sp = worldToScreen(o.x, o.y);
    let d = hypot(sp.x - x, sp.y - y);
    if (d > reach) return;
    if (o === ball.owner) d -= 25;
    if (d < bd) { bd = d; best = o; }
  });
  // Pas d'adversaire sous le doigt : un tap n'importe où tacle le porteur adverse à portée.
  if (!best) { const c = tackleChance(); if (c) best = c.o; }
  if (best) tapTackle(best);
}

function tapTackle(o) {
  if (o.role === 'GK' && ball.owner === o) { showMsg('Le gardien a le ballon en main', 0.9); return; }
  const d = dist(user, o);
  if (d > 7) { showMsg('Trop loin pour tacler', 0.7); return; }
  const tx = o.x + o.vx * 0.2, ty = o.y + o.vy * 0.2;
  const a = Math.atan2(ty - user.y, tx - user.x);
  user.slide = 0.45; user.slideA = a; user.a = a; user.speed = 0;
  user.slidePeak = clamp((hypot(tx - user.x, ty - user.y) - 0.9) / 0.225, 9, 26);
  user.slideTarget = o; user.slideExtra = 0.3;
  state.kickFx = { label: 'TACLE', power: 1, t: 0.6 };
}

function userFeint(side) {
  if (user.feintCd > 0) return;
  user.feint = 0.28; user.feintCd = 0.9;
  user.feintA = angNorm(user.a + side * Math.PI / 2);
  let fooled = 0;
  players.forEach((o) => {
    if (o.team !== 1 || o.role === 'GK' || dist(o, user) > 4.5) return;
    o.tackleCd = Math.max(o.tackleCd, 1.3);
    if (Math.random() < 0.75) { o.stun = 0.6; fooled++; }
  });
  showMsg(fooled ? 'Feinte ! 😎' : 'Feinte', 0.8);
  state.kickFx = { label: 'FEINTE', power: 1, t: 0.6 };
}

// ---------- Boussole : tourner le téléphone fait tourner le joueur ----------
const compass = { enabled: false, prevH: null, mode: null, pending: 0, lastEvt: 0 };
try { compass.enabled = localStorage.getItem('ff-compass') === '1'; } catch (_) { /* ignore */ }

function deviceHeading(e) {
  // Cap en radians, sens horaire (comme l'angle des joueurs à l'écran).
  if (typeof e.webkitCompassHeading === 'number') return { h: e.webkitCompassHeading * Math.PI / 180, mode: 'ios' };
  if (e.alpha == null) return null;
  const tilt = Math.max(Math.abs(e.beta || 0), Math.abs(e.gamma || 0));
  let mode = compass.mode === 'tilt' ? (tilt < 25 ? 'flat' : 'tilt') : (tilt > 35 ? 'tilt' : 'flat');
  if (mode === 'flat') return { h: -e.alpha * Math.PI / 180, mode };
  const r = Math.PI / 180, x = e.beta * r, y = e.gamma * r, z = e.alpha * r;
  const cX = Math.cos(x), cY = Math.cos(y), cZ = Math.cos(z), sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY, vy = -sZ * sY + cZ * sX * cY;
  return { h: Math.atan2(vx, vy), mode };
}

function onOrientation(e) {
  const r = deviceHeading(e);
  if (!r) return;
  compass.lastEvt = performance.now();
  if (compass.prevH !== null && r.mode === compass.mode) {
    const d = angNorm(r.h - compass.prevH);
    if (Math.abs(d) < 0.8) compass.pending += d;
  }
  compass.prevH = r.h; compass.mode = r.mode;
}
window.addEventListener('deviceorientation', onOrientation);

function requestCompassPermission() {
  const DOE = window.DeviceOrientationEvent;
  if (DOE && typeof DOE.requestPermission === 'function') {
    return DOE.requestPermission().then((r) => r !== 'denied').catch(() => false);
  }
  return Promise.resolve(!!DOE);
}

function setCompass(on) {
  compass.enabled = on; compass.pending = 0; compass.prevH = null;
  try { localStorage.setItem('ff-compass', on ? '1' : '0'); } catch (_) { /* ignore */ }
  const cb = document.getElementById('compassChk');
  if (cb) cb.checked = on;
}

function toggleCompass() {
  if (compass.enabled) { setCompass(false); showMsg('Boussole désactivée', 0.9); return; }
  requestCompassPermission().then((ok) => {
    if (!ok) { showMsg('Boussole indisponible', 1.2); return; }
    setCompass(true);
    showMsg('Boussole : tourne le téléphone', 1.3);
    setTimeout(() => {
      if (compass.enabled && performance.now() - compass.lastEvt > 1500) showMsg('Pas de capteur d\'orientation', 1.5);
    }, 1600);
  });
}

const COMPASS_BTN = { x: 10, y: 58, r: 22 };
function hitCompassBtn(x, y) { return hypot(x - (COMPASS_BTN.x + COMPASS_BTN.r), y - (COMPASS_BTN.y + COMPASS_BTN.r)) < COMPASS_BTN.r + 8; }

function applyCompass() {
  const d = compass.pending;
  compass.pending = 0;
  if (!compass.enabled || !user || state.pause > 0 || user.slide > 0 || user.receiving > 0 || ball.owner !== user) return;
  user.a = angNorm(user.a + d);
}

function checkKick(p, now, isUp) {
  const fwd = p.segY - p.y, lat = p.x - p.segX;
  const el = Math.max(0.03, (now - p.segT) / 1000);
  const speedN = (hypot(fwd, lat) / SH) / el;     // en hauteurs d'écran par seconde
  if (isUp) { if (fwd < 0.035 * SH || speedN < 0.5) return; }
  else if (fwd < 0.13 * SH || speedN < 1.0) return;
  p.kicked = true;
  const power = clamp((speedN - 0.6) / 3.4, 0, 1);
  const ang = clamp(Math.atan2(lat, fwd), -1.15, 1.15);
  userAction(power, ang);
}

cvs.addEventListener('pointerdown', onPointerDown, { passive: false });
cvs.addEventListener('pointermove', onPointerMove, { passive: false });
cvs.addEventListener('pointerup', onPointerUp);
cvs.addEventListener('pointercancel', onPointerUp);
document.addEventListener('contextmenu', (e) => e.preventDefault());

// Clavier (pour tester sur ordinateur)
const keys = {};
let spaceT = 0;
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !keys.Space) spaceT = performance.now();
  keys[e.code] = true;
  if (e.code === 'KeyF' && state.mode === 'play' && user && ball.owner === user && user.stun <= 0) userFeint(keys.ArrowLeft ? -1 : 1);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (e.code === 'Space' && state.mode === 'play') {
    const power = clamp((performance.now() - spaceT) / 900, 0, 1);
    const ang = keys.ArrowLeft ? -0.45 : keys.ArrowRight ? 0.45 : 0;
    userAction(power, ang);
  }
});

// ---------- Actions du joueur ----------
function userAction(power, ang) {
  if (!user || state.pause > 0 || user.stun > 0 || user.slide > 0) return;
  const dirA = angNorm(user.a + ang);
  const near = ball.owner === user || (!ball.owner && dist(user, ball) < 1.8 && ball.z < 1.2);
  if (near) userKick(power, dirA);
  else userTackle(dirA);
}

// Partenaire le mieux placé dans une direction (passe assistée).
function bestPassTarget(dirA, maxAng = 0.75, preferOpen = false) {
  let best = null, bestScore = 1e9;
  players.forEach((m) => {
    if (m.team !== 0 || m === user) return;
    const d = dist(m, ball);
    if (d < 3 || d > (preferOpen ? 60 : 50)) return;
    const da = Math.abs(angDiff(dirA, Math.atan2(m.y - ball.y, m.x - ball.x)));
    if (da > maxAng) return;
    let lane = 1e9, open = 1e9;
    players.forEach((o) => {
      if (o.team !== 1) return;
      lane = Math.min(lane, segDist(o.x, o.y, ball.x, ball.y, m.x, m.y));
      open = Math.min(open, dist(o, m));
    });
    let s = da * 22 + d * 0.12 - Math.min(lane, 4) * 1.2;
    // Passe longue : privilégie le partenaire le plus démarqué et le plus avancé.
    if (preferOpen) s = da * 10 - Math.min(open, 10) * 2 - Math.min(lane, 5) * 1.5 + (m.y - ball.y) * 0.08;
    if (s < bestScore) { bestScore = s; best = m; }
  });
  return best;
}

function userPassTo(mate) {
  ball.owner = null;
  passTo(user, mate);
  state.kickFx = { label: 'PASSE', power: 0.4, t: 0.9 };
}

function userKick(power, dirA) {
  ball.owner = null;
  if (power < 0.5) {
    const best = bestPassTarget(dirA);
    if (best) {
      passTo(user, best);
      state.kickFx = { label: 'PASSE', power, t: 0.9 };
    } else {
      const s = 7 + power * 14;
      kickBall(user, Math.cos(dirA) * s, Math.sin(dirA) * s, 0, false);
      state.kickFx = { label: 'PASSE', power, t: 0.9 };
    }
  } else if (hypot(CX - ball.x, attackGoalY(0) - ball.y) > SHOT_RANGE && bestPassTarget(dirA, 1.0, true)) {
    // Trop loin du but : la frappe devient une passe vers le partenaire le plus démarqué.
    passTo(user, bestPassTarget(dirA, 1.0, true), 1.15);
    state.kickFx = { label: 'PASSE LONGUE', power, t: 0.9 };
  } else {
    const s = 16 + (power - 0.5) * 2 * 14;
    kickBall(user, Math.cos(dirA) * s, Math.sin(dirA) * s, 1.2 + power * 3.2, true);
    state.kickFx = { label: 'TIR', power, t: 0.9 };
    if (navigator.vibrate) navigator.vibrate(30);
  }
  user.speed *= 0.6;
}

function userTackle(dirA) {
  user.slide = 0.45; user.slideA = dirA; user.a = dirA; user.speed = 0; user.slidePeak = 9;
  const c = tackleChance(); user.slideTarget = c && c.d < 4 ? c.o : null; user.slideExtra = 0.2;
  state.kickFx = { label: 'TACLE', power: 1, t: 0.6 };
}

// ---------- IA ----------
function moveTo(p, tx, ty, maxSpd, dt) {
  const dx = tx - p.x, dy = ty - p.y, d = hypot(dx, dy);
  let dvx = 0, dvy = 0;
  if (d > 0.15) { const s = Math.min(maxSpd, d * 2.2); dvx = dx / d * s; dvy = dy / d * s; }
  const k = 1 - Math.exp(-6 * dt);
  p.vx += (dvx - p.vx) * k; p.vy += (dvy - p.vy) * k;
  const sp = hypot(p.vx, p.vy);
  if (sp > 0.6) p.a = angNorm(p.a + angDiff(p.a, Math.atan2(p.vy, p.vx)) * Math.min(1, 8 * dt));
}

function faceTo(p, tx, ty, dt) {
  p.a = angNorm(p.a + angDiff(p.a, Math.atan2(ty - p.y, tx - p.x)) * Math.min(1, 6 * dt));
}

function nearestOpp(p) {
  let best = null, bd = 1e9;
  players.forEach((o) => { if (o.team !== p.team) { const d = dist(o, p); if (d < bd) { bd = d; best = o; } } });
  return { o: best, d: bd };
}

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy || 1;
  const t = clamp(((px - ax) * vx + (py - ay) * vy) / l2, 0, 1);
  return hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function aiPass(p, force) {
  const dir = attackDir(p.team);
  let best = null, bestScore = -1e9;
  players.forEach((m) => {
    if (m.team !== p.team || m === p || m.role === 'GK') return;
    const d = dist(m, p);
    if (d < 5 || d > 38) return;
    let open = 1e9, lane = 1e9;
    players.forEach((o) => {
      if (o.team === p.team) return;
      open = Math.min(open, dist(o, m));
      lane = Math.min(lane, segDist(o.x, o.y, p.x, p.y, m.x, m.y));
    });
    const gain = (m.y - p.y) * dir;
    const T = tac(p.team);
    let s = gain * 0.4 + Math.min(open, 8) + Math.min(lane, 5) * 1.6 - d * 0.05;
    if (T === TACTICS.possession) s += Math.min(open, 8) * 0.5 - d * 0.2;
    if (T === TACTICS.contre) s += gain * 0.5;
    if (T === TACTICS.ailes) s += Math.abs(m.x - CX) * 0.25;
    if (s > bestScore) { bestScore = s; best = m; }
  });
  if (!best || (!force && bestScore < 6)) return false;
  passTo(p, best, rand(0.95, 1.1));
  return true;
}

function aiShoot(p) {
  const gy = attackGoalY(p.team);
  const tx = CX + rand(-3.3, 3.3), ty = gy + attackDir(p.team) * 1;
  const d = hypot(tx - ball.x, ty - ball.y) || 1;
  const s = rand(16, 23);
  kickBall(p, (tx - ball.x) / d * s, (ty - ball.y) / d * s, rand(0.8, 3.2), true);
}

function aiCarrier(p, dt) {
  if (p.role === 'GK') {
    p.hold += dt;
    moveTo(p, p.x, p.y, 0, dt);
    faceTo(p, CX, FL / 2, dt);
    const clear = !players.some((o) => o.team !== p.team && inBoxOf(p, o.x, o.y));
    if ((p.hold > 1.2 && clear) || p.hold > 4) aiPass(p, true);
    return;
  }
  const gy = attackGoalY(p.team);
  const dGoal = hypot(CX - p.x, gy - p.y);
  const { o: opp, d: press } = nearestOpp(p);
  p.decT -= dt;
  if (p.decT <= 0) {
    p.decT = rand(0.35, 0.7);
    if (dGoal < 14 || (dGoal < 25 && Math.random() < 0.3)) { aiShoot(p); return; }
    if (press < 3.5 && Math.random() < 0.55 && aiPass(p)) return;
    if (Math.random() < (tac(p.team) === TACTICS.possession ? 0.3 : 0.1) && aiPass(p)) return;
  }
  let tx = CX + (p.x - CX) * 0.7, ty = gy;
  if (opp && press < 6) {
    // Contourne l'adversaire le plus proche.
    const ax = p.x - opp.x, ay = p.y - opp.y;
    tx += ax / press * 12; ty = p.y + attackDir(p.team) * 10 + ay / press * 4;
  }
  moveTo(p, clamp(tx, 2, FW - 2), ty, AI_DRIBBLE_SPEED, dt);
}

function aiGoalkeeper(p, dt) {
  const gy = ownGoalY(p.team);
  const inDir = p.team === 0 ? -1 : 1;
  let tx = clamp(CX + (ball.x - CX) * 0.25, CX - 2.8, CX + 2.8);
  let ty = gy + inDir * 1.2;
  let spd = 4;
  const toward = (ball.vy * inDir) < -3;
  if (!ball.owner && toward && Math.abs(ball.vy) > 0.1) {
    const t = (ty - ball.y) / ball.vy;
    if (t > 0 && t < 2) { tx = clamp(ball.x + ball.vx * t, CX - GOAL_HW - 0.5, CX + GOAL_HW + 0.5); spd = 7.5; }
  }
  const inBox = Math.abs(ball.x - CX) < 20 && Math.abs(ball.y - gy) < 16;
  if (!ball.owner && inBox && hypot(ball.vx, ball.vy) < 9 && Math.abs(ball.y - gy) < 13) {
    tx = ball.x; ty = ball.y; spd = 6.5;
  }
  moveTo(p, tx, ty, spd, dt);
  if (hypot(p.vx, p.vy) < 1) faceTo(p, ball.x, ball.y, dt);
}

function aiOffBall(p, dt, chasers) {
  const teamHas = ball.owner && ball.owner.team === p.team;
  const dir = attackDir(p.team);
  if (chasers[p.team][0] === p) {
    // Presse le porteur / va chercher le ballon.
    const lead = ball.owner ? 0.3 : 0.25;
    moveTo(p, ball.x + ball.vx * lead, ball.y + ball.vy * lead, AI_SPEED + (ball.owner ? 0.2 : 0.5), dt);
    return;
  }
  if (p.runT > 0) {
    p.runT -= dt;
    moveTo(p, p.runX, p.runY, supportSpeed(p), dt);
    return;
  }
  if (chasers[p.team][1] === p && ball.owner && tac(p.team).pressers > 1) {
    // Pressing : deuxième joueur au porteur, côté but.
    const gy = ownGoalY(p.team);
    const vx = CX - ball.x, vy = gy - ball.y, d = hypot(vx, vy) || 1;
    moveTo(p, ball.x + vx / d * 2.5, ball.y + vy / d * 2.5, AI_SPEED, dt);
    return;
  }
  if (chasers[p.team][1] === p) {
    // Couverture entre le ballon et le but.
    const gy = ownGoalY(p.team);
    const vx = CX - ball.x, vy = gy - ball.y, d = hypot(vx, vy) || 1;
    moveTo(p, ball.x + vx / d * 9, ball.y + vy / d * 9, AI_SPEED * 0.9, dt);
    return;
  }
  let { x: tx, y: ty } = tacticTarget(p, tac(p.team), ball.x, ball.y, teamHas);
  if (teamHas) {
    const c = ball.owner;
    // Monter devant le porteur (les défenseurs restent derrière).
    const lead = p.role === 'FW' ? 12 : p.role === 'MF' ? 5 : -6;
    const minY = c.y + dir * lead;
    if ((ty - minY) * dir < 0) ty = minY;
    ty = clamp(ty, 4, FL - 4);
    // Se démarquer : choisir régulièrement l'espace le plus libre autour de sa position.
    p.spotT = (p.spotT || 0) - dt;
    if (p.spotT <= 0 || p.spot === undefined) { p.spot = findOpenSpot(p, tx, ty, c); p.spotT = 0.4; }
    tx = p.spot.x; ty = p.spot.y;
  }
  moveTo(p, tx, ty, teamHas ? supportSpeed(p) : AI_SPEED * 0.8, dt);
  if (hypot(p.vx, p.vy) < 1) faceTo(p, ball.x, ball.y, dt);
}

// Vitesse d'un partenaire qui se propose : plus rapide que le porteur contrôlé.
function supportSpeed(p) {
  if (p.team === 0 && ball.owner === user) {
    // En retard sur sa position (derrière le porteur) : sprint encore plus fort pour le dépasser.
    const behind = p.spot ? Math.max(0, hypot(p.spot.x - p.x, p.spot.y - p.y) - 3) : 0;
    return clamp(hypot(user.vx, user.vy) + 3 + behind * 0.4, AI_SPEED + 1, USER_MAX_SPEED + 6);
  }
  return AI_SPEED * 0.95;
}

// Cherche autour de (tx, ty) l'endroit le plus libre et le plus facile à servir.
function findOpenSpot(p, tx, ty, carrier) {
  let best = { x: tx, y: ty }, bestS = -1e9;
  for (const r of [0, 4, 8]) {
    const n = r === 0 ? 1 : 8;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const x = clamp(tx + Math.cos(a) * r, 3, FW - 3), y = clamp(ty + Math.sin(a) * r, 4, FL - 4);
      let open = 1e9, lane = 1e9;
      players.forEach((o) => {
        if (o.team === p.team) return;
        open = Math.min(open, hypot(o.x - x, o.y - y));
        lane = Math.min(lane, segDist(o.x, o.y, carrier.x, carrier.y, x, y));
      });
      let mate = 1e9;
      players.forEach((m) => { if (m.team === p.team && m !== p && m !== carrier) mate = Math.min(mate, hypot(m.x - x, m.y - y)); });
      const s = Math.min(open, 10) * 1.2 + Math.min(lane, 6) * 1.5 + Math.min(mate, 10) * 0.5 - r * 0.25;
      if (s > bestS) { bestS = s; best = { x, y }; }
    }
  }
  return best;
}

// Position cible d'un joueur sans ballon selon la stratégie de son équipe.
function tacticTarget(p, T, bx, by, teamHas) {
  const dir = attackDir(p.team);
  const w = p.role === 'FW' ? T.wingW : T.width;
  let tx = CX + (p.hx - CX) * w + (bx - CX) * 0.35;
  let ty = p.hy + (by - FL / 2) * 0.55 + dir * T.line + (teamHas ? dir * T.push : -dir * T.drop);
  if (p.role === 'FW') {
    if (teamHas) ty += dir * T.fwRun;
    else if (T.fwHold) ty = FL / 2 + dir * 6 + (by - FL / 2) * 0.2;
  }
  if (teamHas && T.compact > 0) {
    tx += (bx - tx) * T.compact; ty += (by - ty) * T.compact * 0.7;
  }
  return { x: clamp(tx, 3, FW - 3), y: clamp(ty, 4, FL - 4) };
}

function computeChasers() {
  const res = [[null, null], [null, null]];
  if (ball.owner && ball.owner.role === 'GK') return res;
  for (let team = 0; team < 2; team++) {
    if (ball.owner && ball.owner.team === team) continue;
    const list = players.filter((p) => p.team === team && p.role !== 'GK' && p.stun <= 0)
      .map((p) => ({ p, d: dist(p, ball) })).sort((a, b) => a.d - b.d);
    if (team === 0) {
      // Le joueur humain est le presseur principal ; les IA bleues ne vont au ballon
      // que s'il est libre et qu'elles en sont nettement plus proches.
      const ai = list.filter((e) => e.p !== user);
      const ud = dist(user, ball);
      if (!ball.owner && ai[0] && ai[0].d < ud - 6) res[0][0] = ai[0].p;
      if (ai[0]) res[0][1] = ai[0].p === res[0][0] ? (ai[1] && ai[1].p) : ai[0].p;
    } else {
      res[1][0] = list[0] && list[0].p;
      res[1][1] = list[1] && list[1].p;
    }
  }
  return res;
}

// ---------- Mise à jour ----------
function updateUser(dt) {
  const u = user;
  if (u.slide > 0) {
    u.slide -= dt;
    const s = (u.slidePeak || 9) * (u.slide / 0.45) + 2;
    // Glissade guidée vers le porteur adverse visé.
    const tgt = u.slideTarget;
    if (tgt && ball.owner === tgt) {
      const ta = Math.atan2(tgt.y + tgt.vy * 0.1 - u.y, tgt.x + tgt.vx * 0.1 - u.x);
      u.slideA = angNorm(u.slideA + clamp(angDiff(u.slideA, ta), -6 * dt, 6 * dt));
      u.a = u.slideA;
      // Ne pas finir la glissade avant d'avoir rejoint l'adversaire.
      if (u.slide < 0.12 && dist(u, tgt) > 1.6 && u.slideExtra > 0) { u.slide += 0.1; u.slideExtra -= 0.1; }
    }
    u.vx = Math.cos(u.slideA) * s; u.vy = Math.sin(u.slideA) * s;
    const o = ball.owner;
    if (o && o.team === 1 && o.role !== 'GK' && (dist(u, ball) < 1.8 || dist(u, o) < 1.5)) {
      o.stun = 0.9; o.vx *= 0.2; o.vy *= 0.2;
      ball.owner = u; ball.lastTouch = 0; ball.push = 0; faceGoal(u);
      showMsg('Tacle réussi !', 1);
      if (navigator.vibrate) navigator.vibrate(40);
      u.slide = 0; u.speed = 2;
    } else if (!o && dist(u, ball) < 1.3 && ball.z < 1) {
      ball.owner = u; ball.lastTouch = 0; u.slide = 0; u.speed = 2; faceGoal(u);
    } else if (u.slide <= 0) {
      u.stun = 0.35; u.speed = 0;
    }
    return;
  }
  if (u.stun > 0) {
    u.stun -= dt; u.speed = 0;
    u.vx *= Math.exp(-6 * dt); u.vy *= Math.exp(-6 * dt);
    return;
  }
  // Clavier
  if (state.pause <= 0) {
    if (keys.ArrowUp) u.speed = Math.min(USER_MAX_SPEED, u.speed + 45 * dt);
    if (keys.ArrowLeft) u.a = angNorm(u.a - 2.6 * dt);
    if (keys.ArrowRight) u.a = angNorm(u.a + 2.6 * dt);
  }
  u.speed = Math.max(0, u.speed - (u.speed * 1.6 + 2) * dt);
  if (ball.owner !== u && u.receiving <= 0) {
    // Sans le ballon : le joueur s'oriente automatiquement vers le ballon.
    const d = dist(u, ball);
    if (d > 1.2) {
      const da = angDiff(u.a, Math.atan2(ball.y - u.y, ball.x - u.x));
      u.a = angNorm(u.a + clamp(da, -4.5 * dt, 4.5 * dt));
    }
  }
  let vx = Math.cos(u.a) * u.speed, vy = Math.sin(u.a) * u.speed;
  if (u.receiving > 0) {
    u.receiving -= dt;
    if (ball.owner || u.receiving <= 0) u.receiving = 0;
    else {
      // Reste face au ballon et se place automatiquement sur sa trajectoire.
      u.a = angNorm(u.a + angDiff(u.a, Math.atan2(ball.y - u.y, ball.x - u.x)) * Math.min(1, 8 * dt));
      // Le ballon vient dans les pieds : petit pas à sa rencontre seulement.
      const db = dist(u, ball);
      if (db > 2) { vx += (ball.x - u.x) / db * 2.5; vy += (ball.y - u.y) / db * 2.5; }
    }
  }
  if (u.feintCd > 0) u.feintCd -= dt;
  if (u.feint > 0) {
    u.feint -= dt;
    const fs = 10 * Math.sin(Math.PI * clamp(u.feint / 0.28, 0, 1));
    vx += Math.cos(u.feintA) * fs; vy += Math.sin(u.feintA) * fs;
  }
  const k = 1 - Math.exp(-18 * dt);
  u.vx += (vx - u.vx) * k; u.vy += (vy - u.vy) * k;
}

function updateTackles(dt) {
  const o = ball.owner;
  players.forEach((p) => {
    if (p.tackleCd > 0) p.tackleCd -= dt;
    if (p.slide > 0 && p !== user) p.slide -= dt;
    if (!o || p === user || p.role === 'GK' || o.role === 'GK' || p.team === o.team || p.stun > 0) return;
    if (dist(p, o) > 1.5 || p.tackleCd > 0) return;
    p.tackleCd = rand(1.1, 1.8);
    p.slide = 0.3; p.a = Math.atan2(o.y - p.y, o.x - p.x);
    const chance = (o === user ? 0.4 : 0.33) + tac(p.team).tackle;
    if (Math.random() < chance) {
      o.stun = 0.75;
      const ang = p.a + rand(-0.8, 0.8);
      kickBall(p, Math.cos(ang) * 4.5, Math.sin(ang) * 4.5, 0, false);
      ball.lockPlayer = o; ball.lockT = 0.7;
      if (o === user) {
        showMsg('Taclé ! Ballon perdu', 1.1);
        if (navigator.vibrate) navigator.vibrate(120);
      }
    } else {
      p.stun = 0.45;
    }
  });
}

function updatePossession() {
  if (ball.owner) return;
  const sp = hypot(ball.vx, ball.vy);
  let best = null, bd = 1e9;
  players.forEach((p) => {
    if (p.stun > 0) return;
    if (p === ball.lockPlayer && ball.lockT > 0) return;
    const isGK = p.role === 'GK';
    const gkInBox = isGK && Math.abs(p.y - ownGoalY(p.team)) < 17;
    const isTarget = p === ball.target;
    const r = gkInBox ? 1.7 : isTarget ? 1.4 : 0.95;
    const d = dist(p, ball);
    if (d > r || ball.z > (gkInBox ? 2.7 : 1.0)) return;
    if (!isTarget && ball.target && ball.grace > 0) return;   // la passe vient de partir du pied
    if (!isTarget && ball.target && p.team !== ball.target.team && !ball.shot) {
      // Interception d'une passe : pas systématique, plus rare en jeu de possession.
      if (ball.checked.has(p)) return;
      ball.checked.add(p);
      if (Math.random() > (tac(ball.target.team).safe ? 0.3 : 0.45)) return;
    } else if (!isTarget && (sp > 14 || ball.shot)) {
      if (ball.checked.has(p)) return;
      ball.checked.add(p);
      const chance = gkInBox ? clamp(0.9 - (sp - 15) * 0.035 - Math.abs(ball.x - p.x) * 0.1, 0.15, 0.92) : 0.3;
      if (Math.random() > chance) return;
      if (gkInBox && ball.shot) showMsg(p.team === 0 ? 'Arrêt de ton gardien' : 'Arrêt du gardien !', 1);
    }
    if (d < bd) { bd = d; best = p; }
  });
  if (best) {
    ball.owner = best; ball.lastTouch = best.team; ball.shot = false; ball.push = 0; ball.target = null;
    best.hold = 0; best.decT = rand(0.2, 0.5); best.receiving = 0;
    if (best.team === 0 && best.role !== 'GK') { setUser(best); faceGoal(best); }
  }
}

function autoSwitch(dt) {
  state.switchCd -= dt;
  const o = ball.owner;
  if (o && o.team === 0) return;
  if (state.switchCd > 0 || user.receiving > 0) return;
  let best = null, bd = 1e9;
  players.forEach((p) => {
    if (p.team !== 0 || p.role === 'GK') return;
    const d = dist(p, ball);
    if (d < bd) { bd = d; best = p; }
  });
  if (best && best !== user && dist(user, ball) - bd > 6) {
    setUser(best);
    best.a = Math.atan2(ball.y - best.y, ball.x - best.x); best.speed = 0;
    state.switchCd = 1.5;
  }
}

// Quand le gardien a le ballon en main, les adversaires doivent sortir de la surface.
function clearGoalkeeperBox(dt) {
  const gk = ball.owner;
  if (!gk || gk.role !== 'GK' || !inBoxOf(gk, gk.x, gk.y)) return;
  const gy = ownGoalY(gk.team), inDir = gk.team === 0 ? -1 : 1;
  players.forEach((o) => {
    if (o.team === gk.team || !inBoxOf(gk, o.x, o.y, 1)) return;
    // Sortie par le chemin le plus court : devant la surface ou sur le côté.
    const exitY = gy + inDir * 18.5;
    const exitX = o.x < CX ? CX - 21.7 : CX + 21.7;
    const dy = Math.abs(exitY - o.y), dx = Math.abs(exitX - o.x);
    const tx = dx < dy ? exitX : o.x, ty = dx < dy ? o.y : exitY;
    const d = hypot(tx - o.x, ty - o.y) || 1;
    const s = Math.min(d, 9 * dt);
    o.x += (tx - o.x) / d * s; o.y += (ty - o.y) / d * s;
    o.vx = (tx - o.x) / d * 6; o.vy = (ty - o.y) / d * 6;
    if (o !== user) o.a = Math.atan2(o.vy, o.vx);
  });
  if (user.team !== gk.team && inBoxOf(gk, user.x, user.y) && state.msgT <= 0) showMsg('Sors de la surface !', 1);
}

function separate() {
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i], b = players[j];
      const dx = b.x - a.x, dy = b.y - a.y, d = hypot(dx, dy);
      if (d > 0 && d < 0.75) {
        const push = (0.75 - d) / 2;
        a.x -= dx / d * push; a.y -= dy / d * push;
        b.x += dx / d * push; b.y += dy / d * push;
      }
    }
  }
}

function update(dt) {
  if (state.msgT > 0) state.msgT -= dt;
  if (state.kickFx) { state.kickFx.t -= dt; if (state.kickFx.t <= 0) state.kickFx = null; }
  footOffset.L *= Math.exp(-8 * dt); footOffset.R *= Math.exp(-8 * dt);
  pointers.forEach((p) => { footOffset[p.foot] = clamp(-(p.y - p.sy) / SH * 3, -0.45, 0.45); });

  if (state.mode !== 'play') { updateCamera(dt); return; }
  if (state.tacticsOpen) {
    state.tacticsT -= dt;
    const bar = document.getElementById('tacBar');
    if (bar) bar.style.width = clamp(state.tacticsT / TACTICS_TIME * 100, 0, 100) + '%';
    if (state.tacticsT <= 0) closeTactics();
    updateCamera(dt);
    return;
  }
  state.passHint = ball.owner === user ? bestPassTarget(user.a) : null;

  if (state.pause > 0) {
    state.pause -= dt;
    if (state.pendingKickoff !== null) {
      updateBall(dt);
      if (state.pause <= 0) { const t = state.pendingKickoff; state.pendingKickoff = null; kickoff(t); }
    }
    players.forEach((p) => { p.vx *= 0.9; p.vy *= 0.9; });
    updateCamera(dt);
    return;
  }

  state.time += dt;
  if (state.time >= MATCH_LEN) { endMatch(); return; }

  const chasers = computeChasers();
  applyCompass();
  updateUser(dt);
  players.forEach((p) => {
    if (p === user) return;
    if (p.stun > 0) { p.stun -= dt; p.vx *= Math.exp(-5 * dt); p.vy *= Math.exp(-5 * dt); return; }
    if (ball.owner === p) aiCarrier(p, dt);
    else if (p.role === 'GK') aiGoalkeeper(p, dt);
    else aiOffBall(p, dt, chasers);
  });
  players.forEach((p) => {
    p.x = clamp(p.x + p.vx * dt, -2, FW + 2);
    p.y = clamp(p.y + p.vy * dt, -2, FL + 2);
    p.anim += hypot(p.vx, p.vy) * dt * 2.2;
  });
  separate();
  clearGoalkeeperBox(dt);
  updateTackles(dt);
  updateBall(dt);
  updatePossession();
  checkBallOut();
  autoSwitch(dt);
  updateCamera(dt);
}

function updateCamera(dt) {
  if (!user) return;
  const ahead = 3 + clamp(hypot(user.vx, user.vy) * 0.35, 0, 7);
  const tx = user.x + Math.cos(user.a) * ahead, ty = user.y + Math.sin(user.a) * ahead;
  const kp = 1 - Math.exp(-10 * dt), ka = 1 - Math.exp(-4.5 * dt);
  cam.x += (tx - cam.x) * kp; cam.y += (ty - cam.y) * kp;
  cam.a = angNorm(cam.a + angDiff(cam.a, user.a) * ka);
  const zt = 1 - 0.3 * clamp(hypot(user.vx, user.vy) / USER_MAX_SPEED, 0, 1);
  cam.zoom += (zt - cam.zoom) * (1 - Math.exp(-2 * dt));
}

function endMatch() {
  state.mode = 'end';
  state.tacticsOpen = false;
  document.getElementById('tactics').classList.add('hidden');
  pointers.clear();
  const [b, r] = state.score;
  document.getElementById('finalScore').textContent = `Bleus ${b} – ${r} Rouges`;
  document.getElementById('end').classList.remove('hidden');
}

// ---------- Rendu ----------
function camTransform() {
  ctx.translate(SW / 2, SH * 0.62);
  ctx.rotate(-Math.PI / 2 - cam.a);
  ctx.scale(PPM * cam.zoom, PPM * cam.zoom);
  ctx.translate(-cam.x, -cam.y);
}
function worldToScreen(x, y) {
  const r = -Math.PI / 2 - cam.a;
  const dx = (x - cam.x) * PPM * cam.zoom, dy = (y - cam.y) * PPM * cam.zoom;
  return { x: SW / 2 + dx * Math.cos(r) - dy * Math.sin(r), y: SH * 0.62 + dx * Math.sin(r) + dy * Math.cos(r) };
}

function drawField() {
  ctx.fillStyle = '#2c7330';
  ctx.fillRect(-30, -30, FW + 60, FL + 60);
  const n = 14, band = FL / n;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = i % 2 ? '#3a963e' : '#43a447';
    ctx.fillRect(0, i * band, FW, band);
  }
  ctx.strokeStyle = 'rgba(255,255,255,.9)';
  ctx.lineWidth = 0.14;
  ctx.strokeRect(0, 0, FW, FL);
  ctx.beginPath(); ctx.moveTo(0, FL / 2); ctx.lineTo(FW, FL / 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(CX, FL / 2, 9.15, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(CX, FL / 2, 0.25, 0, Math.PI * 2); ctx.fill();
  for (const end of [0, 1]) {
    const y0 = end ? FL : 0, s = end ? -1 : 1;
    ctx.strokeRect(CX - 20.16, end ? FL - 16.5 : 0, 40.32, 16.5);
    ctx.strokeRect(CX - 9.16, end ? FL - 5.5 : 0, 18.32, 5.5);
    ctx.beginPath(); ctx.arc(CX, y0 + s * 11, 0.22, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath();
    const a0 = Math.acos(5.5 / 9.15);
    if (end) ctx.arc(CX, FL - 11, 9.15, -Math.PI / 2 - (Math.PI / 2 - a0), -Math.PI / 2 + (Math.PI / 2 - a0));
    else ctx.arc(CX, 11, 9.15, Math.PI / 2 - (Math.PI / 2 - a0), Math.PI / 2 + (Math.PI / 2 - a0));
    ctx.stroke();
    // But et filet
    const gy = end ? FL : -2;
    ctx.fillStyle = 'rgba(255,255,255,.18)';
    ctx.fillRect(CX - GOAL_HW, gy, GOAL_HW * 2, 2);
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 0.05;
    for (let x = CX - GOAL_HW; x <= CX + GOAL_HW + 0.01; x += 0.5) { ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x, gy + 2); ctx.stroke(); }
    for (let y = gy; y <= gy + 2.01; y += 0.5) { ctx.beginPath(); ctx.moveTo(CX - GOAL_HW, y); ctx.lineTo(CX + GOAL_HW, y); ctx.stroke(); }
    ctx.restore();
    ctx.lineWidth = 0.2; ctx.strokeStyle = '#fff';
    ctx.strokeRect(CX - GOAL_HW, gy, GOAL_HW * 2, 2);
    ctx.lineWidth = 0.14; ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.fillStyle = '#fff';
  }
  // Drapeaux de corner
  ctx.fillStyle = '#ffd60a';
  for (const [x, y] of [[0, 0], [FW, 0], [0, FL], [FW, FL]]) { ctx.beginPath(); ctx.arc(x, y, 0.3, 0, Math.PI * 2); ctx.fill(); }
}

function drawPlayer(p) {
  const col = TEAM_COLORS[p.team];
  const isUser = p === user;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(1.3, 1.3);
  // ombre
  ctx.fillStyle = 'rgba(0,0,0,.25)';
  ctx.beginPath(); ctx.ellipse(0.12, 0.12, 0.5, 0.5, 0, 0, Math.PI * 2); ctx.fill();
  if (isUser) {
    ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 0.12;
    ctx.beginPath(); ctx.arc(0, 0, 0.85, 0, Math.PI * 2); ctx.stroke();
  }
  if (p === state.passHint) {
    ctx.strokeStyle = '#7ae582'; ctx.lineWidth = 0.12;
    ctx.setLineDash([0.3, 0.2]);
    ctx.beginPath(); ctx.arc(0, 0, 0.85 + 0.08 * Math.sin(performance.now() / 120), 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.rotate(p.a);
  if (isUser) {
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath(); ctx.moveTo(1.25, 0); ctx.lineTo(0.95, -0.22); ctx.lineTo(0.95, 0.22); ctx.closePath(); ctx.fill();
  }
  let fl, fr;
  const sp = hypot(p.vx, p.vy);
  if (p.slide > 0) { fl = 0.55; fr = 0.35; }
  else if (isUser && (pointers.size || Math.abs(footOffset.L) + Math.abs(footOffset.R) > 0.02)) {
    fl = footOffset.L; fr = footOffset.R;
  } else {
    const amp = Math.min(1, sp / 5) * 0.38;
    fl = Math.sin(p.anim) * amp; fr = -Math.sin(p.anim) * amp;
  }
  // jambes / pieds
  ctx.fillStyle = '#1b1b1b';
  ctx.beginPath(); ctx.ellipse(fl, -0.17, 0.17, 0.09, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(fr, 0.17, 0.17, 0.09, 0, 0, Math.PI * 2); ctx.fill();
  // corps (épaules)
  ctx.fillStyle = p.role === 'GK' ? col.gk : col.shirt;
  ctx.strokeStyle = col.dark; ctx.lineWidth = 0.06;
  ctx.beginPath(); ctx.ellipse(0, 0, 0.24, 0.44, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  // tête
  ctx.fillStyle = p.stun > 0 ? '#c9a27e' : '#3b2a20';
  ctx.beginPath(); ctx.arc(0.02, 0, 0.17, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (p.stun > 0 && !(p === ball.owner)) {
    ctx.fillStyle = 'rgba(255,255,255,.8)';
    for (let i = 0; i < 3; i++) {
      const a = performance.now() / 200 + i * 2.1;
      ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * 0.45, p.y + Math.sin(a) * 0.45, 0.07, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawBall() {
  ctx.fillStyle = 'rgba(0,0,0,.3)';
  ctx.beginPath(); ctx.arc(ball.x + 0.1 + ball.z * 0.35, ball.y + 0.1 + ball.z * 0.35, 0.27, 0, Math.PI * 2); ctx.fill();
  const r = 0.3 * (1 + ball.z * 0.12);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = 0.04;
  ctx.beginPath(); ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#222';
  ctx.beginPath(); ctx.arc(ball.x, ball.y, r * 0.35, 0, Math.PI * 2); ctx.fill();
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawMinimap() {
  const base = clamp(SW * 0.36, 110, 200) * MINIMAP_SIZES[minimapSize].k;
  const mw = Math.min(base, SW * 0.62, (SH * 0.62) * FW / FL), mh = mw * FL / FW;
  const k = clamp(mw / 110, 1, 1.6);   // taille des points
  const mx = SW - mw - 10, my = 10;
  const sx = mw / FW, sy = mh / FL;
  ctx.save();
  const big = minimapSize >= 2;   // grandes tailles : fond transparent pour voir le jeu dessous
  ctx.globalAlpha = 0.92;
  roundRect(mx - 4, my - 4, mw + 8, mh + 8, 8);
  ctx.fillStyle = big ? 'rgba(10,40,12,.35)' : 'rgba(10,40,12,.75)'; ctx.fill();
  ctx.fillStyle = big ? 'rgba(60,154,64,.55)' : '#3c9a40'; ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1;
  ctx.strokeRect(mx, my, mw, mh);
  ctx.beginPath(); ctx.moveTo(mx, my + mh / 2); ctx.lineTo(mx + mw, my + mh / 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(mx + mw / 2, my + mh / 2, 9.15 * sx, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeRect(mx + (CX - 20.16) * sx, my, 40.32 * sx, 16.5 * sy);
  ctx.strokeRect(mx + (CX - 20.16) * sx, my + mh - 16.5 * sy, 40.32 * sx, 16.5 * sy);
  // buts : en haut celui à attaquer
  ctx.fillStyle = '#ffe14d';
  ctx.fillRect(mx + (CX - GOAL_HW) * sx, my - 3, GOAL_HW * 2 * sx, 3);
  ctx.fillStyle = '#fff';
  ctx.fillRect(mx + (CX - GOAL_HW) * sx, my + mh, GOAL_HW * 2 * sx, 3);
  players.forEach((p) => {
    if (p === user) return;
    ctx.fillStyle = p.role === 'GK' ? TEAM_COLORS[p.team].gk : TEAM_COLORS[p.team].shirt;
    ctx.beginPath(); ctx.arc(mx + p.x * sx, my + p.y * sy, 3.2 * k, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 0.8; ctx.stroke();
  });
  if (user) {
    const ux = mx + user.x * sx, uy = my + user.y * sy;
    ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ux, uy); ctx.lineTo(ux + Math.cos(user.a) * 13 * k, uy + Math.sin(user.a) * 13 * k); ctx.stroke();
    ctx.fillStyle = TEAM_COLORS[0].shirt;
    ctx.beginPath(); ctx.arc(ux, uy, 4.8 * k, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffe14d'; ctx.lineWidth = 2; ctx.stroke();
  }
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(mx + clamp(ball.x, 0, FW) * sx, my + clamp(ball.y, 0, FL) * sy, 2.8 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function drawHUD() {
  // Score + temps
  const min = Math.min(90, Math.floor(state.time / MATCH_LEN * 90));
  ctx.save();
  roundRect(10, 10, 150, 40, 10);
  ctx.fillStyle = 'rgba(10,25,12,.75)'; ctx.fill();
  ctx.font = 'bold 20px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  ctx.fillStyle = TEAM_COLORS[0].shirt; ctx.fillRect(20, 21, 10, 18);
  ctx.fillStyle = TEAM_COLORS[1].shirt; ctx.fillRect(92, 21, 10, 18);
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.fillText(`${state.score[0]} – ${state.score[1]}`, 61, 31);
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText(`${min}'`, 132, 31);
  ctx.restore();

  // Flèches au bord de l'écran : but adverse et partenaires les plus proches
  if (user) {
    const mates = players.filter((p) => p.team === 0 && p !== user && p.role !== 'GK')
      .map((p) => ({ p, d: dist(p, user) })).sort((a, b) => a.d - b.d);
    let shown = 0;
    state.arrowHits = [];
    for (const { p, d } of mates) {
      if (shown >= 3) break;
      const col = p === state.passHint ? '#7ae582' : '#6cb4ff';
      const h = drawEdgeArrow(p.x, p.y, col, `${Math.round(d)} m`, d < 20 ? 1 : 0.8);
      if (h) { shown++; state.arrowHits.push({ x: h.x, y: h.y, p }); }
    }
    drawEdgeArrow(CX, 0, '#ffe14d', 'BUT', 1);
  }

  // Stratégie en cours
  {
    const T = tac(0);
    ctx.save();
    ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textBaseline = 'middle';
    const txt = `${T.icon} ${T.name}`;
    const w = ctx.measureText(txt).width + 16;
    roundRect(62, 66, w, 28, 8); ctx.fillStyle = 'rgba(10,25,12,.7)'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(txt, 70, 80);
    ctx.restore();
  }

  // Bouton boussole
  {
    const { x, y, r } = COMPASS_BTN;
    ctx.save();
    ctx.beginPath(); ctx.arc(x + r, y + r, r, 0, Math.PI * 2);
    ctx.fillStyle = compass.enabled ? 'rgba(255,225,77,.9)' : 'rgba(10,25,12,.7)'; ctx.fill();
    ctx.font = '22px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.globalAlpha = compass.enabled ? 1 : 0.6;
    ctx.fillText('🧭', x + r, y + r + 1);
    if (!compass.enabled) {
      ctx.globalAlpha = 1; ctx.strokeStyle = '#ff6b6b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x + 8, y + 8); ctx.lineTo(x + 2 * r - 8, y + 2 * r - 8); ctx.stroke();
    }
    ctx.restore();
  }

  // Doigts
  pointers.forEach((p) => {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = p.foot === 'L' ? '#4cc9f0' : '#f72585';
    ctx.beginPath(); ctx.arc(p.x, p.y, 30, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 0.25; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(p.sx, p.sy); ctx.lineTo(p.x, p.y); ctx.stroke();
    ctx.restore();
  });

  // À portée de tir
  if (user && ball.owner === user && hypot(CX - user.x, user.y) <= SHOT_RANGE) {
    ctx.save();
    ctx.font = 'bold 14px system-ui, sans-serif';
    const txt = '🎯 À portée de tir';
    const w = ctx.measureText(txt).width + 16;
    roundRect(10, SH - 74, w, 26, 8); ctx.fillStyle = 'rgba(230,57,70,.85)'; ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 18, SH - 61);
    ctx.restore();
  }

  // Vitesse
  if (user) {
    const w = 120, h = 8, x = 14, y = SH - 24;
    ctx.save();
    roundRect(x - 4, y - 18, w + 8, h + 24, 6); ctx.fillStyle = 'rgba(10,25,12,.6)'; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#ffe14d'; ctx.fillRect(x, y, w * clamp(hypot(user.vx, user.vy) / USER_MAX_SPEED, 0, 1), h);
    ctx.fillStyle = '#fff'; ctx.font = '11px system-ui, sans-serif';
    ctx.fillText('Vitesse', x, y - 5);
    ctx.restore();
  }

  // Retour de frappe
  if (state.kickFx) {
    const f = state.kickFx;
    ctx.save();
    ctx.globalAlpha = clamp(f.t / 0.3, 0, 1);
    ctx.textAlign = 'center'; ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillStyle = f.label === 'TIR' ? '#ff6b6b' : f.label === 'PASSE LONGUE' ? '#4cc9f0' : f.label === 'TACLE' ? '#ffd166' : f.label === 'FEINTE' ? '#c77dff' : '#7ae582';
    ctx.fillText(f.label, SW / 2, SH * 0.2);
    if (f.label === 'PASSE' || f.label === 'TIR' || f.label === 'PASSE LONGUE') {
      ctx.fillStyle = 'rgba(0,0,0,.4)'; ctx.fillRect(SW / 2 - 50, SH * 0.2 + 10, 100, 7);
      ctx.fillStyle = '#fff'; ctx.fillRect(SW / 2 - 50, SH * 0.2 + 10, 100 * f.power, 7);
    }
    ctx.restore();
  }

  // Message central
  if (state.msgT > 0) {
    ctx.save();
    ctx.globalAlpha = clamp(state.msgT / 0.3, 0, 1);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const big = state.msg === 'BUT !';
    ctx.font = `900 ${big ? 64 : 30}px system-ui, sans-serif`;
    ctx.lineWidth = big ? 8 : 5; ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.strokeText(state.msg, SW / 2, SH * 0.3);
    ctx.fillStyle = big ? '#ffe14d' : '#fff';
    ctx.fillText(state.msg, SW / 2, SH * 0.3);
    ctx.restore();
  }
}

// Dessine une flèche au bord de l'écran vers un point du terrain hors champ.
// Renvoie false (et ne dessine rien) si le point est visible.
function drawEdgeArrow(wx, wy, color, label, scale) {
  const g = worldToScreen(wx, wy);
  const left = 28, right = SW - 28, top = 70, bottom = SH - (SH > 600 ? 100 : 22);
  if (g.x > left && g.x < right && g.y > top && g.y < bottom) return false;
  const cx = SW / 2, cy = SH * 0.62;
  const ang = Math.atan2(g.y - cy, g.x - cx);
  const c = Math.cos(ang), sn = Math.sin(ang);
  const tx = c > 0 ? (right - cx) / c : c < 0 ? (left - cx) / c : Infinity;
  const ty = sn > 0 ? (bottom - cy) / sn : sn < 0 ? (top - cy) / sn : Infinity;
  const t = Math.min(tx, ty);
  const ax = cx + c * t, ay = cy + sn * t;
  ctx.save();
  ctx.translate(ax, ay); ctx.rotate(ang); ctx.scale(scale, scale);
  ctx.fillStyle = color; ctx.strokeStyle = color === '#ffe14d' ? 'rgba(0,0,0,.55)' : '#fff'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(-8, -11); ctx.lineTo(-3, 0); ctx.lineTo(-8, 11); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.fillStyle = color === '#ffe14d' ? color : '#fff';
  const lx = ax - c * 24, ly = ay - sn * 24;
  ctx.strokeText(label, lx, ly); ctx.fillText(label, lx, ly);
  ctx.restore();
  return { x: ax, y: ay };
}

function render() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = '#2c7330';
  ctx.fillRect(0, 0, SW, SH);
  if (players.length) {
    ctx.save();
    camTransform();
    drawField();
    const ballOnTop = ball.z > 0.3;
    if (!ballOnTop) drawBall();
    players.forEach(drawPlayer);
    if (state.mode === 'play') drawTackleIndicators();
    if (ballOnTop) drawBall();
    ctx.restore();
    drawMinimap();
    drawHUD();
    if (state.mode === 'play' && !state.tacticsOpen && state.pause <= 0) drawTackleHud();
  }
}

// ---------- Réglage de la mini-carte ----------
const MINIMAP_SIZES = [
  { name: 'Moyenne', k: 1 }, { name: 'Grande', k: 1.3 }, { name: 'Très grande', k: 1.6 }, { name: 'Géante', k: 2 },
];
let minimapSize = 1;
try { const v = parseInt(localStorage.getItem('ff-minimap'), 10); if (v >= 0 && v < MINIMAP_SIZES.length) minimapSize = v; } catch (_) { /* ignore */ }
{
  const sl = document.getElementById('minimapSize'), lb = document.getElementById('minimapLabel');
  if (sl) {
    sl.max = String(MINIMAP_SIZES.length - 1);
    sl.value = String(minimapSize);
    lb.textContent = MINIMAP_SIZES[minimapSize].name;
    sl.addEventListener('input', () => {
      minimapSize = parseInt(sl.value, 10);
      lb.textContent = MINIMAP_SIZES[minimapSize].name;
      try { localStorage.setItem('ff-minimap', String(minimapSize)); } catch (_) { /* ignore */ }
    });
  }
}

// ---------- Indicateurs de tacle ----------
// Adversaire qui menace de tacler le joueur contrôlé (porteur), et niveau de danger 0..1.
function tackleThreat() {
  if (!user || ball.owner !== user) return null;
  let best = null, lvl = 0;
  players.forEach((o) => {
    if (o.team !== 1 || o.role === 'GK' || o.stun > 0) return;
    const d = dist(o, user);
    if (d > 5) return;
    // Plus il est proche et prêt à tacler (pas en récupération), plus c'est dangereux.
    let l = clamp((5 - d) / 3.5, 0, 1);
    if (o.tackleCd > 0.3) l *= 0.45;
    if (l > lvl) { lvl = l; best = o; }
  });
  return best ? { o: best, lvl } : null;
}

// Adversaire porteur que le joueur contrôlé peut tacler (tap jusqu'à 7 m).
function tackleChance() {
  const o = ball.owner;
  if (!user || !o || o.team !== 1 || o.role === 'GK' || user.stun > 0 || user.slide > 0) return null;
  const d = dist(o, user);
  return d <= 7 ? { o, d } : null;
}

function drawTackleIndicators() {
  const t = performance.now() / 1000;
  const pulse = 0.5 + 0.5 * Math.sin(t * 10);
  const chance = tackleChance();
  if (chance) {
    // Cible orange sur le porteur adverse : tacle possible.
    const { o, d } = chance;
    const close = d < 2.8;
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.strokeStyle = close ? '#ffd60a' : 'rgba(255,214,10,.75)';
    ctx.lineWidth = close ? 0.2 : 0.13;
    const r = 1.25 + 0.15 * pulse;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + t;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * (r - 0.35), Math.sin(a) * (r - 0.35)); ctx.lineTo(Math.cos(a) * (r + 0.35), Math.sin(a) * (r + 0.35)); ctx.stroke();
    }
    ctx.restore();
  }
  const threat = tackleThreat();
  if (threat) {
    // Halo rouge autour du joueur et trait vers l'adversaire : risque de se faire tacler.
    const { o, lvl } = threat;
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.6 * lvl;
    ctx.strokeStyle = '#ff2d3d'; ctx.lineWidth = 0.12 + 0.12 * lvl;
    ctx.beginPath(); ctx.arc(user.x, user.y, 1.4 + 0.25 * pulse * lvl, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([0.4, 0.3]);
    ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(user.x, user.y); ctx.stroke();
    ctx.restore();
  }
}

function drawTackleHud() {
  const chance = tackleChance();
  const threat = tackleThreat();
  let txt = null, col = null;
  if (threat && threat.lvl > 0.35) { txt = threat.lvl > 0.75 ? '⚠️ Attention, tacle !' : '⚠️ Adversaire proche'; col = 'rgba(220,30,45,.9)'; }
  else if (chance) { txt = chance.d < 2.8 ? '🦵 Tacle possible : tape l\'écran !' : '🦵 Tape l\'écran pour tacler'; col = 'rgba(200,140,0,.92)'; }
  if (!txt) return;
  ctx.save();
  ctx.font = 'bold 15px system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  const w = ctx.measureText(txt).width + 22, x = SW / 2, y = Math.min(SH * 0.62 + 130, SH - 70);
  roundRect(x - w / 2, y - 15, w, 30, 15); ctx.fillStyle = col; ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(txt, x, y);
  ctx.restore();
}

// ---------- Écran de stratégie (à chaque arrêt de jeu) ----------
const TACTICS_TIME = 7;

function chooseOppTactic() {
  const diff = state.score[1] - state.score[0];
  const late = state.time > MATCH_LEN * 0.6;
  let pool;
  if (diff < 0) pool = ['pressing', 'contre', 'pressing'];
  else if (diff > 0 && late) pool = ['blocbas', 'contre'];
  else pool = ['equilibre', 'possession', 'ailes', 'contre', 'pressing'];
  if (state.tactic[1] === 'equilibre' || Math.random() < 0.45) state.tactic[1] = pool[Math.floor(Math.random() * pool.length)];
}

function drawTacticPreview(cv, key) {
  const c = cv.getContext('2d');
  const W = cv.width, H = cv.height, sx = W / FW, sy = H / FL;
  c.fillStyle = '#3c9a40'; c.fillRect(0, 0, W, H);
  c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1;
  c.strokeRect(0.5, 0.5, W - 1, H - 1);
  c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
  c.strokeRect((CX - 20.16) * sx, 0, 40.32 * sx, 16.5 * sy);
  c.strokeRect((CX - 20.16) * sx, H - 16.5 * sy, 40.32 * sx, 16.5 * sy);
  const T = TACTICS[key];
  const bx = CX, byAtt = FL * 0.5, byDef = FL * 0.45;
  // Rouge : sans ballon (défense), bleu : avec ballon (attaque).
  FORMATION.forEach((f, i) => {
    if (f.role === 'GK') return;
    const p = { team: 0, role: f.role, hx: f.x * FW, hy: f.y * FL };
    const d = tacticTarget(p, T, bx, byDef, false);
    const a = tacticTarget(p, T, bx, byAtt, true);
    c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(d.x * sx, d.y * sy); c.lineTo(a.x * sx, a.y * sy); c.stroke();
    c.fillStyle = 'rgba(23,63,153,.55)';
    c.beginPath(); c.arc(d.x * sx, d.y * sy, 3, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#6cb4ff'; c.strokeStyle = '#fff';
    c.beginPath(); c.arc(a.x * sx, a.y * sy, 3.6, 0, Math.PI * 2); c.fill(); c.stroke();
    void i;
  });
}

let tacticsBuilt = false;
function buildTactics() {
  if (tacticsBuilt) return;
  tacticsBuilt = true;
  const grid = document.getElementById('tacGrid');
  TACTIC_KEYS.forEach((key) => {
    const T = TACTICS[key];
    const b = document.createElement('button');
    b.className = 'tac'; b.dataset.key = key;
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 98;
    drawTacticPreview(cv, key);
    const txt = document.createElement('div');
    txt.className = 'tac-txt';
    txt.innerHTML = `<b>${T.icon} ${T.name}</b><span>${T.desc}</span>`;
    b.append(cv, txt);
    b.addEventListener('click', () => { state.tactic[0] = key; closeTactics(); });
    grid.append(b);
  });
  document.getElementById('tacKeep').addEventListener('click', closeTactics);
}

function openTactics(reason) {
  if (state.mode !== 'play') return;
  buildTactics();
  chooseOppTactic();
  pointers.clear();
  state.tacticsOpen = true;
  state.tacticsT = TACTICS_TIME;
  document.getElementById('tacTitle').textContent = reason;
  const O = TACTICS[state.tactic[1]];
  document.getElementById('tacOpp').textContent = `Les Rouges jouent : ${O.icon} ${O.name}`;
  document.querySelectorAll('.tac').forEach((el) => el.classList.toggle('current', el.dataset.key === state.tactic[0]));
  document.getElementById('tacKeep').textContent = `Continuer : ${TACTICS[state.tactic[0]].name}`;
  document.getElementById('tactics').classList.remove('hidden');
}

function closeTactics() {
  state.tacticsOpen = false;
  document.getElementById('tactics').classList.add('hidden');
  showMsg(`${tac(0).icon} ${tac(0).name}`, 1);
}

// ---------- Boucle ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.033, (now - last) / 1000);
  last = now;
  update(dt);
  render();
  requestAnimationFrame(frame);
}

// Démo en arrière-plan pendant l'écran d'accueil
makePlayers();
kickoff(0);
state.pause = 0;

function begin() {
  const cb = document.getElementById('compassChk');
  if (cb && cb.checked) requestCompassPermission().then((ok) => setCompass(ok));
  else if (cb) setCompass(false);
  document.getElementById('intro').classList.add('hidden');
  document.getElementById('end').classList.add('hidden');
  const el = document.documentElement;
  if (el.requestFullscreen && matchMedia('(pointer: coarse)').matches) el.requestFullscreen().catch(() => {});
  startMatch();
}
document.getElementById('startBtn').addEventListener('click', begin);
document.getElementById('startBtnTop').addEventListener('click', begin);
document.getElementById('againBtn').addEventListener('click', begin);
{
  const cb = document.getElementById('compassChk');
  if (cb) cb.checked = compass.enabled || (localStorageGet('ff-compass') === null && matchMedia('(pointer: coarse)').matches);
}
function localStorageGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }

// Hooks de test
window.__game = { state, ball, get players() { return players; }, get user() { return user; }, cam, compass, worldToScreen };

requestAnimationFrame(frame);
