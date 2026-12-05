/* EXiLED teknoa 2d — sea threats and cannons (BOATS.md step 10).
   The rules only: overworld.js spawns, steers and draws them, lobby.js
   carries them to everyone else on the street.

   Oms's picks (2026-12-04):
   - threats by water: safe inside the reef; smugglers near coasts, pirates
     in open sea, jörmun creatures in deep or far water. nights are riskier
   - cannons from the cove yard: skiff 0, sloop 1 a side, ship 2 a side.
     3000⚡ + 20 scrap a gun; shot 10 for 200⚡, kept in the hold
   - real-time broadsides: line a side up, A fires it, a reload after
   - hull HP 0 sinks her: the boat and her hold are gone
   - no guns, no fight: an unarmed boat gets a head start and a speed edge
   - the carpenter turns timber from the hold into hull, out of combat
   - a big hit can kill a crew member
   - wood sets the hull (x1 skiff / x2 sloop / x4 ship), +10 a patch
   - loot by type: smugglers joules + contraband, pirates joules + shot +
     scrap, creatures scales
   - shared: everyone near sees the same threat and can shoot it; shots
     never hurt a player's boat
   PLACEHOLDER: every number below but the prices Oms set */
(function (root) {
  var GUNS = { slip: 0, yard: 2, ship: 4 };
  var HULL_MULT = { slip: 1, yard: 2, ship: 4 }, PATCH_HP = 10;
  var GUN_COST = { joules: 3000, need: { scrap: 20 } }, SHOT = { n: 10, joules: 200 };
  var REPAIR_J = 10, TIMBER_HP = 5, CARP_SECS = 3;
  /* a broadside: how far it reaches, how far off the line it still hits,
     the damage per gun, the reload (crew shave a little off it) */
  var RANGE = 5, SPREAD = 1, GUN_DMG = 14, RELOAD = 3, CREW_RELOAD = 0.12;
  /* a hit this big (of her full hull) may take one of the crew with it */
  var BIG_HIT = 0.2, CREW_DIE = 0.35;

  /* who's out there. speed is tiles a second (you sail 6.3-8.6); guns fire a
     broadside at reach like yours; ram is what touching you does */
  var THREATS = {
    smuggler: { name: 'smugglers', zone: 'coast', kind: 'yard', hp: 90,  speed: 6.0, guns: 1, dmg: 8,  ram: 6,  reload: 4.5, sail: 'black', wood: 'cedar',
                hail: ['a low sloop running dark, no flag.\nsmugglers. they don\'t like being seen.'] },
    pirate:   { name: 'pirates',   zone: 'open',  kind: 'ship', hp: 180, speed: 7.2, guns: 2, dmg: 10, ram: 10, reload: 3.8, sail: 'red',   wood: 'teak',
                hail: ['a ship comes about to cut you off. red sails.\npirates.'] },
    serpent:  { name: 'a jörmun serpent', zone: 'deep', kind: 'serpent', hp: 240, speed: 7.8, guns: 0, dmg: 0, ram: 22, reload: 2.2,
                hail: ['the water ahead bulges, then splits.\nsomething long and scaled comes up out of the jörmun.'] }
  };
  /* the odds of meeting one, per tile sailed, by the water you're on */
  var ODDS = { coast: 0.004, open: 0.006, deep: 0.009 }, NIGHT = 1.8, QUIET_SECS = 40;

  /* contraband the smugglers drop: curios in shops.js (a pawn shop pays
     half), never on a shelf. the creatures' scales are shops.js RES.scale */
  var CONTRABAND = ['smokes', 'chips', 'rum'];

  /* ── her hull ─────────────────────────────────────────────── */
  function woods() { return (root.MFShops && root.MFShops.WOODS) || { pine: { hp: 60 } }; }
  function hullMax(b) {
    if (!b || typeof b !== 'object') return 0;
    var W = woods(), w = W[b.wood] || W.pine;
    return w.hp * (HULL_MULT[b.kind] || 1) + PATCH_HP * Math.max(0, b.patch | 0);
  }
  /* -1 (or nothing) in the save means full */
  function hull(b) { var m = hullMax(b); return !b ? 0 : b.hp >= 0 ? Math.min(m, b.hp) : m; }
  function gunsMax(b) { return (b && GUNS[b.kind]) || 0; }
  function guns(b) { return Math.max(0, Math.min(gunsMax(b), (b && b.guns) | 0)); }
  function perSide(b) { return Math.floor(guns(b) / 2) || (guns(b) ? 1 : 0); }
  function armed(b) { return guns(b) > 0; }

  /* ── the water: safe (inside the reef), coast, open, deep ─── */
  /* land: tiles to the nearest dry ground (0..), capped; deep: the jörmun at
     the map's edge (world.js fishZone says 'jormun'); reef: inside it */
  function zoneOf(o) {
    if (!o || o.reef) return 'safe';
    if (o.deep) return 'deep';
    return o.land <= 6 ? 'coast' : 'open';
  }
  function threatFor(zone) {
    for (var k in THREATS) if (THREATS[k].zone === zone) return k;
    return '';
  }
  /* a tile sailed: does something find you? */
  function roll(zone, dark, rng) {
    var p = ODDS[zone];
    if (!p) return '';
    p *= 1 + (NIGHT - 1) * Math.max(0, Math.min(1, dark || 0));
    return (rng || Math.random)() < p ? threatFor(zone) : '';
  }
  /* a new one: an unarmed boat gets a head start and they're slower on her */
  function spawn(kind, b, rng) {
    var T = THREATS[kind], r = rng || Math.random, unarmed = !armed(b);
    if (!T) return null;
    return { k: kind, hp: T.hp, max: T.hp, speed: T.speed * (unarmed ? 0.75 : 1), far: unarmed ? 10 : 7, cd: T.reload * (0.6 + r() * 0.4) };
  }

  /* ── a broadside ──────────────────────────────────────────── */
  var DIRV = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  /* which side of a boat facing d the point (dx, dy) is on, and whether a
     broadside from it reaches: along the side, within RANGE, at most SPREAD
     off the line. a gun doesn't fire forward or back */
  function sideOf(d, dx, dy) {
    var f = DIRV[d] || DIRV.right, along = dx * f[0] + dy * f[1], across = dx * -f[1] + dy * f[0];
    if (!across) return { side: '', hit: false, along: along, across: 0 };
    return { side: across > 0 ? 'right' : 'left', hit: Math.abs(across) <= RANGE && Math.abs(along) <= SPREAD, along: along, across: across };
  }
  function reload(b) {
    var cr = (b && b.crew) || [];
    return Math.max(1.4, RELOAD * (1 - CREW_RELOAD * Math.min(4, cr.length)));
  }
  /* one broadside's damage: each gun on that side, a little spread */
  function volley(n, per, rng) {
    var r = rng || Math.random, t = 0;
    for (var i = 0; i < n; i++) t += Math.round(per * (0.8 + r() * 0.4));
    return t;
  }
  function gunDmg(b, rng) { return volley(perSide(b), GUN_DMG, rng); }
  function foeDmg(kind, how, rng) {
    var T = THREATS[kind];
    if (!T) return 0;
    return how === 'ram' ? Math.round(T.ram * (0.8 + (rng || Math.random)() * 0.4)) : volley(T.guns, T.dmg, rng);
  }
  /* shot: one per gun fired, from the hold */
  function shotIn(s) { return ((s.hold && s.hold.items) || {}).shot || 0; }
  function useShot(s, n) {
    var h = s.hold && s.hold.items;
    if (!h || (h.shot || 0) < n) return false;
    h.shot -= n; if (!h.shot) delete h.shot;
    return true;
  }

  /* ── taking a hit ────────────────────────────────────────── */
  /* returns { hp, sunk, died: crew member or null } */
  function hurt(s, dmg, rng) {
    var b = s.boat;
    if (!b || dmg <= 0) return { hp: hull(b), sunk: false, died: null };
    var max = hullMax(b), hp = Math.max(0, hull(b) - dmg), died = null;
    b.hp = hp;
    var cr = b.crew || [];
    if (hp > 0 && cr.length && dmg >= max * BIG_HIT && (rng || Math.random)() < CREW_DIE) {
      died = cr.splice(Math.floor((rng || Math.random)() * cr.length), 1)[0];
    }
    return { hp: hp, sunk: hp <= 0, died: died };
  }
  /* she's gone: the boat, the hold, the crew with her (they swim for it) */
  function sink(s) {
    var b = s.boat;
    s.boat = 0;
    s.hold = { items: {}, res: {} };
    return b;
  }

  /* ── the carpenter: out of a fight, a bit of hull every CARP_SECS (two
     work twice as fast), a timber from the hold for every TIMBER_HP. the
     part-used timber is kept in b.chips so nothing's wasted ── */
  function carpenters(b) { return ((b && b.crew) || []).filter(function (c) { return c.role === 'carpenter'; }).length; }
  function mend(s, secs) {
    var b = s.boat, n = Math.min(2, carpenters(b));
    if (!b || !n) return { hp: 0, why: 'no carpenter' };
    var max = hullMax(b), now = hull(b);
    if (now >= max) return { hp: 0, why: 'whole' };
    var want = Math.min(max - now, Math.floor((secs * n) / CARP_SECS));
    if (want <= 0) return { hp: 0 };
    var res = s.hold && s.hold.res, got = 0;
    while (got < want) {
      if (!(b.chips > 0)) {
        if (!res || !(res.timber > 0)) break;
        res.timber--; if (!res.timber) delete res.timber;
        b.chips = TIMBER_HP;
      }
      b.chips--; got++;
    }
    b.hp = now + got >= max ? -1 : now + got;
    return { hp: got, why: got < want ? 'no timber' : '' };
  }
  /* ashore: the scrapper or the cove puts her right, by the HP */
  function repairCost(b) { return Math.max(0, hullMax(b) - hull(b)) * REPAIR_J; }
  function repair(MF, s) {
    var c = repairCost(s.boat);
    if (!c) return { ok: false, why: 'whole' };
    if (!MF.spend(s, c)) return { ok: false, why: 'short', cost: c };
    s.boat.hp = -1;
    return { ok: true, cost: c };
  }

  /* ── buying guns and shot at the cove yard ───────────────── */
  function gunShort(MF, s) {
    var out = [], h = (s.res || {}).scrap || 0;
    if (h < GUN_COST.need.scrap) out.push({ kind: 'scrap', have: h, need: GUN_COST.need.scrap });
    if (MF.joules(s) < GUN_COST.joules) out.push({ kind: 'joules', have: MF.joules(s), need: GUN_COST.joules });
    return out;
  }
  function buyGun(MF, s) {
    var b = s.boat;
    if (!b) return { ok: false, why: 'no boat' };
    if (!gunsMax(b)) return { ok: false, why: 'no room' };
    if (guns(b) >= gunsMax(b)) return { ok: false, why: 'full' };
    if (gunShort(MF, s).length || !MF.spend(s, GUN_COST.joules)) return { ok: false, why: 'short', short: gunShort(MF, s) };
    s.res.scrap -= GUN_COST.need.scrap; if (!s.res.scrap) delete s.res.scrap;
    b.guns = guns(b) + 1;
    return { ok: true, guns: b.guns };
  }
  /* shot goes straight into the hold; room counts */
  function buyShot(MF, s, room) {
    if (!s.boat) return { ok: false, why: 'no boat' };
    if (room < SHOT.n * SHOT_KG) return { ok: false, why: 'hold full' };
    if (!MF.spend(s, SHOT.joules)) return { ok: false, why: 'short' };
    if (!s.hold || typeof s.hold !== 'object') s.hold = { items: {}, res: {} };
    if (!s.hold.items) s.hold.items = {};
    s.hold.items.shot = (s.hold.items.shot || 0) + SHOT.n;
    return { ok: true, n: SHOT.n };
  }
  var SHOT_KG = 0.5;

  /* ── what they leave: the joules go straight to you, the rest wants room
     in the hold (whatever doesn't fit goes down with them) ── */
  function loot(kind, rng) {
    var r = rng || Math.random, n = function (a, b) { return a + Math.floor(r() * (b - a + 1)); };
    if (kind === 'smuggler') { var it = {}; it[CONTRABAND[Math.floor(r() * CONTRABAND.length)]] = 1; return { joules: n(80, 220), items: it, res: {} }; }
    if (kind === 'pirate') return { joules: n(300, 700), items: { shot: n(4, 10) }, res: { scrap: n(6, 14) } };
    if (kind === 'serpent') return { joules: 0, items: {}, res: { scale: n(1, 3) } };
    return { joules: 0, items: {}, res: {} };
  }

  /* ── the threat's mind, one decision at a time (overworld.js runs the
     clock and the steps). it wants to sit side-on at a few tiles if it has
     guns, or right on top of you if it doesn't. returns where to step next
     ('' to hold) and whether it fires or rams ── */
  function think(f, tx, ty, td) {
    var T = THREATS[f.k], dx = tx - f.x, dy = ty - f.y, dist = Math.abs(dx) + Math.abs(dy);
    var out = { step: '', fire: false, ram: false };
    if (!T) return out;
    if (dist <= 1) { out.ram = true; return out; }
    if (T.guns) {
      /* lined up on its side within reach: fire */
      var sd = sideOf(f.d, dx, dy);
      if (sd.hit) { out.fire = true; return out; }
      /* close the gap on the long axis, then sit off to the side on the short one */
      var adx = Math.abs(dx), ady = Math.abs(dy);
      if (adx > RANGE || ady > RANGE) out.step = adx >= ady ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      else if (adx <= ady) out.step = dx ? (dx > 0 ? 'right' : 'left') : (ady < 3 ? (dy > 0 ? 'up' : 'down') : '');
      else out.step = dy ? (dy > 0 ? 'down' : 'up') : (adx < 3 ? (dx > 0 ? 'left' : 'right') : '');
      /* sat on the line but facing wrong: turn side-on (holding still) */
      if (!out.step) out.turn = adx <= ady ? 'right' : 'down';
      return out;
    }
    out.step = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    return out;
  }

  /* ── what goes out on the street: small and flat ─────────── */
  var KINDS = Object.keys(THREATS);
  function pack(f) { return [f.id, KINDS.indexOf(f.k), f.x, f.y, ['up', 'down', 'left', 'right'].indexOf(f.d), Math.max(0, Math.round(f.hp)), f.max]; }
  function unpack(a) {
    if (!Array.isArray(a) || a.length < 7 || typeof a[0] !== 'string' || a[0].length > 24) return null;
    var k = KINDS[a[1]], x = Math.floor(+a[2]), y = Math.floor(+a[3]), hp = Math.floor(+a[5]), max = Math.floor(+a[6]);
    if (!k || !(x >= 0 && x < 4096 && y >= 0 && y < 4096) || !(max > 0 && max <= 10000) || !(hp >= 0 && hp <= max)) return null;
    return { id: a[0], k: k, x: x, y: y, d: ['up', 'down', 'left', 'right'][a[4]] || 'left', hp: hp, max: max };
  }

  root.MFSea = { GUNS: GUNS, HULL_MULT: HULL_MULT, PATCH_HP: PATCH_HP, GUN_COST: GUN_COST, SHOT: SHOT, REPAIR_J: REPAIR_J, TIMBER_HP: TIMBER_HP, CARP_SECS: CARP_SECS,
    RANGE: RANGE, SPREAD: SPREAD, GUN_DMG: GUN_DMG, RELOAD: RELOAD, BIG_HIT: BIG_HIT, CREW_DIE: CREW_DIE, THREATS: THREATS, ODDS: ODDS, NIGHT: NIGHT, QUIET_SECS: QUIET_SECS,
    CONTRABAND: CONTRABAND, SHOT_KG: SHOT_KG,
    hullMax: hullMax, hull: hull, gunsMax: gunsMax, guns: guns, perSide: perSide, armed: armed,
    zoneOf: zoneOf, threatFor: threatFor, roll: roll, spawn: spawn, sideOf: sideOf, reload: reload, volley: volley, gunDmg: gunDmg, foeDmg: foeDmg,
    shotIn: shotIn, useShot: useShot, hurt: hurt, sink: sink, carpenters: carpenters, mend: mend, repairCost: repairCost, repair: repair,
    gunShort: gunShort, buyGun: buyGun, buyShot: buyShot, loot: loot, think: think, pack: pack, unpack: unpack };
})(typeof window !== 'undefined' ? window : globalThis);
