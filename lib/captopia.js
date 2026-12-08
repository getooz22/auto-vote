// Solver hCaptcha lewat API Captopia (https://captopia.xyz/docs)
// Alur resmi: POST /api/solve untuk membuat job, lalu polling
// GET /api/result/{job_id} sampai status success. Autentikasi memakai
// header X-API-Key. Harga saat dibuat: Rp20 per solve hCaptcha,
// solve yang gagal tidak memotong saldo.

const BASE_URL = 'https://captopia.xyz';

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function captopiaFetch(path, { apiKey, method = 'GET', body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Captopia: jawaban bukan JSON (${res.status}): ${text.slice(0, 200)}`);
  }
  return { status: res.status, data };
}

// Ambil token dari bentuk result yang dikembalikan Captopia.
// Dokumen menyebut hasil hCaptcha berisi hcaptcha_token, tapi fungsi ini
// juga menerima bentuk string langsung / field token lain untuk berjaga-jaga.
function extractToken(result) {
  if (!result) return null;
  if (typeof result === 'string') return result;
  return (
    result.hcaptcha_token ||
    result.h_captcha_token ||
    result.token ||
    result.response ||
    result['h-captcha-response'] ||
    result.gRecaptchaResponse ||
    null
  );
}

async function solveHCaptchaWithCaptopia({ apiKey, url, sitekey, proxy, timeoutSeconds = 180 }) {
  if (!apiKey) throw new Error('API key Captopia kosong, isi CAPTOPIA_API_KEY di .env');
  if (!sitekey) throw new Error('Sitekey hCaptcha tidak ditemukan di halaman vote');
  if (!url) throw new Error('URL halaman vote kosong untuk solver Captopia');

  const body = { task: 'hcaptcha', url, sitekey, timeout: timeoutSeconds };
  if (proxy) body.proxy = proxy;

  const created = await captopiaFetch('/api/solve', { apiKey, method: 'POST', body });
  const jobId = created.data.job_id || created.data.jobId || created.data.id;
  if (!created.data.success || !jobId) {
    const code = created.data.error || created.data.message || JSON.stringify(created.data);
    throw new Error(`Captopia create job gagal (${created.status}): ${code}`);
  }
  console.log(`[captopia] Job dibuat: ${jobId}, menunggu hasil...`);

  const deadline = Date.now() + (timeoutSeconds + 30) * 1000;
  while (Date.now() < deadline) {
    await sleep(4000); // polling 3-5 detik sesuai saran dokumen Captopia
    const { data } = await captopiaFetch(`/api/result/${jobId}`, { apiKey });
    const status = String(data.status || '').toLowerCase();
    if (status === 'success') {
      const token = extractToken(data.result);
      if (!token) {
        throw new Error(`Captopia success tapi token tidak ditemukan di result: ${JSON.stringify(data.result).slice(0, 200)}`);
      }
      console.log('[captopia] Token hCaptcha didapat');
      return token;
    }
    if (status === 'failed' || status === 'error') {
      throw new Error(`Captopia solve gagal: ${data.error || 'tanpa keterangan'}`);
    }
    // status pending / processing: lanjut polling
  }
  throw new Error('Captopia timeout, hasil solve tidak keluar dalam batas waktu');
}

async function solveImageToTextWithCaptopia({ apiKey, imageBase64 }) {
  if (!apiKey) throw new Error('API key Captopia kosong, isi CAPTOPIA_API_KEY di .env');
  const created = await captopiaFetch('/api/solve', {
    apiKey,
    method: 'POST',
    body: { task: 'imagetotext', image: imageBase64 },
  });
  const jobId = created.data.job_id || created.data.jobId || created.data.id;
  if (!created.data.success || !jobId) {
    const code = created.data.error || created.data.message || JSON.stringify(created.data);
    throw new Error(`Captopia create job gagal (${created.status}): ${code}`);
  }
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await sleep(4000);
    const { data } = await captopiaFetch(`/api/result/${jobId}`, { apiKey });
    const status = String(data.status || '').toLowerCase();
    if (status === 'success') return data.result;
    if (status === 'failed' || status === 'error') {
      throw new Error(`Captopia solve gagal: ${data.error || 'tanpa keterangan'}`);
    }
  }
  throw new Error('Captopia timeout untuk imagetotext');
}

module.exports = { solveHCaptchaWithCaptopia, solveImageToTextWithCaptopia, extractToken };
