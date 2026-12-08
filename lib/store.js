const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = path.join(__dirname, '..', 'data', 'users.json');
const COOLDOWN_MS = 12 * 60 * 60 * 1000 + 5 * 60 * 1000; // 12 jam 5 menit, jeda vote top.gg

// Session token top.gg adalah kunci login akun. Kalau STORE_SECRET diisi
// di .env, token disimpan terenkripsi AES-256-GCM di file data.
// Kalau tidak diisi, token disimpan apa adanya, jadi jaga file data/
// seperti menjaga password.
function getKey() {
  const secret = process.env.STORE_SECRET || '';
  if (!secret) return null;
  return crypto.createHash('sha256').update(secret).digest();
}

function encrypt(text) {
  const key = getKey();
  if (!key) return text;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
}

function decrypt(value) {
  if (!value || !String(value).startsWith('enc:')) return value;
  const key = getKey();
  if (!key) throw new Error('Token tersimpan terenkripsi, tapi STORE_SECRET kosong / berubah di .env');
  const [, ivB64, tagB64, dataB64] = String(value).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

function loadDb() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    return { users: {} };
  }
}

function saveDb(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function getUser(db, discordId) {
  return db.users[discordId] || null;
}

function setUser(db, discordId, data) {
  db.users[discordId] = { ...(db.users[discordId] || {}), ...data, updatedAt: Date.now() };
  saveDb(db);
  return db.users[discordId];
}

function deleteUser(db, discordId) {
  delete db.users[discordId];
  saveDb(db);
}

function targetsOf(user) {
  const targets = [];
  for (const id of user.botIds || []) {
    targets.push({ id, type: 'bot', label: `Bot ${id}`, url: `https://top.gg/bot/${id}/vote` });
  }
  for (const id of user.serverIds || []) {
    targets.push({ id, type: 'server', label: `Server ${id}`, url: `https://top.gg/discord/servers/${id}/vote` });
  }
  return targets;
}

function isDue(user, targetUrl, now = Date.now()) {
  const last = user.votes && user.votes[targetUrl];
  if (!last || !last.successAt) return true;
  return now - last.successAt >= COOLDOWN_MS;
}

function nextDueIn(user, targetUrl, now = Date.now()) {
  const last = user.votes && user.votes[targetUrl];
  if (!last || !last.successAt) return 0;
  return Math.max(0, last.successAt + COOLDOWN_MS - now);
}

function recordVote(db, discordId, targetUrl, result) {
  const user = db.users[discordId];
  if (!user) return;
  user.votes = user.votes || {};
  user.votes[targetUrl] = { ...(user.votes[targetUrl] || {}), ...result, updatedAt: Date.now() };
  if (result.ok) user.votes[targetUrl].successAt = Date.now();
  saveDb(db);
}

module.exports = {
  loadDb,
  saveDb,
  getUser,
  setUser,
  deleteUser,
  targetsOf,
  isDue,
  nextDueIn,
  recordVote,
  encrypt,
  decrypt,
  COOLDOWN_MS,
};
