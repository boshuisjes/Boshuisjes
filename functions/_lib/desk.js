// Shared code for the Boshuisjes desk app. No secrets here: this repository is public.
// Settings live in Cloudflare Pages: BEDS24_TOKEN (secret, read-only long life token), TEAM_DOMAIN, ACCESS_AUD,
// OWNERS and HELPERS (comma-separated emails), and the KV binding DESK.
const BEDS = 'https://api.beds24.com/v2';
export const ROOMS = { 732286: 'A06', 732296: 'A04' };
const DAY = 864e5;

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
  'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff' } });

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

// ---- who is asking: checks the signed token that Cloudflare Access adds
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const part = s => JSON.parse(new TextDecoder().decode(bytes(s)));
const list = s => String(s || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);

export async function whoIs(request, env) {
  if (!env.TEAM_DOMAIN || !env.ACCESS_AUD) return null; // not set up: nobody gets in
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return null;
  try {
    const [h, p, s] = token.split('.'), head = part(h), body = part(p), team = env.TEAM_DOMAIN.replace(/\/$/, ''), now = Date.now() / 1000;
    if (head.alg !== 'RS256' || body.iss !== team || ![].concat(body.aud).includes(env.ACCESS_AUD) || !(body.exp > now) || body.nbf > now + 60) return null;
    const { keys } = await (await fetch(team + '/cdn-cgi/access/certs', { cf: { cacheTtl: 3600 } })).json();
    const jwk = keys.find(k => k.kid === head.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(h + '.' + p))) return null;
    const email = String(body.email || '').toLowerCase();
    const role = list(env.OWNERS).includes(email) ? 'owner' : list(env.HELPERS).includes(email) ? 'helper' : null;
    return email && role ? { email, role } : null;
  } catch { return null; }
}

// ---- Beds24, read only
async function beds(env, path, params) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const q = new URLSearchParams(params);
    q.set('page', page);
    const r = await fetch(`${BEDS}${path}?${q}`, { headers: { token: env.BEDS24_TOKEN, accept: 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.success === false) throw new Error('beds24 ' + r.status);
    out.push(...(j.data || []));
    if (!j.pages?.nextPageExists) break;
  }
  return out;
}

const CHANNEL = { booking: 'Booking.com', airbnb: 'Airbnb', vrbo: 'VRBO', vrboical: 'VRBO', direct: 'Direct', bookingpage: 'Direct' };
function booking(b) {
  const cot = ROOMS[b.roomId];
  if (!cot || !b.arrival || !b.departure) return null;
  const text = [b.comments, b.notes, b.message, b.groupNote].filter(Boolean).join('\n').slice(0, 4000);
  const black = b.status === 'black';
  return { id: String(b.id), cot, x: b.status === 'cancelled', in: b.arrival, out: b.departure,
    name: [b.firstName, b.lastName].filter(Boolean).join(' ').trim() || b.title || (black ? 'Blocked' : 'Guest'),
    n: (b.numAdult || 0) + (b.numChild || 0) || null, kids: b.numChild || 0,
    channel: black ? 'Blocked' : CHANNEL[b.channel] || b.apiSource || 'Direct', chref: b.apiReference || '',
    total: b.price || null, commission: b.commission || null, lang: (b.lang || '').toUpperCase(),
    phone: b.mobile || b.phone || '', email: /^\S+@\S+$/.test(b.email || '') ? b.email : '', city: b.city || '', country2: b.country2 || '',
    arr: b.arrivalTime || '', text };
}

async function fresh(env) {
  const from = today(), rooms = Object.keys(ROOMS);
  const q = new URLSearchParams({ departureFrom: addDays(from, -90), arrivalFrom: addDays(from, -150), arrivalTo: addDays(from, 540) });
  for (const s of ['confirmed', 'request', 'new', 'black', 'cancelled']) q.append('status', s);
  const c = new URLSearchParams({ startDate: from, endDate: addDays(from, 364), includePrices: 'true', includeLinkedPrices: 'true', includeOverride: 'true' });
  for (const r of rooms) { q.append('roomId', r); c.append('roomId', r); }
  const [bs, cs] = await Promise.all([beds(env, '/bookings', q), beds(env, '/inventory/rooms/calendar', c)]);
  const days = { A06: [], A04: [] };
  for (const r of cs) if (ROOMS[r.roomId]) for (const e of r.calendar || []) {
    const p = Number(e.price1 ?? e.linkedPrice1);
    days[ROOMS[r.roomId]].push({ from: e.from, to: e.to, p: p > 0 ? p : null, o: e.override && e.override !== 'none' ? e.override : '' });
  }
  return { at: Date.now(), bookings: bs.map(booking).filter(Boolean), days };
}

// At most one read a minute. If Beds24 does not answer, the last copy (24 h at most) is shown and marked as old.
export async function beds24(env) {
  const old = await env.DESK.get('beds24', 'json');
  if (old && Date.now() - old.at < 60e3) return old;
  try {
    const now = await fresh(env);
    await env.DESK.put('beds24', JSON.stringify(now), { expirationTtl: 86400 });
    return now;
  } catch (e) {
    console.log(String(e?.message || e));
    if (old) return { ...old, stale: true };
    throw e;
  }
}

// ---- what people add themselves. Kept until 7 days after departure, like the plate form promises.
export const keepUntil = out => Math.max(Math.floor(Date.now() / 1000) + 3600, Math.floor(Date.parse(out + 'T00:00:00Z') / 1000) + 7 * 86400);
export async function readAll(env, prefix, ids) {
  const out = {};
  await Promise.all(ids.map(async id => { const v = await env.DESK.get(prefix + id, 'json'); if (v) out[id] = v; }));
  return out;
}
export const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, max);
