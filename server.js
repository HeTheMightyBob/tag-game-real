'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (_req, res) => res.send('ok'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 2048 });

// ---------- tuning ----------
const W = 1800, H = 1100, R = 16;
const HIDER_SPEED = 200;
const TAGGER_SPEED = 220;
const HIDE_TIME = 8;
const ROUND_TIME = 120;
const OVER_TIME = 5;
const VIEW_W = 900, VIEW_H = 560;
const TICK = 60, SEND_EVERY = 2;
const MAX_PLAYERS = 12;
const MAX_PADS = 10, MAX_PORTALS = 5, MAX_LAUNCHERS = 8, MAX_BARRIERS = 6;
const SMOKE_R = 140; // hide radius for smoke clouds
const COLORS = ['#4cc9f0', '#80ed99', '#ffd166', '#c77dff', '#ff9f1c', '#06d6a0',
  '#f78fb3', '#a7c957', '#90e0ef', '#e9c46a', '#b8c0ff', '#ffafcc'];

function addTrap(r, p, k) {
  const mine = r.traps.filter((t) => t.o === p.id && t.k === k);
  if (mine.length >= 3) r.traps.splice(r.traps.indexOf(mine[0]), 1);
  r.traps.push({ i: r.dId++, o: p.id, k, x: p.x, y: p.y, life: 30 });
}

const AB = {
  dash: { role: 'tagger', name: 'Dash', cd: 4, desc: 'Lunge forward in a burst', use(r, p) {
    const l = Math.hypot(p.in.x, p.in.y);
    p.dash = l > 0 ? { x: p.in.x / l, y: p.in.y / l } : { x: p.face.x, y: p.face.y };
    p.fx.dash = 0.25;
  } },
  radar: { role: 'tagger', name: 'Radar', cd: 15, desc: 'Reveal every hider for 3s', use(r, p) {
    p.fx.radar = 3; toast(r, 'The tagger used Radar!');
  } },
  snare: { role: 'tagger', name: 'Snare', cd: 12, desc: 'Hidden trap that roots a hider for 1.5s', use(r, p) { addTrap(r, p, 'snare'); } },
  quake: { role: 'tagger', name: 'Shockwave', cd: 12, desc: 'Slows hiders within range for 2.5s', use(r, p) {
    for (const h of r.players.values()) if (h.role === 'hider' && dist(p, h) < 200) h.fx.slow = 2.5;
    p.fx.pulse = 0.5;
  } },
  haste: { role: 'tagger', name: 'Haste', cd: 10, desc: 'Run 40% faster for 2s', use(r, p) { p.fx.haste = 2; } },
  sprint: { role: 'hider', name: 'Sprint', cd: 8, desc: 'Outrun the tagger for 1.5s', use(r, p) { p.fx.sprint = 1.5; } },
  decoy: { role: 'hider', name: 'Decoy', cd: 12, desc: 'Drop a fake hider that runs off', use(r, p) {
    const mine = r.decoys.filter((d) => d.o === p.id);
    if (mine.length >= 2) r.decoys.splice(r.decoys.indexOf(mine[0]), 1);
    r.decoys.push({ i: r.dId++, o: p.id, x: p.x, y: p.y, dx: p.face.x, dy: p.face.y, life: 6 });
  } },
  smoke: { role: 'hider', name: 'Smoke', cd: 22, desc: 'Large cloud that hides hiders inside from the tagger', use(r, p) {
    r.smokes.push({ i: r.dId++, x: p.x, y: p.y, life: 8 });
  } },
  mine: { role: 'hider', name: 'Stun mine', cd: 15, desc: 'Hidden trap that stuns the tagger for 1.5s', use(r, p) { addTrap(r, p, 'mine'); } },
  blink: { role: 'hider', name: 'Blink', cd: 10, desc: 'Teleport a short way forward', use(r, p) {
    let x = p.x, y = p.y;
    for (let d = 10; d <= 240; d += 10) {
      const nx = p.x + p.face.x * d, ny = p.y + p.face.y * d;
      if (hits(r, nx, ny, R)) break;
      x = nx; y = ny;
    }
    p.x = x; p.y = y;
  } },
};
const POOL = Object.entries(AB).map(([id, a]) => ({ id, role: a.role, name: a.name, cd: a.cd, desc: a.desc }));
const DEFAULT_LOADOUT = { tagger: ['dash', 'radar', 'snare'], hider: ['sprint', 'decoy', 'smoke'] };

// ---------- basic maps (walls only) ----------
const MAPS = {
  yard: {
    id: 'yard', name: 'School Yard', desc: 'Corners, alleys, and a central block',
    obst: [
      [260, 180, 220, 50], [260, 180, 50, 200], [700, 100, 50, 240],
      [950, 260, 280, 50], [1380, 140, 50, 230], [1380, 320, 220, 50],
      [1650, 420, 50, 200], [140, 560, 240, 50], [560, 470, 50, 280],
      [560, 700, 260, 50], [900, 520, 180, 180], [1220, 640, 50, 260],
      [1220, 640, 260, 50], [1560, 780, 200, 50], [330, 880, 280, 50],
      [900, 880, 50, 170], [1100, 940, 300, 50],
    ],
  },
  cross: {
    id: 'cross', name: 'Crossroads', desc: 'Open middle with four wall clusters',
    obst: [
      [200, 200, 200, 50], [200, 200, 50, 200],
      [1400, 200, 200, 50], [1550, 200, 50, 200],
      [200, 850, 200, 50], [200, 700, 50, 200],
      [1400, 850, 200, 50], [1550, 700, 50, 200],
      [700, 150, 400, 50], [700, 900, 400, 50],
      [150, 500, 200, 50], [1450, 500, 200, 50],
      [850, 400, 100, 300],
    ],
  },
  lanes: {
    id: 'lanes', name: 'Lanes', desc: 'Parallel corridors for long chases',
    obst: [
      [300, 100, 50, 350], [300, 550, 50, 400],
      [550, 100, 50, 400], [550, 600, 50, 350],
      [800, 100, 50, 300], [800, 500, 50, 450],
      [1050, 100, 50, 450], [1050, 650, 50, 300],
      [1300, 100, 50, 350], [1300, 550, 50, 400],
      [150, 480, 120, 50], [1530, 480, 120, 50],
    ],
  },
  arena: {
    id: 'arena', name: 'Arena', desc: 'Mostly open with a few cover pieces',
    obst: [
      [400, 250, 160, 50], [1240, 250, 160, 50],
      [400, 800, 160, 50], [1240, 800, 160, 50],
      [250, 450, 50, 200], [1500, 450, 50, 200],
      [820, 480, 160, 140],
      [700, 150, 400, 40], [700, 910, 400, 40],
    ],
  },
};
const MAP_LIST = Object.values(MAPS).map((m) => ({ id: m.id, name: m.name, desc: m.desc }));

const PLACE_TYPES = {
  pad: { name: 'Launch pad', parts: 1, desc: 'Boosts you in the direction you face' },
  portal: { name: 'Teleporter pair', parts: 2, desc: 'Place entrance, then exit' },
  launcher: { name: 'Smoke launcher', parts: 1, desc: 'Periodically fires a smoke cloud' },
  barrier: { name: 'Barrier + button', parts: 2, desc: 'Place the wall, then its button' },
};

// ---------- helpers ----------
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const r1 = (n) => Math.round(n * 10) / 10;

function mapObst(r) {
  const obst = [...r.mapDef.obst];
  for (const b of r.barriers) {
    if (!b.open) obst.push([b.x, b.y, b.w, b.h]);
  }
  return obst;
}

function hits(r, x, y, rad) {
  if (x < rad || y < rad || x > W - rad || y > H - rad) return true;
  for (const [ox, oy, ow, oh] of mapObst(r)) {
    const cx = clamp(x, ox, ox + ow), cy = clamp(y, oy, oy + oh);
    const dx = x - cx, dy = y - cy;
    if (dx * dx + dy * dy < rad * rad) return true;
  }
  return false;
}

function collide(r, p) {
  p.x = clamp(p.x, R, W - R);
  p.y = clamp(p.y, R, H - R);
  for (const [ox, oy, ow, oh] of mapObst(r)) {
    const cx = clamp(p.x, ox, ox + ow), cy = clamp(p.y, oy, oy + oh);
    const dx = p.x - cx, dy = p.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 < R * R) {
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x += (dx / d) * (R - d);
        p.y += (dy / d) * (R - d);
      } else {
        const l = p.x - ox, rt = ox + ow - p.x, t = p.y - oy, btm = oy + oh - p.y;
        const m = Math.min(l, rt, t, btm);
        if (m === l) p.x = ox - R;
        else if (m === rt) p.x = ox + ow + R;
        else if (m === t) p.y = oy - R;
        else p.y = oy + oh + R;
      }
    }
  }
}

function spawnPoint(r, awayFrom, minDist) {
  for (let i = 0; i < 80; i++) {
    const x = 40 + Math.random() * (W - 80), y = 40 + Math.random() * (H - 80);
    if (hits(r, x, y, R + 12)) continue;
    if (awayFrom && Math.hypot(x - awayFrom.x, y - awayFrom.y) < minDist) continue;
    return { x, y };
  }
  return { x: 100, y: 100 };
}

function clearPlaced(r) {
  r.pads = [];
  r.portals = [];
  r.launchers = [];
  r.barriers = [];
}

function resetFeatureState(r) {
  for (const p of r.pads) p.cd = 0;
  for (const l of r.launchers) l.timer = l.period * 0.4;
  for (const b of r.barriers) { b.open = false; b.cd = 0; }
}

function clearPendingPlace(r) {
  for (const p of r.players.values()) {
    p.pendingPlace = null;
  }
}

// ---------- rooms ----------
let nextId = 1;
const rooms = new Map();

function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    r = {
      code, players: new Map(), hostId: null, phase: 'lobby', timer: 0,
      taggerId: null, decoys: [], traps: [], smokes: [], dId: 1, rosterDirty: true, result: null, tick: 0,
      mapId: 'yard', mapDef: MAPS.yard, pads: [], portals: [], launchers: [], barriers: [],
      roundsPlayed: 0,
    };
    rooms.set(code, r);
  }
  return r;
}

function send(p, obj) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(obj));
}
function broadcast(r, obj) {
  const s = JSON.stringify(obj);
  for (const p of r.players.values()) if (p.ws.readyState === 1) p.ws.send(s);
}
const toast = (r, m) => broadcast(r, { t: 'toast', m });

function resetPlayer(p) {
  p.cd = [0, 0, 0];
  p.fx = { dash: 0, sprint: 0, radar: 0, stun: 0, haste: 0, slow: 0, pulse: 0, launch: 0, portalCd: 0 };
  p.dash = { x: 1, y: 0 };
  p.launch = { x: 0, y: 0 };
  p.caught = false;
}

function toLobby(r) {
  r.phase = 'lobby';
  r.taggerId = null;
  r.decoys = []; r.traps = []; r.smokes = [];
  r.result = null;
  resetFeatureState(r);
  clearPendingPlace(r);
  for (const p of r.players.values()) {
    p.role = 'none';
    // After at least one finished round, each player may place one object
    if (r.roundsPlayed > 0) p.canPlace = true;
    resetPlayer(p);
    Object.assign(p, spawnPoint(r));
  }
  r.rosterDirty = true;
  broadcastFeatures(r);
}

function startRound(r) {
  const ps = [...r.players.values()];
  if (ps.length < 2) return toLobby(r);
  const min = Math.min(...ps.map((p) => p.taggerCount));
  const cands = ps.filter((p) => p.taggerCount === min);
  const tg = cands[Math.floor(Math.random() * cands.length)];
  tg.taggerCount++;
  r.taggerId = tg.id;
  r.decoys = []; r.traps = []; r.smokes = [];
  r.result = null;
  resetFeatureState(r);
  clearPendingPlace(r);
  for (const p of ps) p.canPlace = false;
  r.phase = 'hiding';
  r.timer = HIDE_TIME;
  const tp = spawnPoint(r);
  for (const p of ps) {
    resetPlayer(p);
    if (p === tg) {
      p.role = 'tagger';
      Object.assign(p, tp);
    } else {
      p.role = 'hider';
      Object.assign(p, spawnPoint(r, tp, 600));
    }
  }
  r.rosterDirty = true;
  toast(r, `${tg.name} is the tagger. Hide!`);
}

function endRound(r, winner) {
  const tg = r.players.get(r.taggerId);
  r.phase = 'roundover';
  r.timer = OVER_TIME;
  r.roundsPlayed++;
  const survivors = [...r.players.values()].filter((p) => p.role === 'hider');
  if (winner === 'tagger' && tg) tg.score += 2;
  if (winner === 'hiders') survivors.forEach((p) => (p.score += 2));
  r.result = { w: winner, tg: tg ? tg.name : '?', surv: survivors.length };
  r.decoys = []; r.traps = []; r.smokes = [];
  r.rosterDirty = true;
}

function removePlayer(r, p) {
  r.players.delete(p.id);
  if (r.players.size === 0) return rooms.delete(r.code);
  if (r.hostId === p.id) r.hostId = r.players.keys().next().value;
  if ((r.phase === 'hiding' || r.phase === 'playing') && r.taggerId === p.id) {
    endRound(r, 'abandoned');
  }
  r.rosterDirty = true;
}

// ---------- place objects ----------
function canStand(r, x, y) {
  return !hits(r, x, y, R + 4);
}

function featuresMsg(r) {
  return {
    t: 'features',
    pads: r.pads.map((p) => ({ x: r1(p.x), y: r1(p.y), dx: p.dx, dy: p.dy })),
    portals: r.portals.map((p) => ({ a: { x: r1(p.a.x), y: r1(p.a.y) }, b: { x: r1(p.b.x), y: r1(p.b.y) } })),
    launchers: r.launchers.map((l) => ({ x: r1(l.x), y: r1(l.y) })),
    barriers: r.barriers.map((b) => ({
      x: r1(b.x), y: r1(b.y), w: b.w, h: b.h, bx: r1(b.btn.x), by: r1(b.btn.y), o: b.open ? 1 : 0,
    })),
  };
}

function broadcastFeatures(r) {
  broadcast(r, featuresMsg(r));
}

function tryPlace(r, p, type) {
  if (r.phase !== 'lobby') return { ok: false, m: 'Only in the lobby.' };
  if (!p.canPlace && !p.pendingPlace) return { ok: false, m: 'You already placed this intermission.' };
  if (!PLACE_TYPES[type] && !(p.pendingPlace && p.pendingPlace.type === type)) {
    return { ok: false, m: 'Unknown object.' };
  }

  const x = p.x, y = p.y;
  if (!canStand(r, x, y)) return { ok: false, m: 'Too close to a wall.' };

  // continuing a two-part place
  if (p.pendingPlace) {
    const pend = p.pendingPlace;
    if (pend.type === 'portal') {
      if (r.portals.length >= MAX_PORTALS) return { ok: false, m: 'Max teleporters reached.' };
      if (Math.hypot(x - pend.x, y - pend.y) < 120) return { ok: false, m: 'Exit is too close to entrance.' };
      r.portals.push({ a: { x: pend.x, y: pend.y }, b: { x, y } });
      p.pendingPlace = null;
      p.canPlace = false;
      toast(r, `${p.name} placed a teleporter pair.`);
      broadcastFeatures(r);
      r.rosterDirty = true;
      return { ok: true, done: true };
    }
    if (pend.type === 'barrier') {
      if (r.barriers.length >= MAX_BARRIERS) return { ok: false, m: 'Max barriers reached.' };
      if (Math.hypot(x - pend.cx, y - pend.cy) < 40) return { ok: false, m: 'Button is too close to the wall.' };
      r.barriers.push({
        x: pend.x, y: pend.y, w: pend.w, h: pend.h,
        btn: { x, y }, open: false, cd: 0,
      });
      p.pendingPlace = null;
      p.canPlace = false;
      toast(r, `${p.name} placed a barrier.`);
      broadcastFeatures(r);
      r.rosterDirty = true;
      return { ok: true, done: true };
    }
  }

  if (!p.canPlace) return { ok: false, m: 'You already placed this intermission.' };

  if (type === 'pad') {
    if (r.pads.length >= MAX_PADS) return { ok: false, m: 'Max launch pads reached.' };
    const fx = p.face.x, fy = p.face.y;
    const len = Math.hypot(fx, fy) || 1;
    r.pads.push({ x, y, dx: fx / len, dy: fy / len, power: 500, cd: 0 });
    p.canPlace = false;
    toast(r, `${p.name} placed a launch pad.`);
    broadcastFeatures(r);
    r.rosterDirty = true;
    return { ok: true, done: true };
  }

  if (type === 'launcher') {
    if (r.launchers.length >= MAX_LAUNCHERS) return { ok: false, m: 'Max smoke launchers reached.' };
    r.launchers.push({ x, y, period: 12, life: 5, timer: 6 });
    p.canPlace = false;
    toast(r, `${p.name} placed a smoke launcher.`);
    broadcastFeatures(r);
    r.rosterDirty = true;
    return { ok: true, done: true };
  }

  if (type === 'portal') {
    if (r.portals.length >= MAX_PORTALS) return { ok: false, m: 'Max teleporters reached.' };
    p.pendingPlace = { type: 'portal', x, y };
    r.rosterDirty = true;
    return { ok: true, done: false, m: 'Entrance set. Walk to the exit and place again.' };
  }

  if (type === 'barrier') {
    if (r.barriers.length >= MAX_BARRIERS) return { ok: false, m: 'Max barriers reached.' };
    // Wall oriented by facing: mostly horizontal or vertical
    const horiz = Math.abs(p.face.x) >= Math.abs(p.face.y);
    const w = horiz ? 220 : 50;
    const h = horiz ? 50 : 220;
    const bx = clamp(x - w / 2, 40, W - 40 - w);
    const by = clamp(y - h / 2, 40, H - 40 - h);
    p.pendingPlace = { type: 'barrier', x: bx, y: by, w, h, cx: x, cy: y };
    r.rosterDirty = true;
    return { ok: true, done: false, m: 'Wall set. Walk to the button spot and place again.' };
  }

  return { ok: false, m: 'Unknown object.' };
}

// ---------- abilities ----------
function useAbility(r, p, i) {
  const id = p.loadout[p.role] && p.loadout[p.role][i];
  const a = AB[id];
  if (!a || a.role !== p.role || p.cd[i] > 0 || p.fx.stun > 0) return;
  if (p.role === 'tagger' && r.phase !== 'playing') return;
  if (p.role === 'hider' && r.phase !== 'playing' && r.phase !== 'hiding') return;
  a.use(r, p);
  p.cd[i] = a.cd;
}

// ---------- map feature sim ----------
function tickFeatures(r, dt, ps) {
  for (const pad of r.pads) {
    if (pad.cd > 0) pad.cd = Math.max(0, pad.cd - dt);
    for (const p of ps) {
      if (p.role === 'spec' || p.fx.stun > 0) continue;
      if (p.role === 'tagger' && r.phase === 'hiding') continue;
      if (pad.cd > 0) continue;
      if (Math.hypot(p.x - pad.x, p.y - pad.y) < 28) {
        const len = Math.hypot(pad.dx, pad.dy) || 1;
        p.launch = { x: pad.dx / len, y: pad.dy / len };
        p.fx.launch = 0.35;
        pad.cd = 1.2;
      }
    }
  }

  for (const portal of r.portals) {
    for (const p of ps) {
      if (p.role === 'spec' || p.fx.stun > 0 || p.fx.portalCd > 0) continue;
      if (p.role === 'tagger' && r.phase === 'hiding') continue;
      if (Math.hypot(p.x - portal.a.x, p.y - portal.a.y) < 26) {
        p.x = portal.b.x; p.y = portal.b.y;
        p.fx.portalCd = 1.5;
        collide(r, p);
      } else if (Math.hypot(p.x - portal.b.x, p.y - portal.b.y) < 26) {
        p.x = portal.a.x; p.y = portal.a.y;
        p.fx.portalCd = 1.5;
        collide(r, p);
      }
    }
  }

  for (const la of r.launchers) {
    la.timer -= dt;
    if (la.timer <= 0) {
      r.smokes.push({ i: r.dId++, x: la.x, y: la.y, life: la.life });
      la.timer = la.period;
    }
  }

  for (const b of r.barriers) {
    if (b.cd > 0) b.cd = Math.max(0, b.cd - dt);
    let pressed = false;
    for (const p of ps) {
      if (p.role === 'spec') continue;
      if (Math.hypot(p.x - b.btn.x, p.y - b.btn.y) < 24) { pressed = true; break; }
    }
    if (pressed && b.cd <= 0) {
      b.open = !b.open;
      b.cd = 1.5;
      toast(r, b.open ? 'A barrier opened!' : 'A barrier closed!');
    }
  }
}

// ---------- simulation ----------
function tickRoom(r, dt) {
  const ps = [...r.players.values()];

  if ((r.phase === 'hiding' || r.phase === 'playing') && ps.length < 2) toLobby(r);

  for (const p of ps) {
    for (let i = 0; i < 3; i++) if (p.cd[i] > 0) p.cd[i] = Math.max(0, p.cd[i] - dt);
    for (const k in p.fx) if (p.fx[k] > 0) p.fx[k] = Math.max(0, p.fx[k] - dt);

    const { x: ix, y: iy } = p.in;
    if (p.role === 'spec') {
      p.x = clamp(p.x + ix * 240 * dt, 0, W);
      p.y = clamp(p.y + iy * 240 * dt, 0, H);
      continue;
    }
    if (p.role === 'tagger' && r.phase === 'hiding') continue;
    if (p.fx.stun > 0) continue;
    let dx = ix, dy = iy;
    let speed = p.role === 'tagger' ? TAGGER_SPEED : HIDER_SPEED;
    // Allow free movement in lobby for placing
    if (r.phase === 'lobby') speed = 220;
    if (p.fx.launch > 0) {
      dx = p.launch.x; dy = p.launch.y; speed = 900;
    } else if (p.fx.dash > 0) {
      dx = p.dash.x; dy = p.dash.y; speed *= 3.2;
    } else if (p.fx.sprint > 0) {
      speed *= 1.55;
    }
    if (p.fx.haste > 0) speed *= 1.4;
    if (p.fx.slow > 0) speed *= 0.5;
    p.x += dx * speed * dt;
    p.y += dy * speed * dt;
    collide(r, p);
  }

  if (r.phase === 'hiding' || r.phase === 'playing') tickFeatures(r, dt, ps);

  for (const d of r.decoys) {
    d.life -= dt;
    const nx = d.x + d.dx * 170 * dt;
    if (hits(r, nx, d.y, R)) d.dx = -d.dx; else d.x = nx;
    const ny = d.y + d.dy * 170 * dt;
    if (hits(r, d.x, ny, R)) d.dy = -d.dy; else d.y = ny;
  }
  r.decoys = r.decoys.filter((d) => d.life > 0);
  for (const t of r.traps) t.life -= dt;
  r.traps = r.traps.filter((t) => t.life > 0);
  for (const sm of r.smokes) sm.life -= dt;
  r.smokes = r.smokes.filter((sm) => sm.life > 0);

  if (r.phase === 'hiding') {
    r.timer -= dt;
    if (r.timer <= 0) { r.phase = 'playing'; r.timer = ROUND_TIME; r.rosterDirty = true; }
  } else if (r.phase === 'playing') {
    r.timer -= dt;
    const tg = r.players.get(r.taggerId);
    if (tg && tg.fx.stun <= 0) {
      for (const h of ps) {
        if (h.role === 'hider' && dist(tg, h) < 2 * R + 2) {
          h.role = 'spec'; h.caught = true; tg.score += 1;
          r.rosterDirty = true;
          toast(r, `${tg.name} tagged ${h.name}!`);
        }
      }
      for (const d of r.decoys) {
        if (dist(tg, d) < 2 * R) {
          d.life = 0;
          tg.fx.stun = 1.5;
          toast(r, 'The tagger hit a decoy and is stunned!');
        }
      }
    }
    for (const t of r.traps) {
      if (t.k === 'snare') {
        for (const h of ps) {
          if (h.role === 'hider' && t.life > 0 && dist(h, t) < 24) {
            h.fx.stun = 1.5; t.life = 0; toast(r, `${h.name} was snared!`);
          }
        }
      } else if (tg && tg.fx.stun <= 0 && dist(tg, t) < 24) {
        tg.fx.stun = 1.5; t.life = 0; toast(r, 'The tagger hit a mine and is stunned!');
      }
    }
    const hiders = ps.filter((p) => p.role === 'hider');
    if (hiders.length === 0) endRound(r, 'tagger');
    else if (r.timer <= 0) endRound(r, 'hiders');
  } else if (r.phase === 'roundover') {
    r.timer -= dt;
    if (r.timer <= 0) toLobby(r);
  }
}

const mask = (p) => (p.fx.dash > 0 ? 1 : 0) | (p.fx.sprint > 0 ? 2 : 0) | (p.fx.radar > 0 ? 4 : 0) |
  (p.fx.stun > 0 ? 8 : 0) | (p.fx.pulse > 0 ? 16 : 0) | (p.fx.haste > 0 ? 32 : 0) | (p.fx.slow > 0 ? 64 : 0) |
  (p.fx.launch > 0 ? 128 : 0);

const inView = (v, o) => Math.abs(v.x - o.x) <= VIEW_W / 2 + 40 && Math.abs(v.y - o.y) <= VIEW_H / 2 + 40;
const smoked = (r, h, v) => r.smokes.some((s) => dist(h, s) < SMOKE_R) && dist(h, v) > 45 &&
  !r.smokes.some((s) => dist(h, s) < SMOKE_R && dist(v, s) < SMOKE_R);

function snapshotFor(r, v) {
  const live = r.phase === 'hiding' || r.phase === 'playing';
  const filter = live && v.role !== 'spec';
  const radar = v.role === 'tagger' && v.fx.radar > 0;
  const ps = [];
  for (const p of r.players.values()) {
    if (p !== v) {
      if (p.role === 'spec' && v.role !== 'spec') continue;
      if (filter && !(radar && p.role === 'hider')) {
        if (!inView(v, p)) continue;
        if (v.role === 'tagger' && p.role === 'hider' && smoked(r, p, v)) continue;
      }
    }
    ps.push({ i: p.id, x: r1(p.x), y: r1(p.y), s: mask(p) });
  }
  const dc = [], tr = [], sm = [];
  for (const d of r.decoys) if (!filter || inView(v, d)) dc.push({ i: d.i, o: d.o, x: r1(d.x), y: r1(d.y) });
  for (const t of r.traps) {
    const ok = v.role === 'spec' || (t.k === 'snare' ? v.role === 'tagger' : v.role === 'hider');
    if (ok && (!filter || inView(v, t))) tr.push({ i: t.i, k: t.k, x: r1(t.x), y: r1(t.y) });
  }
  for (const s of r.smokes) if (!filter || inView(v, s)) sm.push({ i: s.i, x: r1(s.x), y: r1(s.y) });

  const pads = r.pads.map((p) => ({ x: r1(p.x), y: r1(p.y), dx: p.dx, dy: p.dy }));
  const portals = r.portals.map((p) => ({ a: { x: r1(p.a.x), y: r1(p.a.y) }, b: { x: r1(p.b.x), y: r1(p.b.y) } }));
  const launchers = r.launchers.map((l) => ({ x: r1(l.x), y: r1(l.y), t: r1(l.timer) }));
  const barriers = r.barriers.map((b) => ({
    x: r1(b.x), y: r1(b.y), w: b.w, h: b.h, bx: r1(b.btn.x), by: r1(b.btn.y), o: b.open ? 1 : 0,
  }));

  return {
    t: 's', ph: r.phase, tm: r1(Math.max(0, r.timer)), ps, dc, tr, sm,
    cd: v.cd.map(r1), ld: v.loadout[v.role] || [], res: r.phase === 'roundover' ? r.result : null,
    pads, portals, launchers, barriers, mapId: r.mapId,
    canPlace: !!v.canPlace, pending: v.pendingPlace ? v.pendingPlace.type : null,
  };
}

function rosterMsg(r) {
  return {
    t: 'roster', host: r.hostId, tg: r.taggerId, mapId: r.mapId, rounds: r.roundsPlayed,
    ps: [...r.players.values()].map((p) => ({
      id: p.id, n: p.name, c: p.color, sc: p.score, r: p.role, x: p.caught ? 1 : 0,
      canPlace: !!p.canPlace, pending: p.pendingPlace ? p.pendingPlace.type : null,
    })),
  };
}

function mapPayload(r) {
  return {
    W, H, R, vw: VIEW_W, vh: VIEW_H,
    obst: r.mapDef.obst,
    pads: r.pads.map((p) => ({ x: p.x, y: p.y, dx: p.dx, dy: p.dy })),
    portals: r.portals.map((p) => ({ a: { ...p.a }, b: { ...p.b } })),
    launchers: r.launchers.map((l) => ({ x: l.x, y: l.y })),
    barriers: r.barriers.map((b) => ({
      x: b.x, y: b.y, w: b.w, h: b.h, bx: b.btn.x, by: b.btn.y, o: b.open ? 1 : 0,
    })),
    mapId: r.mapId, maps: MAP_LIST, smokeR: SMOKE_R,
    placeTypes: Object.entries(PLACE_TYPES).map(([id, t]) => ({ id, name: t.name, parts: t.parts, desc: t.desc })),
  };
}

setInterval(() => {
  for (const r of rooms.values()) {
    tickRoom(r, 1 / TICK);
    r.tick++;
    if (r.rosterDirty) { r.rosterDirty = false; broadcast(r, rosterMsg(r)); }
    if (r.tick % SEND_EVERY === 0) {
      for (const p of r.players.values()) send(p, snapshotFor(r, p));
    }
  }
}, 1000 / TICK);

// ---------- sockets ----------
wss.on('connection', (ws) => {
  let me = null, room = null;
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;

    if (m.t === 'join' && !me) {
      let code = String(m.room || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!code) code = Math.random().toString(36).slice(2, 6).toUpperCase();
      const r = getRoom(code);
      if (r.players.size >= MAX_PLAYERS) {
        ws.send(JSON.stringify({ t: 'error', m: 'That room is full (12 players).' }));
        return;
      }
      const name = String(m.name || '').replace(/[^\w \-]/g, '').trim().slice(0, 14) || 'Player';
      const used = new Set([...r.players.values()].map((p) => p.color));
      me = {
        id: nextId++, ws, name, color: COLORS.find((c) => !used.has(c)) || COLORS[0],
        score: 0, taggerCount: 0, role: 'none', loadout: JSON.parse(JSON.stringify(DEFAULT_LOADOUT)),
        in: { x: 0, y: 0 }, face: { x: 1, y: 0 },
        canPlace: r.roundsPlayed > 0 && r.phase === 'lobby',
        pendingPlace: null,
        ...spawnPoint(r),
      };
      resetPlayer(me);
      const live = r.phase !== 'lobby';
      if (live) me.role = 'spec';
      room = r;
      r.players.set(me.id, me);
      if (!r.hostId) r.hostId = me.id;
      r.rosterDirty = true;
      send(me, {
        t: 'welcome', id: me.id, room: code, abil: POOL,
        map: mapPayload(r),
      });
      return;
    }
    if (!me || !room) return;

    if (m.t === 'input') {
      let x = clamp(+m.x || 0, -1, 1), y = clamp(+m.y || 0, -1, 1);
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      me.in = { x, y };
      const l2 = Math.hypot(x, y); if (l2 > 0.05) me.face = { x: x / l2, y: y / l2 };
    } else if (m.t === 'ability') {
      useAbility(room, me, m.i === 2 ? 2 : m.i === 1 ? 1 : 0);
    } else if (m.t === 'loadout') {
      if (room.phase === 'lobby') {
        for (const role of ['tagger', 'hider']) {
          const ids = m[role];
          if (Array.isArray(ids) && ids.length === 3 && new Set(ids).size === 3 &&
              ids.every((id) => AB[id] && AB[id].role === role)) me.loadout[role] = ids.slice();
        }
      }
    } else if (m.t === 'map') {
      if (room.hostId === me.id && room.phase === 'lobby' && MAPS[m.id]) {
        room.mapId = m.id;
        room.mapDef = MAPS[m.id];
        clearPlaced(room);
        clearPendingPlace(room);
        for (const p of room.players.values()) {
          Object.assign(p, spawnPoint(room));
          // Keep place tokens if intermission is active
        }
        room.rosterDirty = true;
        broadcast(room, { t: 'map', map: mapPayload(room) });
        toast(room, `Map set to ${room.mapDef.name}. Placed objects cleared.`);
      }
    } else if (m.t === 'place') {
      const type = String(m.type || '');
      const res = tryPlace(room, me, type);
      if (!res.ok) send(me, { t: 'toast', m: res.m || 'Could not place.' });
      else if (res.m) send(me, { t: 'toast', m: res.m });
    } else if (m.t === 'cancelPlace') {
      if (me.pendingPlace) {
        me.pendingPlace = null;
        room.rosterDirty = true;
        send(me, { t: 'toast', m: 'Placement cancelled.' });
      }
    } else if (m.t === 'start') {
      if (room.hostId === me.id && room.phase === 'lobby' && room.players.size >= 2) startRound(room);
    }
  });

  ws.on('close', () => { if (me && room) removePlayer(room, me); });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);

server.listen(PORT, '0.0.0.0', () => console.log(`Tag game running on port ${PORT}`));
