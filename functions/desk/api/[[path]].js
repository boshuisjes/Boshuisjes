import { json, whoIs, beds24, readAll, clean, keepUntil, today, addDays } from '../../_lib/desk.js';

const TEXT = ['plate', 'country', 'beds', 'pets', 'crib', 'arr', 'dep', 'phone', 'note'], CHECKS = ['c_park', 'c_beds', 'c_clean', 'petpaid'], HELPER = ['c_beds', 'c_clean'];
const RULES = ['n2', 'n3', 'n7', 'nr', 'airbnb', 'booking', 'clean', 'extra', 'pet', 'petcap'];

export async function onRequest({ request, env, params }) {
  const path = [].concat(params.path || []).join('/'), me = await whoIs(request, env);
  if (!me) return json({ error: 'signin' }, 401);
  if (path === 'login') return new Response(null, { status: 302, headers: { location: '/desk/', 'cache-control': 'no-store' } });
  if (!env.DESK || !env.BEDS24_TOKEN) return json({ error: 'setup' }, 503);

  if (path === 'data' && request.method === 'GET') {
    let d;
    try { d = await beds24(env); } catch { return json({ error: 'beds24' }, 502); }
    const from = addDays(today(), -8), ids = d.bookings.filter(b => b.out >= from).map(b => b.id);
    const [forms, saved, rules] = await Promise.all([readAll(env, 'form:', ids), readAll(env, 'save:', ids), env.DESK.get('rules', 'json')]);
    let bookings = d.bookings.map(b => ({ ...b, form: forms[b.id], saved: saved[b.id] }));
    if (me.role === 'owner') return json({ role: 'owner', at: d.at, stale: !!d.stale, bookings, days: d.days, rules });
    // Helpers get what they need to prepare a cottage: no prices, contact details, plates or guest messages.
    const pick = (o, keys) => o && Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
    bookings = bookings.filter(b => !b.x && b.out >= addDays(today(), -1) && b.in <= addDays(today(), 60)).map(b => ({ ...pick(b, ['id', 'cot', 'x', 'in', 'out', 'name', 'n', 'kids', 'arr']), channel: b.channel === 'Blocked' ? 'Blocked' : '',
      form: pick(b.form, ['beds', 'pets', 'arr', 'crib']), saved: pick(b.saved, ['beds', 'pets', 'crib', 'arr', 'dep', ...HELPER]) }));
    return json({ role: 'helper', at: d.at, stale: !!d.stale, bookings });
  }

  if (request.method === 'POST') {
    if (request.headers.get('origin') !== new URL(request.url).origin || !/^application\/json/.test(request.headers.get('content-type') || '')) return json({ error: 'origin' }, 403);
    const raw = await request.text();
    if (raw.length > 8000) return json({ error: 'size' }, 413);
    let body;
    try { body = JSON.parse(raw); } catch { return json({ error: 'json' }, 400); }
    if (path === 'save') {
      const b = (await beds24(env)).bookings.find(x => x.id === String(body?.id));
      if (!b) return json({ error: 'unknown' }, 404);
      const old = await env.DESK.get('save:' + b.id, 'json') || {}, next = { ...old }, p = body.patch || {}, owner = me.role === 'owner';
      for (const k of owner ? TEXT : []) if (k in p) next[k] = clean(p[k], k === 'note' ? 1000 : 120);
      for (const k of owner ? CHECKS : HELPER) if (k in p) next[k] = p[k] === true;
      await env.DESK.put('save:' + b.id, JSON.stringify(next), { expiration: keepUntil(b.out) });
      return json({ saved: owner ? next : Object.fromEntries(HELPER.map(k => [k, !!next[k]])) });
    }
    if (path === 'rules' && me.role === 'owner') {
      const r = {};
      for (const k of RULES) { const v = Number(body?.[k]); if (!Number.isFinite(v) || v < 0 || v > 10000) return json({ error: 'value' }, 400); r[k] = v; }
      await env.DESK.put('rules', JSON.stringify(r));
      return json({ rules: r });
    }
  }
  return json({ error: 'notfound' }, 404);
}
