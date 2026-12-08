const path = require('path');
const fs = require('fs');
const { solveHCaptchaWithCaptopia } = require('./captopia');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pageText(page) {
  try {
    return (await page.evaluate(() => document.body.innerText || '')).replace(/\s+/g, ' ');
  } catch {
    return '';
  }
}

function looksAlreadyVoted(text) {
  return /already voted|vote again in|come back in|can vote again|cooldown|once every 12 hours|every 12 hours/i.test(text);
}

// Halaman top.gg menampilkan dialog privasi/cookie yang menutupi tombol
// Vote, klik tombol persetujuannya dulu (pola dari repo publik
// lrmn7/topgg-auto-vote: dismissPrivacyOverlay).
async function dismissPrivacyOverlay(page) {
  await page
    .evaluate(() => {
      const candidates = [...document.querySelectorAll('button, a[role="button"]')];
      const btn = candidates.find((el) => {
        const text = (el.innerText || '').trim().toLowerCase();
        return ['agree', 'i agree', 'accept', 'accept all', 'allow all', 'got it'].includes(text);
      });
      if (btn) btn.click();
    })
    .catch(() => {});
}

function looksSuccess(text) {
  return /successfully voted|vote successful|thank you for voting|thanks for voting|you have voted|already voted/i.test(
    text
  );
}

// Kenali captcha hCaptcha di halaman vote: keberadaan widget/iframe-nya,
// sitekey-nya, dan apakah tokennya sudah terisi.
async function detectCaptcha(page) {
  return page
    .evaluate(() => {
      const hEl = document.querySelector('.h-captcha[data-sitekey], [data-hcaptcha-sitekey]');
      const hFrame = document.querySelector('iframe[src*="hcaptcha.com"]');
      let sitekey = hEl ? hEl.getAttribute('data-sitekey') : null;
      if (!sitekey && hFrame && hFrame.src) {
        const m = hFrame.src.match(/[?&]sitekey=([^&]+)/);
        if (m) sitekey = m[1];
      }
      const hField = document.querySelector(
        'textarea[name="h-captcha-response"], textarea[name="g-recaptcha-response"]'
      );
      const turnstileField = document.querySelector(
        'textarea[name="cf-turnstile-response"], input[name="cf-turnstile-response"]'
      );
      const turnstileFrame = document.querySelector('iframe[src*="challenges.cloudflare.com"]');
      return {
        present: Boolean(hEl || hFrame || hField),
        sitekey,
        solved: Boolean(hField && hField.value.length > 20),
        turnstilePresent: Boolean(turnstileFrame || turnstileField),
      };
    })
    .catch(() => ({ present: false, sitekey: null, solved: false, turnstilePresent: false }));
}

async function injectHCaptchaToken(page, token) {
  await page.evaluate((value) => {
    for (const name of ['h-captcha-response', 'g-recaptcha-response']) {
      let field = document.querySelector(`textarea[name="${name}"]`);
      if (!field) {
        field = document.createElement('textarea');
        field.name = name;
        field.style.display = 'none';
        document.body.appendChild(field);
      }
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, token);
}

// Solver captcha di project ini hanya satu: API Captopia.
// Alurnya: tunggu sebentar siapa tahu halaman tidak meminta captcha /
// captcha lolos sendiri, kalau tidak, minta token hCaptcha ke Captopia
// lalu isi tokennya ke halaman.
async function waitCaptcha(page, target, config) {
  const deadline = Date.now() + config.captchaWaitMs;
  let info = await detectCaptcha(page);
  while (Date.now() < deadline) {
    info = await detectCaptcha(page);
    if (info.solved) return true;
    if (!info.present && !info.turnstilePresent) return true; // halaman ini tidak meminta captcha
    await sleep(3000);
  }

  info = await detectCaptcha(page);
  if (info.solved) return true;
  if (info.turnstilePresent && !info.present) {
    throw new Error(
      'Captcha di halaman ini Cloudflare Turnstile, dan API Captopia tidak mendukung Turnstile (hanya hCaptcha dan image-to-text)'
    );
  }
  if (!info.present) return true;

  const token = await solveHCaptchaWithCaptopia({
    apiKey: config.captopiaApiKey,
    url: target.url,
    sitekey: info.sitekey,
    proxy: config.proxy || undefined,
  });
  await injectHCaptchaToken(page, token);
  await sleep(1500);
  const after = await detectCaptcha(page);
  return after.solved;
}

async function clickVoteButton(page) {
  return page
    .evaluate(() => {
      const candidates = [...document.querySelectorAll('button, a[role="button"], input[type="submit"]')];
      const btn = candidates.find((el) => {
        const text = (el.innerText || el.value || '').trim().toLowerCase();
        return text === 'vote' || text.startsWith('vote ') || text === 'vote now';
      });
      if (!btn || btn.disabled) return false;
      btn.scrollIntoView({ block: 'center' });
      btn.click();
      return true;
    })
    .catch(() => false);
}

async function voteOnce({ account, target, config }) {
  let browser;
  let page;
  try {
    const { connect } = require('puppeteer-real-browser');
    const connected = await connect({
      headless: config.headless ? 'new' : false,
      turnstile: false,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1280,900'],
      customConfig: config.chromePath ? { chromePath: config.chromePath } : {},
      connectOption: { defaultViewport: { width: 1280, height: 900 } },
    });
    browser = connected.browser;
    page = connected.page;

    await page.setCookie(...account.cookies);
    console.log(`[vote] Buka ${target.url}`);
    await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await sleep(3000);
    await dismissPrivacyOverlay(page);
    await sleep(1500);

    let text = await pageText(page);
    // Sesi kadang belum terbaca pada muatan pertama, muat ulang sekali
    // sebelum menyimpulkan cookie mati (pola dari repo publik yang sama).
    if (/must be logged in|login to vote|log in to vote/i.test(text)) {
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await sleep(3000);
      await dismissPrivacyOverlay(page);
      text = await pageText(page);
    }
    if ((await page.title().catch(() => '')).includes('404') || /could not be found|not found/i.test(text) && target.type === 'bot') {
      throw new Error(`Target ${target.id} tidak ditemukan di top.gg (404), periksa lagi ID-nya`);
    }
    if (page.url().includes('/login') || page.url().includes('discord.com/oauth') || /must be logged in|login to vote/i.test(text)) {
      throw new Error('Cookie session top.gg sudah mati, login ulang lalu daftar ulang lewat /tambah');
    }
    if (looksAlreadyVoted(text)) {
      return { ok: true, detail: 'Sudah vote pada periode ini (terdeteksi dari halaman)' };
    }

    // top.gg menjawab vote lewat GraphQL (voteEntity). Mendengarkan
    // jawaban ini membuat deteksi berhasil jauh lebih pasti daripada
    // hanya membaca teks halaman (pola dari repo publik yang sama).
    let voteApiOk = false;
    const onResponse = async (res) => {
      try {
        const u = res.url();
        if (!u.includes('graphql') && !u.includes('/api/')) return;
        const body = await res.text().catch(() => '');
        if (body.includes('voteEntity')) voteApiOk = true;
      } catch {}
    };
    page.on('response', onResponse);

    let clicked = false;
    for (let i = 0; i < 10 && !clicked; i++) {
      await dismissPrivacyOverlay(page);
      const solved = await waitCaptcha(page, target, config);
      if (!solved) throw new Error('Captcha tidak lolos, solver Captopia gagal');
      clicked = await clickVoteButton(page);
      if (!clicked) await sleep(5000);
    }
    if (!clicked) throw new Error('Tombol Vote tidak ditemukan / tidak aktif di halaman');

    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      await sleep(3000);
      if (voteApiOk) return { ok: true, detail: 'Vote diterima top.gg (terkonfirmasi jawaban voteEntity)' };
      text = await pageText(page);
      if (looksSuccess(text)) return { ok: true, detail: 'Vote diterima top.gg' };
      const info = await detectCaptcha(page);
      if (info.present && !info.solved) {
        await waitCaptcha(page, target, config);
        await clickVoteButton(page);
      }
    }
    throw new Error('Sudah klik Vote tapi halaman tidak menampilkan konfirmasi berhasil');
  } catch (err) {
    if (page && config.screenshotOnFail) {
      try {
        const dir = path.join(__dirname, '..', 'screenshots');
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `${Date.now()}-${account.name}-${target.id}.png`.replace(/[^\w.-]+/g, '_'));
        await page.screenshot({ path: file, fullPage: true });
        console.log(`[vote] Screenshot kegagalan disimpan: ${file}`);
      } catch {}
    }
    return { ok: false, detail: err.message };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

module.exports = { voteOnce, detectCaptcha };
