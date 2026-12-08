// Pengolahan cookie top.gg mengikuti cara repo publik
// lrmn7/topgg-auto-vote: akun bisa berupa export cookie JSON penuh dari
// browser, bukan hanya satu session token.

const SESSION_COOKIE_NAMES = [
  '__Secure-authjs.session-token',
  '__Host-authjs.session-token',
  'authjs.session-token',
  '__Secure-next-auth.session-token',
  '__Host-next-auth.session-token',
  'next-auth.session-token',
];

function normalizeCookies(raw) {
  const list = Array.isArray(raw) ? raw : raw && raw.cookies;
  if (!Array.isArray(list)) {
    throw new Error('Format cookie JSON tidak dikenal, harus array hasil export browser');
  }
  return list
    .filter((c) => c && c.name && typeof c.value === 'string')
    .map((c) => {
      const cookie = {
        name: c.name,
        value: c.value,
        domain: c.domain || '.top.gg',
        path: c.path || '/',
        secure: c.secure !== false,
        httpOnly: Boolean(c.httpOnly),
      };
      const exp = c.expires || c.expirationDate;
      if (exp && exp > 0) cookie.expires = Math.floor(exp);
      if (c.sameSite && ['Strict', 'Lax', 'None'].includes(c.sameSite)) cookie.sameSite = c.sameSite;
      return cookie;
    });
}

function findSessionToken(cookies) {
  const found = cookies.find((c) => SESSION_COOKIE_NAMES.includes(c.name));
  return found ? found.value : null;
}

// Ambil nama + ID Discord dari payload JWT session top.gg, hanya untuk
// label tampilan. Bukan verifikasi, jadi tidak dipakai untuk keamanan.
function decodeProfile(sessionToken) {
  try {
    const parts = String(sessionToken || '').split('.');
    // Session Auth.js bisa berupa JWE (5 bagian, terenkripsi), payload
    // tidak bisa dibaca. Dalam kasus itu profil memang tidak tersedia.
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const user = payload.user || payload;
    if (!user || (!user.name && !user.id && !user.sub)) return null;
    return { name: user.name || user.username || null, id: user.id || user.sub || null };
  } catch {
    return null;
  }
}

function parseCookieJson(text) {
  const raw = JSON.parse(text);
  const cookies = normalizeCookies(raw);
  if (cookies.length === 0) throw new Error('Tidak ada cookie yang bisa dibaca dari JSON itu');
  const sessionToken = findSessionToken(cookies);
  if (!sessionToken) throw new Error('Cookie session top.gg tidak ditemukan di JSON itu');
  return { cookies, sessionToken, profile: decodeProfile(sessionToken) };
}

module.exports = { normalizeCookies, findSessionToken, decodeProfile, parseCookieJson, SESSION_COOKIE_NAMES };
