/* EXiLED teknoa 2d — the shared streets.
   Everyone walking Nova City at the same time sees everyone else, over
   Supabase Realtime (the chat's project). Nothing here touches the run:
   joules, outfits and apartments stay in each browser. Only where you
   stand, which way you face and how you look goes out.

   One channel per district (later, per interior), so a player only hears
   from the island they are on. On top of that everyone sits in one more
   channel, EVERYONE, that carries nothing but presence: it is only there
   to count who is playing anywhere at all. A step goes out at most twice a second and
   only while walking; standing still costs nothing.

   Handing something over (overworld.js does the asking and the pockets):
   give (an offer) → reply (yes or no) → sent (the thing) or gone. Each one
   names who it's for, and only comes from someone on this channel.
   Riding along in someone's boat (BOATS.md step 7) goes the same way:
   ride (may i come aboard) → seat (yes or no) → off (i stepped off). A
   passenger says r: 1 with where they are, and nobody draws them: they're
   inside the hull.

   Names are only drawn when lobby-pass signed them (see
   supabase/functions/_shared/lobby.js). Anything else is "stranger". */
(function (root) {
  var URL_ = 'https://jmksgecmpzrsivujutma.supabase.co';
  var KEY = 'sb_publishable_eu7ES97Ahy_VbVID5BPoTg_LKXSlhHM';
  /* the public half of LOBBY_SIGN_KEY. teknoa2d/lobby_keys.mjs writes it */
  /* PUBKEY */ var PUB = {"kty":"EC","crv":"P-256","x":"TjcCmxMhi7OylZEZqlgL3nBS6PkWk30QTHKNjMIHiYY","y":"Lhf-0O9u76d6EM1ifZzehkhc1VeV6yjtwPC11uFOfhA"}; /* /PUBKEY */
  var SEND_MS = 500, BEAT_MS = 25000, MAX_SHOWN = 40;

  var ws = null, room = '', joinRef = 0, ref = 0, beat = 0, retry = 0, retryT = 0;
  var want = false, sid = '', pass = null, me = null, others = {}, lastSent = 0, sendT = 0, pending = null;
  var pubKey = null, checked = {};
  /* the whole-game headcount: presence key → metas held */
  var EVERYONE = 'realtime:t2d-everyone', allRef = 0, everyone = {};

  function hex(n) { var a = new Uint8Array(n), s = ''; root.crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += ('0' + a[i].toString(16)).slice(-2); return s; }
  function topic() { return 'realtime:t2d-' + room; }
  function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }

  /* ── names ─────────────────────────────────────────────────── */
  function unb64url(s) {
    var bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function passText(p) { return 'teknoa|' + p.sid + '|' + p.n + '|' + p.o + '|' + p.exp; }
  /* resolves to the name to draw, '' for a stranger */
  function nameOf(p, who) {
    if (!p || typeof p !== 'object' || p.sid !== who || !(p.exp > Date.now()) || typeof p.n !== 'string' || !p.n) return Promise.resolve('');
    var k = passText(p) + '|' + p.sig;
    if (checked[k] !== undefined) return Promise.resolve(checked[k]);
    if (!pubKey) pubKey = root.crypto.subtle.importKey('jwk', PUB, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return pubKey.then(function (key) {
      return root.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64url(p.sig), new TextEncoder().encode(passText(p)));
    }).then(function (ok) { return (checked[k] = ok ? p.n.slice(0, 25) : ''); }, function () { return (checked[k] = ''); });
  }
  function getPass(handle) {
    var owner = '';
    try { owner = root.localStorage.getItem('exiled.owner') || ''; } catch (e) {}
    var body = { handle: handle, sid: sid };
    if (owner) body.owner = owner;
    return root.fetch(URL_ + '/functions/v1/lobby-pass', {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: KEY, Authorization: 'Bearer ' + KEY },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json(); }).then(function (j) { return j && j.ok ? j.pass : null; }, function () { return null; });
  }

  /* ── the others ────────────────────────────────────────────── */
  function cell(v) { v = Math.floor(+v); return v >= 0 && v < 4096 ? v : -1; }
  var FACE = { up: 1, down: 1, left: 1, right: 1 };
  function place(o, x, y, d, b, r) {
    x = cell(x); y = cell(y);
    if (x < 0 || y < 0) return;
    /* the way they face once they get there: a turn that came with the
       last step must outlast the walk, or they'd face the way they walked */
    if (FACE[d]) o.td = d;
    o.boat = !!b; o.bk = BOAT_K[b | 0] || (b ? 'slip' : ''); o.ride = r === 1;
    /* far off (they ran, or this is the first word): just put them there */
    if (o.x < 0 || Math.abs(x - o.x) + Math.abs(y - o.y) > 8) { o.x = o.tx = x; o.y = o.ty = y; o.fx = x; o.fy = y; o.t = 1; if (o.td) o.dir = o.td; return; }
    if (x === o.tx && y === o.ty && o.x === x && o.y === y && o.t >= 1 && o.td) o.dir = o.td;
    o.tx = x; o.ty = y;
  }
  /* their boat, tied up somewhere in this room: [x, y, facing, on the ground] */
  var DIR4 = ['up', 'down', 'left', 'right'], BOAT_K = [null, 'slip', 'yard', 'ship'];
  function moorOf(m) {
    if (!Array.isArray(m) || m.length < 4) return null;
    var x = cell(m[0]), y = cell(m[1]);
    if (x < 0 || y < 0) return null;
    return { x: x, y: y, d: DIR4[m[2]] || 'right', g: m[3] === 1, k: BOAT_K[m[4]] || 'slip' };
  }
  /* their boat's looks: [wood, sail, stripe (-1 none), patches, name] as
     numbers into engine.js BOAT_WOODS / BOAT_SAILS (BOATS.md step 8b) */
  function lookOfBoat(v) {
    if (!Array.isArray(v) || v.length < 4) return null;
    var n = function (x, hi) { x = Math.floor(+x); return x >= 0 && x <= hi ? x : -1; };
    var name = typeof v[4] === 'string' ? v[4].replace(/[^\w '\-.!?]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20) : '';
    return { w: Math.max(0, n(v[0], 15)), s: Math.max(0, n(v[1], 15)), s2: n(v[2], 15), p: Math.max(0, n(v[3], 3)), name: name };
  }
  function meet(id, meta) {
    if (id === sid || !meta) return;
    if (!others[id] && Object.keys(others).length >= MAX_SHOWN) return;
    var o = others[id] || (others[id] = { id: id, x: -1, y: -1, tx: -1, ty: -1, fx: 0, fy: 0, t: 1, dir: 'down', step: 0, name: '', look: {} });
    o.look = meta.l && typeof meta.l === 'object' ? meta.l : {};
    o.moor = moorOf(meta.m);
    o.bv = lookOfBoat(meta.v);
    place(o, meta.x, meta.y, meta.d, meta.b, meta.r);
    nameOf(meta.pass, id).then(function (n) { o.name = n; });
  }
  function onPresence(state, leaves) {
    Object.keys(state || {}).forEach(function (id) { var m = state[id].metas; meet(id, m && m[m.length - 1]); });
    Object.keys(leaves || {}).forEach(function (id) { delete others[id]; });
    if (state && Object.keys(state).some(function (id) { return id !== sid; })) say(true);
  }
  /* walk them a tile at a time toward where they said they are; called each frame */
  function step(dt, speed) {
    Object.keys(others).forEach(function (id) {
      var o = others[id];
      if (o.t < 1) { o.t = Math.min(1, o.t + dt * Math.max(speed, (Math.abs(o.tx - o.x) + Math.abs(o.ty - o.y) + 1) * 2.2)); return; }
      if (o.x === o.tx && o.y === o.ty) { if (o.td) o.dir = o.td; return; }
      o.fx = o.x; o.fy = o.y;
      if (o.x !== o.tx) { o.dir = o.tx > o.x ? 'right' : 'left'; o.x += o.tx > o.x ? 1 : -1; }
      else { o.dir = o.ty > o.y ? 'down' : 'up'; o.y += o.ty > o.y ? 1 : -1; }
      o.t = 0; o.step ^= 1;
    });
  }

  /* ── me ────────────────────────────────────────────────────── */
  function meta() { return { pass: pass, l: me.look, x: me.x, y: me.y, d: me.d, b: me.b | 0, m: me.m || 0, r: me.r ? 1 : 0, v: me.v || 0 }; }
  /* where i stand goes out at most every SEND_MS; force answers a newcomer */
  function say(force) {
    if (!me || !ws || ws.readyState !== 1 || !room) return;
    var now = Date.now();
    if (!force && now - lastSent < SEND_MS) { if (!sendT) sendT = setTimeout(function () { sendT = 0; say(); }, SEND_MS - (now - lastSent)); return; }
    lastSent = now;
    send({ topic: topic(), event: 'broadcast', ref: String(++ref), join_ref: String(joinRef),
           payload: { type: 'broadcast', event: 'at', payload: { s: sid, x: me.x, y: me.y, d: me.d, b: me.b | 0, r: me.r ? 1 : 0 } } });
  }
  function track() {
    send({ topic: topic(), event: 'presence', ref: String(++ref), join_ref: String(joinRef),
           payload: { type: 'presence', event: 'track', payload: meta() } });
  }

  /* ── handing things over ──────────────────────────────────── */
  var HAND = { give: 1, reply: 1, sent: 1, gone: 1, ride: 1, seat: 1, off: 1 };
  function tell(to, ev, body) {
    if (!HAND[ev] || !ws || ws.readyState !== 1 || !room) return false;
    body.s = sid; body.to = to;
    send({ topic: topic(), event: 'broadcast', ref: String(++ref), join_ref: String(joinRef),
           payload: { type: 'broadcast', event: ev, payload: body } });
    return true;
  }

  /* ── sea fights (BOATS.md step 10): a threat at sea is run by the game it
     found, and everyone on the street sees it and can shoot it. op f: here
     it is and how it's doing; s: a broadside hit it (to its runner); h: it
     hit your boat (to you); x: it sank or slipped away, and who hit it.
     Like gifts, each game trusts the others' word ─────────────── */
  var SEA_OPS = { f: 1, s: 1, h: 1, x: 1 };
  function sea(body) {
    if (!body || !SEA_OPS[body.op] || !ws || ws.readyState !== 1 || !room) return false;
    body.s = sid;
    send({ topic: topic(), event: 'broadcast', ref: String(++ref), join_ref: String(joinRef),
           payload: { type: 'broadcast', event: 'sea', payload: body } });
    return true;
  }

  /* ── the socket ────────────────────────────────────────────── */
  function join() {
    if (!room || !ws || ws.readyState !== 1) return;
    joinRef = ++ref;
    send({ topic: topic(), event: 'phx_join', ref: String(joinRef), join_ref: String(joinRef),
           payload: { config: { broadcast: { self: false, ack: false }, presence: { key: sid, enabled: true }, private: false } } });
  }
  function joinAll() {
    if (!ws || ws.readyState !== 1) return;
    allRef = ++ref;
    send({ topic: EVERYONE, event: 'phx_join', ref: String(allRef), join_ref: String(allRef),
           payload: { config: { broadcast: { self: false, ack: false }, presence: { key: sid, enabled: true }, private: false } } });
  }
  function headcount(state, leaves) {
    Object.keys(state || {}).forEach(function (id) { everyone[id] = (everyone[id] || 0) + ((state[id].metas || []).length || 1); });
    Object.keys(leaves || {}).forEach(function (id) { if ((everyone[id] = (everyone[id] || 0) - ((leaves[id].metas || []).length || 1)) <= 0) delete everyone[id]; });
  }
  function leave() {
    if (room && ws && ws.readyState === 1) send({ topic: topic(), event: 'phx_leave', ref: String(++ref), join_ref: String(joinRef), payload: {} });
    others = {};
  }
  function onMessage(e) {
    var m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m && m.topic === EVERYONE) {
      if (m.event === 'phx_reply' && m.ref === String(allRef) && m.payload && m.payload.status === 'ok')
        send({ topic: EVERYONE, event: 'presence', ref: String(++ref), join_ref: String(allRef), payload: { type: 'presence', event: 'track', payload: {} } });
      else if (m.event === 'presence_state') { everyone = {}; headcount(m.payload); }
      else if (m.event === 'presence_diff') headcount(m.payload && m.payload.joins, m.payload && m.payload.leaves);
      return;
    }
    if (!m || m.topic !== topic()) return;
    if (m.event === 'phx_reply' && m.ref === String(joinRef) && m.payload && m.payload.status === 'ok') { retry = 0; track(); return; }
    if (m.event === 'presence_state') return onPresence(m.payload);
    if (m.event === 'presence_diff') return onPresence(m.payload && m.payload.joins, m.payload && m.payload.leaves);
    if (m.event === 'broadcast' && m.payload && HAND[m.payload.event]) {
      var q = m.payload.payload || {}, from = others[q.s];
      if (from && sid && q.to === sid && typeof q.id === 'string' && q.id.length <= 40 && api.onGive) api.onGive(m.payload.event, q, from);
      return;
    }
    if (m.event === 'broadcast' && m.payload && m.payload.event === 'sea') {
      var b = m.payload.payload || {}, by = others[b.s];
      if (by && SEA_OPS[b.op] && (!b.to || b.to === sid) && api.onSea) api.onSea(b, by);
      return;
    }
    if (m.event === 'broadcast' && m.payload && m.payload.event === 'at') {
      var p = m.payload.payload || {}, o = others[p.s];
      if (o) place(o, p.x, p.y, p.d, p.b, p.r);
    }
  }
  function open() {
    if (!want || ws) return;
    try { ws = new root.WebSocket(URL_.replace('https:', 'wss:') + '/realtime/v1/websocket?apikey=' + encodeURIComponent(KEY) + '&vsn=1.0.0'); }
    catch (e) { ws = null; return later(); }
    ws.onopen = function () {
      join(); joinAll();
      clearInterval(beat);
      beat = setInterval(function () { send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) }); }, BEAT_MS);
    };
    ws.onmessage = onMessage;
    ws.onclose = function () { clearInterval(beat); ws = null; others = {}; everyone = {}; later(); };
    ws.onerror = function () { try { ws.close(); } catch (e) {} };
  }
  function later() {
    if (!want || retryT) return;
    var wait = Math.min(60000, 2000 * Math.pow(2, retry++));
    retryT = setTimeout(function () { retryT = 0; open(); }, wait);
  }

  /* ── what overworld.js calls ───────────────────────────────── */
  /* who: { handle, look, x, y, d } */
  function start(who, where) {
    if (want) return;
    want = true; sid = sid || hex(16); me = who; room = where || '';
    var p = pass && pass.exp - Date.now() > 600000 ? Promise.resolve(pass) : getPass(who.handle);
    p.then(function (got) { pass = got; if (!want) return; open(); if (ws && ws.readyState === 1) track(); });
  }
  function stop() {
    want = false; clearTimeout(retryT); retryT = 0; clearTimeout(sendT); sendT = 0;
    leave(); room = '';
    if (ws && ws.readyState === 1) send({ topic: EVERYONE, event: 'phx_leave', ref: String(++ref), join_ref: String(allRef), payload: {} });
    everyone = {};
    if (ws) { var w = ws; ws = null; w.onclose = null; try { w.close(); } catch (e) {} }
    clearInterval(beat); others = {};
  }
  function setRoom(r) {
    if (r === room) return;
    leave(); room = r; join();
  }
  /* b: they're in a boat (its kind, 1-3); r: riding in someone else's */
  function moved(x, y, d, b, r) {
    if (!me) return;
    var was = !!me.r;
    me.x = x; me.y = y; me.d = d; me.b = b | 0; me.r = !!r;
    if (was !== me.r && ws && ws.readyState === 1 && room) track();
    say(was !== me.r);
  }
  function restyle(look) { if (me) { me.look = look; track(); } }
  /* where my boat's tied up (0: nowhere to show). presence only, so it's
     re-sent only when it changes */
  function docked(m) {
    if (!me) return;
    var k = JSON.stringify(m || 0);
    if (k === JSON.stringify(me.m || 0)) return;
    me.m = m || 0;
    if (ws && ws.readyState === 1 && room) track();
  }
  /* what my boat looks like (presence only: re-sent only when it changes) */
  function boatLook(v) {
    if (!me) return;
    var k = JSON.stringify(v || 0);
    if (k === JSON.stringify(me.v || 0)) return;
    me.v = v || 0;
    if (ws && ws.readyState === 1 && room) track();
  }
  /* everyone else playing right now, wherever they are */
  function count() { return Object.keys(everyone).filter(function (id) { return id !== sid; }).length; }
  /* the ones you can see: a passenger is inside a hull */
  function list() { return Object.keys(others).map(function (id) { return others[id]; }).filter(function (o) { return o.x >= 0 && !o.ride; }); }
  /* one of them by id, passenger or not (null if they're not on this street) */
  function who(id) { var o = others[id]; return o && o.x >= 0 ? o : null; }

  var api = root.MFLobby = { start: start, stop: stop, setRoom: setRoom, moved: moved, restyle: restyle, docked: docked, boatLook: boatLook, step: step, list: list, who: who, count: count, tell: tell, onGive: null, sea: sea, onSea: null, get me() { return sid; },
                   get on() { return want; }, get live() { return !!(ws && ws.readyState === 1); },
                   _: { nameOf: nameOf, passText: passText, onMessage: onMessage, place: place, meet: meet, moorOf: moorOf, lookOfBoat: lookOfBoat, setSid: function (v) { sid = v; }, setPub: function (j) { PUB = j; pubKey = null; checked = {}; } } };
})(typeof window !== 'undefined' ? window : globalThis);
