import { json, beds24, clean, keepUntil } from './_lib/desk.js';

// The pre-arrival form sends a copy here, so the answers show in the desk app at once.
// It is accepted only if the booking number, cottage and arrival date belong to one real, coming booking.
export async function onRequestPost({ request, env }) {
  if (!env.DESK || !env.BEDS24_TOKEN) return json({ ok: false }, 503);
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ ok: false }, 403);
  const raw = await request.text();
  if (raw.length > 8000) return json({ ok: false }, 413);
  let f;
  try { f = JSON.parse(raw); } catch { return json({ ok: false }, 400); }
  if (!/^\d{6,12}$/.test(f?.booking_ref || '')) return json({ ok: false }, 400);
  let b;
  try { b = (await beds24(env)).bookings.find(x => x.id === f.booking_ref); } catch { return json({ ok: false }, 502); }
  if (!b || b.x || b.in !== f.arrival || !clean(f.cottage).startsWith(b.cot)) return json({ ok: false }, 404);
  await env.DESK.put('form:' + b.id, JSON.stringify({ at: Date.now(), nocar: f.by_car === 'no', plate: clean(f.plate, 20).toUpperCase(), country: clean(f.country, 60), beds: clean(f.bed_setup, 120),
    pets: clean(f.pets, 2), arr: clean(f.arrival_time, 40), phone: clean(f.phone, 30), note: clean(f.notes, 1000), crib: f.travel_cot === 'yes' ? 'Yes' : 'No' }), { expiration: keepUntil(b.out) });
  return json({ ok: true });
}
