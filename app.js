/* JB Up Board. One shared board; every move is logged with who made it. */
const CFG = window.UPCFG;
// The roster is not part of the published app. Live: read from the database after sign-in. Demo: roster.local.js.
let PEOPLE = [], P = {}, FLOOR = [];
function setPeople(list) { PEOPLE = list || []; P = Object.fromEntries(PEOPLE.map(p => [p.id, p])); FLOOR = PEOPLE.filter(p => p.floor !== false); }
setPeople(window.UPROSTER || []);
const LIVE = !!(CFG.firebase && CFG.firebase.apiKey);
const PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>';
const $ = id => document.getElementById(id);
const today = () => new Date().toLocaleDateString('en-CA');
const hhmm = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const minsSince = t => Math.max(1, Math.round((Date.now() - t) / 60000));
const nm = id => (P[id] ? P[id].name : id);

let B = null, STATS = {}, DAYS_ALL = {}, LOG = [], me = null, store = null, pip = null, lastPos = null;

/* ---------- the board record ---------- */
function seedOut() {
  const out = {}, wd = new Date().toLocaleDateString('en-US', { weekday: 'short' }), d = today();
  FLOOR.forEach(p => {
    if (p.leaveUntil && d < p.leaveUntil) out[p.id] = { cover: p.cover || '', why: 'On the schedule (leave)' };
    else if ((p.off || []).includes(wd)) out[p.id] = { cover: '', why: 'On the schedule (day off)' };
  });
  return out;
}
function norm(b) {
  if (!b || b.day !== today()) b = { day: today(), out: seedOut() };
  b.queue = b.queue || []; b.tied = b.tied || {}; b.down = b.down || {}; b.out = b.out || {}; b.ret = b.ret || {};
  return b;
}
const avail = b => b.queue.filter(id => !b.tied[id]);
const notIn = b => FLOOR.map(p => p.id).filter(id => !b.queue.includes(id) && !b.down[id] && !b.out[id]);

/* ---------- where the board is kept ---------- */
function fbStore() {
  firebase.initializeApp(CFG.firebase);
  const db = firebase.database();
  return {
    onBoard: cb => db.ref('up/board').on('value', s => cb(norm(s.val()))),
    tx: fn => db.ref('up/board').transaction(b => fn(norm(b))),
    log: e => db.ref('up/log/' + today()).push(e),
    onLog: cb => db.ref('up/log/' + today()).limitToLast(300).on('value', s => cb(Object.values(s.val() || {}))),
    stat: (id, f, n) => db.ref(`up/stats/${today()}/${id}/${f}`).transaction(v => (v || 0) + n),
    onStats: cb => db.ref('up/stats/' + today()).on('value', s => cb(s.val() || {})),
    onDays: cb => db.ref('up/stats').limitToLast(31).on('value', s => cb(s.val() || {}))
  };
}
function localStore() {
  const ch = ('BroadcastChannel' in window) ? new BroadcastChannel('upb') : null, subs = [];
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const set = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const fire = () => subs.forEach(f => f());
  if (ch) ch.onmessage = fire;
  const changed = () => { fire(); if (ch) ch.postMessage(1); };
  const k = s => 'upb-' + s + '-' + today();
  return {
    onBoard: cb => { const f = () => cb(norm(get('upb-board', null))); subs.push(f); f(); },
    tx: fn => { const b = fn(norm(get('upb-board', null))); if (b) { set('upb-board', b); changed(); } return Promise.resolve(); },
    log: e => { const l = get(k('log'), []); l.push(e); set(k('log'), l); changed(); },
    onLog: cb => { const f = () => cb(get(k('log'), [])); subs.push(f); f(); },
    stat: (id, f, n) => { const s = get(k('stats'), {}); s[id] = s[id] || {}; s[id][f] = (s[id][f] || 0) + n; set(k('stats'), s); changed(); },
    onStats: cb => { const f = () => cb(get(k('stats'), {})); subs.push(f); f(); },
    onDays: cb => { const f = () => { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key.startsWith('upb-stats-')) o[key.slice(10)] = get(key, {}); } } catch (e) {} cb(o); }; subs.push(f); f(); }
  };
}

/* ---------- moves. Each returns the log line; fx collects numbers to add ---------- */
const MOVES = {
  tapin(b, id) { if (b.queue.includes(id) || b.down[id]) return null; delete b.out[id]; b.queue.push(id); return nm(id) + ' tapped in (bottom of the line)'; },
  took(b, id, by, fx) { const slot = b.queue.indexOf(id) + 1; if (!slot) return null; fx.push([id, 'took', 1]); b.queue.splice(slot - 1, 1); delete b.tied[id]; delete b.ret[id]; b.down[id] = { kind: 'customer', at: Date.now(), slot }; return nm(id) + ' took a customer' + (by !== id ? ' (marked by ' + nm(by) + ')' : ''); },
  quick(b, id, by, fx) { const c = b.down[id]; if (!c || c.kind !== 'customer' || Date.now() - c.at > CFG.quickMinutes * 60000) return null; delete b.down[id]; const i = Math.min(c.slot - 1, b.queue.length); b.queue.splice(i, 0, id); fx.push([id, 'short', 1], [id, 'shortMin', minsSince(c.at)]); return nm(id) + ' is back in spot #' + (i + 1) + ' after a short customer (under ' + CFG.quickMinutes + ' minutes)'; },
  back(b, id, by, fx) {
    const d = b.down[id]; if (!d) return null; delete b.down[id];
    if (d.kind === 'lunch') {
      let i = Math.min(d.slot - 1, b.queue.length);
      while (i < b.queue.length && b.ret[b.queue[i]] && b.ret[b.queue[i]].slot <= d.slot && b.ret[b.queue[i]].at < d.at) i++;
      b.queue.splice(i, 0, id); b.ret[id] = { slot: d.slot, at: d.at }; fx.push([id, 'lunchMin', minsSince(d.at)]);
      return nm(id) + ' is back from lunch into spot #' + (i + 1) + (i + 1 !== d.slot ? ' (left from #' + d.slot + ')' : ' (the spot they left from)');
    }
    const m = minsSince(d.at); b.queue.push(id);
    if (m > CFG.longCustomerMinutes) { fx.push([id, 'ups', 1], [id, 'longCount', 1], [id, 'longMin', m]); return nm(id) + ' is back up at the bottom of the line after ' + m + ' minutes (long: check this one)'; }
    fx.push([id, 'ups', 1], [id, 'custMin', m]); if (m < CFG.quickMinutes) fx.push([id, 'brief', 1]); return nm(id) + ' is back up at the bottom of the line';
  },
  tied(b, id) { if (!b.queue.includes(id) || b.tied[id]) return null; b.tied[id] = Date.now(); return nm(id) + ' is tied up for a moment and keeps the spot'; },
  free(b, id, by, fx) { if (!b.tied[id]) return null; fx.push([id, 'tiedMin', minsSince(b.tied[id])]); delete b.tied[id]; return nm(id) + ' is free again, back in the same spot'; },
  lunch(b, id) { const slot = b.queue.indexOf(id) + 1; if (!slot) return null; b.queue.splice(slot - 1, 1); delete b.tied[id]; delete b.ret[id]; b.down[id] = { kind: 'lunch', at: Date.now(), slot }; return nm(id) + ' went to lunch from spot #' + slot; },
  upone(b, id) { const i = b.queue.indexOf(id); if (i < 1) return null; [b.queue[i - 1], b.queue[i]] = [b.queue[i], b.queue[i - 1]]; return nm(id) + ' moved up one spot (to #' + i + ')'; },
  downone(b, id) { const i = b.queue.indexOf(id); if (i < 0 || i >= b.queue.length - 1) return null; [b.queue[i + 1], b.queue[i]] = [b.queue[i], b.queue[i + 1]]; return nm(id) + ' moved down one spot (to #' + (i + 2) + ')'; },
  out(b, id, by, fx) {
    if (b.out[id]) return null; const dn = b.down[id]; if (dn && dn.kind === 'customer') fx.push([id, 'ups', 1], [id, 'custMin', minsSince(dn.at)]);
    const late = new Date().getHours() >= CFG.noCoverFromHour;
    b.queue = b.queue.filter(x => x !== id); delete b.down[id]; delete b.tied[id]; delete b.ret[id];
    const c = late ? '' : (avail(b).find(x => x !== id) || '');
    b.out[id] = { cover: c, noCover: late, why: 'Marked by ' + nm(by) + ', ' + hhmm(Date.now()) };
    return nm(id) + ' is out for the rest of today' + (late ? '; no cover needed (after 3 PM)' : c ? '; ' + nm(c) + ' covers for now' : '; no cover assigned yet');
  },
  ret(b, id) { const o = b.out[id]; if (!o) return null; delete b.out[id]; b.queue.push(id); return nm(id) + ' came in and joined the bottom of the line' + (o.cover ? '; ' + nm(o.cover) + ' no longer covers' : ''); },
  cover(b, id, by, fx, arg) { if (!b.out[id]) return null; b.out[id].cover = arg || ''; b.out[id].noCover = false; return nm(id) + ' is now covered by ' + (arg ? nm(arg) : 'nobody'); }
};
function act(a, id, arg) {
  if (!me || !MOVES[a]) return;
  let line = null, fx = [], before = null, after = null;
  store.tx(b => {
    fx = []; before = avail(b).slice(0, 2);
    line = MOVES[a](b, id, me.id, fx, arg);
    if (!line) return undefined;            // nothing to change (someone else already did it)
    after = avail(b).slice(0, 2); return b;
  }).then(() => {
    if (!line) return;
    store.log({ t: Date.now(), by: me.name, txt: line });
    fx.forEach(f => store.stat(f[0], f[1], f[2]));
    teams(before || [], after || []);
  });
}

/* ---------- Teams message to the phone (off until a workflow address is set) ---------- */
function sendTeams(email, title, text) {
  if (!CFG.teamsWebhook || !email) return Promise.resolve('off');
  const link = location.origin + location.pathname;
  const body = JSON.stringify({ email, title, text, html: '<b>' + title + '</b><br>' + text + '<br><a href="' + link + '">Open the Up Board</a>' });
  // First a normal JSON request (the reply can be read). If the browser blocks that, fall back to a
  // plain-text request whose reply cannot be read but which is still delivered.
  return fetch(CFG.teamsWebhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
    .then(r => 'sent as JSON, Teams workflow answered ' + r.status)
    .catch(() => fetch(CFG.teamsWebhook, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body })
      .then(() => 'sent as plain text (the browser blocked the JSON form; reply not readable)')
      .catch(e => 'could not be sent: ' + e.message));
}
function teams(before, after) {
  [['You are UP', 'Greet the next customer who walks in. No phone calls.'], ['You are ON DECK', 'Be ready. If the up person is tied up, the next customer is yours.']].forEach((m, i) => {
    const id = after[i]; if (!id || id === before[i] || !P[id]) return;
    sendTeams(P[id].email, m[0], m[1]);
  });
}

/* ---------- pop-ups on this computer ---------- */
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = .08; o.start(); o.stop(a.currentTime + .25); } catch (e) {} }
function popup(title, body) {
  beep();
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opt = { body, tag: 'upboard', renotify: true, requireInteraction: true, icon: 'icon-192.png' };
  if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification(title, opt)).catch(() => new Notification(title, opt));
  else try { new Notification(title, opt); } catch (e) {}
}
function myPos(b) {
  if (!me || me.floor === false) return { key: 'mgr', text: 'Manager view', light: '', sub: 'You can move anyone and set who covers' };
  const id = me.id;
  if (b.out[id]) return { key: 'out', text: 'Out today', light: '', sub: b.out[id].noCover ? 'No cover needed after 3 PM' : 'Covered by ' + (b.out[id].cover ? nm(b.out[id].cover) : 'nobody yet') };
  if (b.down[id]) return b.down[id].kind === 'lunch' ? { key: 'lunch', text: 'At lunch', light: '', sub: 'You return to spot #' + b.down[id].slot } : { key: 'cust', text: 'With a customer', light: '', sub: 'Tap Back up when you are free' };
  if (b.tied[id]) return { key: 'tied', text: 'Tied up (spot held)', light: '', sub: 'Tap Free again when done' };
  const i = avail(b).indexOf(id);
  if (i < 0) return { key: 'notin', text: 'Not tapped in', light: '', sub: "Tap I'm here when you arrive" };
  if (i === 0) return { key: 'up', text: "You're UP", light: 'red', sub: 'No phone calls. Walk-in customers only' };
  if (i === 1) return { key: 'deck', text: "You're ON DECK", light: 'yellow', sub: 'Customers first. Phones only if the floor is slow' };
  return { key: 'q' + (i + 1), text: '#' + (i + 1) + ' in line', light: 'green', sub: 'Answer the phones' };
}

/* ---------- drawing ---------- */
const btn = (a, id, label, cls) => `<button class="small ${cls || ''}" data-a="${a}" data-id="${id}">${label}</button>`;
function lightOf(b, id) { if (!b.queue.includes(id) || b.tied[id]) return ''; const i = avail(b).indexOf(id); return i === 0 ? 'red' : i === 1 ? 'yellow' : 'green'; }
const fm = m => m ? (m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min') : '-';
/* Customers in the store: every "took a customer" is one customer. Short = marked short, or back up in under quickMinutes. */
function dayTotals(s) {
  let took = 0, done = 0, short = 0, min = 0;
  Object.values(s || {}).forEach(x => { took += x.took || 0; done += (x.ups || 0) + (x.short || 0); short += (x.short || 0) + (x.brief || 0); min += (x.custMin || 0) + (x.shortMin || 0) + (x.longMin || 0); });
  const total = Math.max(took, done); return { total, short: Math.min(short, total), longer: total - Math.min(short, total), min };
}
function render() {
  if (!B || !me) return;
  const b = B, a = avail(b), up = a[0], deck = a[1], isMgr = !!me.mgr, mine = id => id === me.id ? 'me' : '';
  $('heroUp').textContent = up ? nm(up) : 'Nobody'; $('heroDeck').textContent = deck ? nm(deck) : 'Nobody';
  const held = up ? b.queue.slice(0, b.queue.indexOf(up)).filter(id => b.tied[id]) : b.queue.filter(id => b.tied[id]);
  $('heroUpSub').innerHTML = (up ? `<span class="acts">${btn('took', up, up === me.id ? 'I took a customer' : 'Mark as with a customer', 'go')}${btn('tied', up, 'Tied up')}</span>` : '') + (held.length ? `<div style="font-size:12.5px;margin-top:6px">${held.map(nm).join(', ')} tied up, keeps the spot ahead</div>` : '');
  $('heroDeckSub').innerHTML = deck ? '<span style="font-size:12.5px">Next in line</span>' : '';
  $('queue').innerHTML = b.queue.map((id, i) => {
    const pos = a.indexOf(id), t = b.tied[id] ? '<span class="tag">Tied up, keeps spot</span>' : pos === 0 ? '<span class="tag up">Up</span>' : pos === 1 ? '<span class="tag deck">On deck</span>' : '';
    return `<div class="row ${mine(id)}"><span class="pos">${i + 1}</span><i class="light ${lightOf(b, id)}"></i><span class="who">${nm(id)}${P[id] && P[id].mgr ? ' ★' : ''}</span>${t}<span class="acts">${b.tied[id] ? btn('free', id, 'Free again') : btn('took', id, 'Took a customer') + btn('tied', id, 'Tied up')}${btn('lunch', id, 'Lunch')}${btn('upone', id, '▲')}${btn('downone', id, '▼')}${btn('out', id, 'Gone for the day')}</span></div>`;
  }).join('') || '<div class="empty">Nobody is in the line.</div>';
  $('down').innerHTML = Object.keys(b.down).map(id => {
    const d = b.down[id], left = Math.ceil(CFG.quickMinutes - (Date.now() - d.at) / 60000);
    const tag = d.kind === 'lunch' ? 'Lunch since ' + hhmm(d.at) + ' · returns to #' + d.slot : 'With a customer since ' + hhmm(d.at);
    const q = d.kind === 'customer' && left > 0 ? btn('quick', id, 'Short one: back to #' + d.slot + ' (' + left + ' min left)') : '';
    return `<div class="row ${mine(id)}"><i class="light"></i><span class="who">${nm(id)}</span><span class="tag">${tag}</span><span class="acts">${q}${btn('back', id, d.kind === 'lunch' ? 'Back from lunch' : 'Back up (bottom)', 'primary')}</span></div>`;
  }).join('') || '<div class="empty">Nobody.</div>';
  const ni = notIn(b);
  $('notin').innerHTML = ni.map(id => `<div class="row ${mine(id)}"><i class="light"></i><span class="who">${nm(id)}</span><span class="tag">Shift ${P[id].shift}</span><span class="acts">${btn('tapin', id, id === me.id ? "I'm here" : 'Tap in', 'go')}${btn('out', id, 'Out today')}</span></div>`).join('') || '<div class="empty">Everyone has tapped in.</div>';
  $('out').innerHTML = Object.keys(b.out).map(id => {
    const o = b.out[id], pick = isMgr && !o.noCover ? `<select class="mini" data-cover="${id}" aria-label="Who covers ${nm(id)}"><option value="">Cover: nobody yet</option>${FLOOR.filter(p => p.id !== id && !b.out[p.id]).map(p => `<option value="${p.id}" ${o.cover === p.id ? 'selected' : ''}>Cover: ${p.name}</option>`).join('')}</select>` : `<span class="tag">${o.noCover ? 'No cover needed (left after 3 PM)' : 'Covered by ' + (o.cover ? nm(o.cover) : 'nobody yet')}</span>`;
    return `<div class="row ${mine(id)}"><i class="light"></i><span class="who">${nm(id)}</span>${pick}<span class="tag">${o.why || ''}</span><span class="acts">${btn('ret', id, id === me.id ? "I'm in today" : 'Came in', 'go')}</span></div>`;
  }).join('') || '<div class="empty">Nobody is out.</div>';

  // managers: who has not tapped in
  const now = new Date(), late = ni.filter(id => { const [h, m] = P[id].shift.split(':').map(Number); const s = new Date(); s.setHours(h, m + CFG.tapInGraceMinutes, 0, 0); return now > s && now.getHours() < 17; });
  $('alerts').innerHTML = (isMgr && late.length) ? `<div class="alert"><span><b>Managers only:</b> ${late.map(nm).join(', ')} ${late.length > 1 ? 'have' : 'has'} not tapped in, more than ${CFG.tapInGraceMinutes} minutes after shift start. Out sick, or just not tapped in?</span></div>` : '';
  if (isMgr && late.length) { const k = 'upb-late-' + today() + '-' + late.join(','); try { if (!localStorage.getItem(k)) { localStorage.setItem(k, 1); popup('Not tapped in', late.map(nm).join(', ')); } } catch (e) {} }

  // my status, strip, pop-up when I become up or on deck
  const p = myPos(b), strip = `<span class="big">${p.text}</span><span class="ph"><i class="light ${p.light}">${PHONE}</i><span>${p.sub}</span></span>`;
  $('strip').innerHTML = strip; if (pip) { try { pip.document.getElementById('s').innerHTML = strip; } catch (e) { pip = null; } }
  if (lastPos !== null && p.key !== lastPos) { if (p.key === 'up') popup("You're UP", 'Greet the next customer who walks in. No phone calls.'); if (p.key === 'deck') popup("You're ON DECK", 'Be ready. Customers first.'); }
  lastPos = p.key; document.title = (p.key === 'up' ? 'UP · ' : p.key === 'deck' ? 'On deck · ' : '') + 'JB Up Board';
  const id = me.id, A = [];
  if (me.floor !== false) {
    if (p.key === 'notin') A.push(btn('tapin', id, "I'm here", 'go'));
    if (p.key === 'out') A.push(btn('ret', id, "I'm in today", 'go'));
    if (b.queue.includes(id) && !b.tied[id]) A.push(btn('took', id, 'I took a customer', 'go'), btn('tied', id, 'Tied up'), btn('lunch', id, 'Lunch'));
    if (p.key === 'tied') A.push(btn('free', id, 'Free again', 'go'));
    if (b.down[id]) A.push(b.down[id].kind === 'customer' && Date.now() - b.down[id].at < CFG.quickMinutes * 60000 ? btn('quick', id, 'Short one: back to my spot') : '', btn('back', id, b.down[id].kind === 'lunch' ? 'Back from lunch' : 'Back up (bottom)', 'primary'));
  }
  $('myActs').innerHTML = A.join('');
  const np = ('Notification' in window) ? Notification.permission : 'unsupported';
  $('notifBtn').hidden = np === 'granted' || np === 'unsupported';
  $('tips').textContent = np === 'granted' ? 'Pop-ups are on for this computer. Keep this window open (it can be minimized).' : np === 'denied' ? 'Pop-ups are blocked for this site in the browser settings.' : 'Press "Turn on pop-ups" so this computer alerts you when you are On Deck or Up.';

  // numbers: managers see everyone, a salesperson sees their own row
  const rows = FLOOR.filter(pp => !b.out[pp.id] && (isMgr || pp.id === me.id));
  $('stats').innerHTML = rows.map(pp => { const x = STATS[pp.id] || {}, d = b.down[pp.id], nowTag = d ? ` <span class="tag">${d.kind === 'lunch' ? 'at lunch' : 'with one now'}</span>` : '';
    return `<tr><td>${pp.name}${nowTag}</td><td>${x.ups || 0}${x.longCount ? ' <span class="tag">' + x.longCount + ' long</span>' : ''}</td><td>${x.short || 0}</td><td>${fm((x.custMin || 0) + (x.shortMin || 0))}</td><td>${(x.ups || 0) - (x.longCount || 0) > 0 ? fm(Math.round((x.custMin || 0) / ((x.ups || 0) - (x.longCount || 0)))) : '-'}</td><td>${fm(x.lunchMin || 0)}</td><td>${fm(x.tiedMin || 0)}</td></tr>`; }).join('') || '<tr><td colspan="7">No numbers yet today.</td></tr>';
  $('trafficBox').hidden = !isMgr;
  if (isMgr) {
    const days = Object.assign({}, DAYS_ALL); days[today()] = STATS;
    const t = dayTotals(STATS), withNow = Object.values(b.down).filter(d => d.kind === 'customer').length;
    $('trafficToday').innerHTML = `<b>${t.total}</b> customer${t.total === 1 ? '' : 's'} so far today: <b>${t.short}</b> short, <b>${t.longer}</b> longer${withNow ? ' (' + withNow + ' being helped now)' : ''}`;
    $('traffic').innerHTML = Object.keys(days).sort().reverse().slice(0, 14).map(d => { const x = dayTotals(days[d]), wd = new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      return `<tr><td>${wd}${d === today() ? ' <span class="tag">today</span>' : ''}</td><td>${x.total}</td><td>${x.short}</td><td>${x.longer}</td><td>${fm(x.min)}</td></tr>`; }).join('');
  }
  $('logPanel').hidden = !isMgr;
  $('log').innerHTML = LOG.slice().sort((x, y) => y.t - x.t).map(l => `<div><time>${hhmm(l.t)}</time><span><b>${l.by}:</b> ${l.txt}</span></div>`).join('');
  document.querySelectorAll('.light').forEach(e => { if (!e.firstChild) e.innerHTML = PHONE; });
}

/* ---------- the small always-on-top strip ---------- */
async function popStrip() {
  if (!('documentPictureInPicture' in window)) { $('tips').textContent = 'This browser cannot float the strip. Use Microsoft Edge or Google Chrome on a computer.'; return; }
  try {
    const w = await documentPictureInPicture.requestWindow({ width: 340, height: 130 });
    const st = w.document.createElement('link'); st.rel = 'stylesheet'; st.href = new URL('app.css', location.href).href; w.document.head.appendChild(st);
    w.document.title = 'Up Board'; w.document.body.style.cssText = 'margin:0;overflow:hidden';
    w.document.body.innerHTML = '<div class="strip" id="s" style="margin:0;border:0;border-radius:0;min-height:100vh;box-sizing:border-box;align-content:center"></div>'; pip = w;
    w.addEventListener('pagehide', () => { pip = null; }); render();
  } catch (e) { $('tips').textContent = 'The strip could not open: ' + e.message; }
}

/* ---------- roster (managers) ---------- */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function rosterForm(sel) {
  const pick = $('rPick'); if (!pick) return;
  pick.innerHTML = '<option value="">New person...</option>' + PEOPLE.map(p => `<option value="${p.id}">${p.name}${p.floor === false ? ' (not on the floor)' : ''}</option>`).join('');
  pick.value = P[sel] ? sel : '';
  const p = P[pick.value] || { floor: true, shift: '8:30', off: [] };
  $('rName').value = p.name || ''; $('rEmail').value = p.email || ''; $('rShift').value = p.shift || '8:30';
  $('rOff').innerHTML = '<option value="">No regular day off</option>' + DAYS.map(d => `<option ${(p.off || [])[0] === d ? 'selected' : ''}>${d}</option>`).join('');
  $('rMgr').checked = !!p.mgr; $('rFloor').checked = p.floor !== false; $('rLeave').value = p.leaveUntil || '';
  $('rCover').innerHTML = '<option value="">Cover while on leave: decide daily</option>' + FLOOR.filter(x => x.id !== p.id).map(x => `<option value="${x.id}" ${p.cover === x.id ? 'selected' : ''}>Cover while on leave: ${x.name}</option>`).join('');
  $('rRemove').hidden = !p.id || p.id === me.id; $('rMsg').textContent = '';
}
function rosterSave() {
  const id0 = $('rPick').value, name = $('rName').value.trim(), email = $('rEmail').value.trim().toLowerCase();
  if (!name) { $('rMsg').textContent = 'Enter a name.'; return; }
  if (!email.endsWith('@' + CFG.emailDomain)) { $('rMsg').textContent = 'The email must be a @' + CFG.emailDomain + ' address.'; return; }
  if (PEOPLE.some(p => p.email === email && p.id !== id0)) { $('rMsg').textContent = 'That email is already on the roster.'; return; }
  let id = id0; if (!id) { const base = name.toLowerCase().replace(/[^a-z0-9]/g, '') || 'person'; id = base; let n = 2; while (P[id]) id = base + (n++); }
  const floor = $('rFloor').checked, rec = { id, name, email };
  if ($('rMgr').checked) rec.mgr = true;
  if (!floor) rec.floor = false; else { rec.shift = $('rShift').value; rec.off = $('rOff').value ? [$('rOff').value] : []; if ($('rLeave').value) { rec.leaveUntil = $('rLeave').value; if ($('rCover').value) rec.cover = $('rCover').value; } }
  if (id0 === me.id && !rec.mgr) { $('rMsg').textContent = 'You cannot remove your own manager rights.'; return; }
  const list = id0 ? PEOPLE.map(p => p.id === id0 ? rec : p) : PEOPLE.concat([rec]);
  firebase.database().ref('up/config/people').set(list).then(() => {
    store.log({ t: Date.now(), by: me.name, txt: 'Roster: ' + (id0 ? 'changed ' : 'added ') + name + (floor ? ' (shift ' + rec.shift + (rec.off.length ? ', off ' + rec.off[0] : '') + (rec.leaveUntil ? ', on leave until ' + rec.leaveUntil : '') + ')' : ' (not on the floor)') + (rec.mgr ? ', manager' : '') });
    $('rMsg').textContent = 'Saved ' + name + '.'; setTimeout(() => rosterForm(id), 300);
  }).catch(e => { $('rMsg').textContent = 'Could not save (' + e.code + ').'; });
}
function rosterRemove() {
  const id = $('rPick').value, p = P[id]; if (!p || id === me.id) return;
  if ($('rRemove').dataset.sure !== id) { $('rRemove').dataset.sure = id; $('rRemove').textContent = 'Press again to remove ' + p.name; return; }
  $('rRemove').dataset.sure = ''; $('rRemove').textContent = 'Remove from roster';
  store.tx(b => { b.queue = b.queue.filter(x => x !== id); delete b.tied[id]; delete b.down[id]; delete b.out[id]; delete b.ret[id]; Object.values(b.out).forEach(o => { if (o.cover === id) o.cover = ''; }); return b; }).then(() =>
    firebase.database().ref('up/config/people').set(PEOPLE.filter(x => x.id !== id))).then(() => {
      store.log({ t: Date.now(), by: me.name, txt: 'Roster: removed ' + p.name }); $('rMsg').textContent = 'Removed ' + p.name + '.';
    }).catch(e => { $('rMsg').textContent = 'Could not remove (' + e.code + ').'; });
}

/* ---------- start ---------- */
function start(person) {
  me = person; $('signin').hidden = true; $('app').hidden = false;
  $('who').textContent = me.name + (me.mgr ? ' ★ manager' : '');
  store.onBoard(b => { B = b; render(); });
  store.onStats(s => { STATS = s; render(); });
  store.onLog(l => { LOG = l; render(); });
  store.onDays(d => { DAYS_ALL = d; render(); });
  if (LIVE) {
    firebase.database().ref('up/config/teamsWebhook').on('value', v => { CFG.teamsWebhook = v.val() || ''; $('twState').textContent = CFG.teamsWebhook ? 'Teams messages are ON.' : 'Teams messages are off (no address saved).'; });
    $('mgrBox').hidden = !me.mgr;
    firebase.database().ref('up/config/people').on('value', v => {
      const x = v.val(), list = Array.isArray(x) ? x.filter(Boolean) : Object.values(x || {});
      if (!list.length) return;
      setPeople(list); const m = PEOPLE.find(p => p.email === me.email); if (m) { me = m; $('who').textContent = me.name + (me.mgr ? ' ★ manager' : ''); }
      $('mgrBox').hidden = !me.mgr; rosterForm($('rPick').value); render();
    });
    $('rPick').onchange = () => rosterForm($('rPick').value);
    $('rSave').onclick = rosterSave; $('rRemove').onclick = rosterRemove;
    $('twSave').onclick = () => { const u = $('twUrl').value.trim(); if (u && !/^https:\/\//.test(u)) { $('twState').textContent = 'That does not look like a web address.'; return; } firebase.database().ref('up/config/teamsWebhook').set(u || null).then(() => { $('twUrl').value = ''; }); };
    $('twTest').onclick = () => sendTeams(me.email, 'Test from the Up Board', 'If you can read this in Teams, phone messages work.').then(r => { $('twState').textContent = r === 'off' ? 'No address is saved yet: paste it above and press Save first.' : 'Test ' + r + '. Check Teams.'; });
  }
  setInterval(render, 30000);
}
document.addEventListener('click', e => { const b = e.target.closest('button[data-a]'); if (b) act(b.dataset.a, b.dataset.id); });
document.addEventListener('change', e => { const s = e.target.closest('select[data-cover]'); if (s) act('cover', s.dataset.cover, s.value); });
$('stripBtn').addEventListener('click', popStrip);
$('notifBtn').addEventListener('click', () => Notification.requestPermission().then(() => { render(); popup('Pop-ups are on', 'This is what you will see when you are On Deck or Up.'); }));
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

if (!LIVE) {
  store = localStore();
  $('sub').textContent = 'Demo mode: this board is kept in this browser only. It becomes the shared live board once the database is connected.';
  $('demoPick').hidden = false;
  const sel = $('viewer'); sel.innerHTML = PEOPLE.map(p => `<option value="${p.id}">${p.name}${p.mgr ? ' ★ manager' : ''}</option>`).join('');
  let saved = 'dave'; try { saved = localStorage.getItem('upb-me') || 'dave'; } catch (e) {} sel.value = saved;
  sel.addEventListener('change', () => { try { localStorage.setItem('upb-me', sel.value); } catch (e) {} me = P[sel.value]; lastPos = null; $('who').textContent = me.name + (me.mgr ? ' ★ manager' : ''); render(); });
  start(P[sel.value]);
} else {
  store = fbStore();
  const auth = firebase.auth();
  $('sub').textContent = 'Live board. Every move is logged with who made it.';
  auth.onAuthStateChanged(u => {
    if (!u) { $('app').hidden = true; $('signin').hidden = false; return; }
    const em = (u.email || '').toLowerCase();
    if (!em.endsWith('@' + CFG.emailDomain)) { auth.signOut(); $('signin').hidden = false; $('signinMsg').textContent = 'That account (' + (em || 'no email') + ') is not a @' + CFG.emailDomain + ' address. Sign in with your Johnson Brothers work account.'; return; }
    $('signout').hidden = false;
    firebase.database().ref('up/config/people').once('value').then(s => {
      const v = s.val(); setPeople(Array.isArray(v) ? v.filter(Boolean) : Object.values(v || {}));
      if (!PEOPLE.length) {
        $('signin').hidden = false; $('email').hidden = true; $('sendLink').hidden = true; $('rosterBox').hidden = false;
        $('signinMsg').textContent = 'Signed in as ' + em + '. One-time setup: paste the roster file contents below and press Load roster.';
        $('loadRoster').onclick = () => { try { const j = JSON.parse($('rosterText').value); const list = Array.isArray(j) ? j : j.people; if (!Array.isArray(list) || !list.length || !list[0].id) throw new Error('no people found');
          firebase.database().ref('up/config/people').set(list).then(() => location.reload()).catch(e => { $('signinMsg').textContent = 'Could not save the roster (' + e.code + ').'; }); } catch (e) { $('signinMsg').textContent = 'That did not read as the roster file: ' + e.message; } };
        return;
      }
      start(PEOPLE.find(p => p.email === em) || { id: em.replace(/[.#$\[\]@]/g, '_'), name: em.split('@')[0], floor: false });
    }).catch(err => { $('signin').hidden = false; $('signinMsg').textContent = 'Signed in, but this account cannot read the board (' + err.code + ').'; });
  });
  $('sendLink').addEventListener('click', () => {
    const prov = new firebase.auth.OAuthProvider('microsoft.com');
    prov.setCustomParameters({ tenant: CFG.msTenant || CFG.emailDomain, prompt: 'select_account' });
    $('signinMsg').textContent = 'A Microsoft sign-in window is opening...';
    auth.signInWithPopup(prov).catch(err => {
      if (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment') return auth.signInWithRedirect(prov);
      $('signinMsg').textContent = 'Sign-in did not finish (' + err.code + '). Try again.';
    });
  });
  $('signout').addEventListener('click', () => auth.signOut());
}
