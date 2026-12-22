// Sign-in for the desk app: a code by email (Brevo), then a signed cookie for 60 days.
// Who gets in is decided on every request from OWNERS and HELPERS, so taking an address off the list works at once.
const DAYS = 60, COOKIE = '__Host-desk', ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 characters, none that look alike
const enc = new TextEncoder();
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const list = s => String(s || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
export const roleOf = (email, env) => list(env.OWNERS).includes(email) ? 'owner' : list(env.HELPERS).includes(email) ? 'helper' : null;

// The signing key is made on first use and kept in the private storage. Deleting "secret" there signs everyone out.
async function key(env) {
  let s = await env.DESK.get('secret');
  if (!s) { s = b64(crypto.getRandomValues(new Uint8Array(32))); await env.DESK.put('secret', s); }
  return crypto.subtle.importKey('raw', un64(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
const sign = async (env, text) => b64(await crypto.subtle.sign('HMAC', await key(env), enc.encode(text)));
const check = async (env, text, sig) => { try { return await crypto.subtle.verify('HMAC', await key(env), un64(sig), enc.encode(text)); } catch { return false; } };

export async function cookieFor(env, email) {
  const now = Math.floor(Date.now() / 1000), body = b64(enc.encode(JSON.stringify({ email, iat: now, exp: now + DAYS * 86400 })));
  return `${COOKIE}=${body}.${await sign(env, 'session:' + body)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Lax`;
}
export const noCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export async function whoIs(request, env) {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-desk=([\w-]+)\.([\w-]+)/);
  if (!env.DESK || !m || !await check(env, 'session:' + m[1], m[2])) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(un64(m[1]))), now = Date.now() / 1000, role = roleOf(s.email, env);
    return s.exp > now && role ? { email: s.email, role, renew: now - s.iat > 7 * 86400 } : null;
  } catch { return null; }
}

// Always gives the same answer, so nobody can find out which addresses are on the list.
export async function sendCode(env, email) {
  if (!roleOf(email, env)) return;
  const old = await env.DESK.get('code:' + email, 'json'), day = 'codes:' + new Date().toISOString().slice(0, 10) + ':' + email;
  if (old && Date.now() - old.at < 60e3) return;
  const n = Number(await env.DESK.get(day) || 0);
  if (n >= 20) return;
  // 32^8 possible codes, valid for 10 minutes: guessing is hopeless even with very many tries.
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map(x => ABC[x % 32]).join('');
  await env.DESK.put('code:' + email, JSON.stringify({ at: Date.now(), sig: await sign(env, 'code:' + email + ':' + code) }), { expirationTtl: 600 });
  await env.DESK.put(day, String(n + 1), { expirationTtl: 90000 });
  const shown = code.slice(0, 4) + '-' + code.slice(4);
  const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({
    sender: { name: 'Boshuisjes desk', email: 'info@boshuisjes.com' }, to: [{ email }], subject: `${shown} is your sign-in code`,
    textContent: `Your code for Boshuisjes desk is ${shown}\n\nIt works for 10 minutes. If you did not ask for it, you can ignore this email.` }) });
  if (!r.ok) console.log('brevo ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

export async function useCode(env, email, code) {
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (c.length !== 8 || !roleOf(email, env)) return false;
  const old = await env.DESK.get('code:' + email, 'json');
  if (!old || Date.now() - old.at > 600e3 || !await check(env, 'code:' + email + ':' + c, old.sig)) return false;
  await env.DESK.delete('code:' + email);
  return true;
}
