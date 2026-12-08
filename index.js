require('dotenv').config();

const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js');
const store = require('./lib/store');
const { voteOnce } = require('./lib/voter');
const { parseCookieJson, decodeProfile } = require('./lib/cookies');

const COOLDOWN_MS = store.COOLDOWN_MS;

function voterConfig() {
  return {
    headless: String(process.env.HEADLESS || 'false').toLowerCase() === 'true',
    captopiaApiKey: process.env.CAPTOPIA_API_KEY || '',
    chromePath: process.env.CHROME_PATH || '',
    proxy: process.env.PROXY || '',
    captchaWaitMs: Number(process.env.CAPTCHA_WAIT_SECONDS || process.env.TURNSTILE_WAIT_SECONDS || 30) * 1000,
    screenshotOnFail: String(process.env.SCREENSHOT_ON_FAIL || 'true').toLowerCase() === 'true',
  };
}

function accountFromUser(discordId, user) {
  if (user.cookiesEncrypted) {
    try {
      const cookies = JSON.parse(store.decrypt(user.cookiesEncrypted));
      if (Array.isArray(cookies) && cookies.length) return { name: `discord-${discordId}`, cookies };
    } catch (err) {
      console.log(`[akun] Cookie JSON user ${discordId} tidak bisa dibuka: ${err.message}`);
    }
  }
  const token = store.decrypt(user.sessionToken);
  return {
    name: `discord-${discordId}`,
    cookies: [
      {
        name: '__Secure-authjs.session-token',
        value: token,
        domain: '.top.gg',
        path: '/',
        secure: true,
        httpOnly: true,
      },
    ],
  };
}

function formatSisa(ms) {
  if (ms <= 0) return 'sekarang';
  const menit = Math.ceil(ms / 60000);
  if (menit < 60) return `${menit} menit lagi`;
  const jam = Math.floor(menit / 60);
  return `${jam} jam ${menit % 60} menit lagi`;
}

function statusText(discordId, user) {
  if (!user) return 'Kamu belum mendaftarkan akun top.gg. Pakai /tambah untuk mulai.';
  const profil = user.profileName ? `Akun top.gg: ${user.profileName}\n` : '';
  const targets = store.targetsOf(user);
  if (targets.length === 0) return 'Akun tersimpan, tapi belum ada target vote. Pakai /tambah untuk memperbarui.';
  const lines = targets.map((t) => {
    const last = user.votes && user.votes[t.url];
    const status = last && last.successAt
      ? `terakhir berhasil ${new Date(last.successAt).toLocaleString('id-ID', { timeZone: 'Asia/Makassar' })}, vote lagi ${formatSisa(store.nextDueIn(user, t.url))}`
      : 'belum pernah vote, akan diproses pada giliran berikutnya';
    return `- ${t.label}: ${status}`;
  });
  return profil + lines.join('\n');
}

// Antrean vote: satu browser saja yang jalan dalam satu waktu,
// supaya tidak berat dan tidak bentrok antar akun.
let queue = Promise.resolve();
function enqueue(job) {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

async function kirimWebhook({ ok, target, discordId, detail }) {
  const url = process.env.DISCORD_WEBHOOK_URL || '';
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'top.gg Auto Vote',
        embeds: [
          {
            title: ok ? 'Vote Successful' : 'Vote Failed',
            description: `${target.label} | user: <@${discordId}>${ok ? '' : ` | sebab: ${detail || '-'}`}`,
            color: ok ? 0x57f287 : 0xed4245,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });
  } catch (err) {
    console.log(`[webhook] Gagal kirim: ${err.message}`);
  }
}

async function kirimLog(client, text) {
  const channelId = process.env.LOG_CHANNEL_ID || '';
  if (!channelId) return;
  try {
    const channel = await client.channels.fetch(channelId);
    if (channel && channel.isTextBased()) await channel.send(text);
  } catch (err) {
    console.log(`[log] Gagal kirim ke channel log: ${err.message}`);
  }
}

async function prosesUser(client, discordId, { hanyaYangDue = true } = {}) {
  const db = store.loadDb();
  const user = store.getUser(db, discordId);
  if (!user) return [];
  const account = accountFromUser(discordId, user);
  const config = voterConfig();
  const hasil = [];

  const targets = store.targetsOf(user);
  for (const [ti, target] of targets.entries()) {
    const fresh = store.getUser(store.loadDb(), discordId);
    if (hanyaYangDue && !store.isDue(fresh, target.url)) continue;

    console.log(`[vote] Proses user ${discordId} -> ${target.label}`);
    const result = await voteOnce({ account, target, config });
    store.recordVote(store.loadDb(), discordId, target.url, result);
    hasil.push({ target, result });

    const pesan = result.ok
      ? `Vote berhasil | ${target.label} | user: <@${discordId}>`
      : `Vote gagal | ${target.label} | user: <@${discordId}> | sebab: ${result.detail}`;
    console.log(`[vote] ${pesan}`);
    await kirimLog(client, pesan);
    await kirimWebhook({ ok: result.ok, target, discordId, detail: result.detail });

    // Jeda antar target pada akun yang sama (pola repo publik: 60 detik)
    if (ti < targets.length - 1) {
      const jeda = Number(process.env.TARGET_DELAY_SECONDS || 60) * 1000;
      if (jeda > 0) await new Promise((r) => setTimeout(r, jeda));
    }
  }
  return hasil;
}

function modalTambah() {
  const modal = new ModalBuilder().setCustomId('tambah-akun').setTitle('Daftar Auto Vote top.gg');
  const token = new TextInputBuilder()
    .setCustomId('session_token')
    .setLabel('Session token top.gg (cara 1)')
    .setPlaceholder('Nilai cookie __Secure-authjs.session-token, kosongkan kalau pakai cara 2')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false);
  const cookieJson = new TextInputBuilder()
    .setCustomId('cookie_json')
    .setLabel('Cookie JSON top.gg (cara 2, lebih lengkap)')
    .setPlaceholder('Tempel hasil export cookie JSON dari browser, kosongkan kalau pakai cara 1')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false);
  const botIds = new TextInputBuilder()
    .setCustomId('bot_ids')
    .setLabel('ID bot yang divote (pisahkan koma)')
    .setPlaceholder('Contoh: 408785106942164992')
    .setStyle(TextInputStyle.Short)
    .setRequired(false);
  const serverIds = new TextInputBuilder()
    .setCustomId('server_ids')
    .setLabel('ID server yang divote (pisahkan koma)')
    .setPlaceholder('Boleh kosong kalau hanya vote bot')
    .setStyle(TextInputStyle.Short)
    .setRequired(false);
  modal.addComponents(
    new ActionRowBuilder().addComponents(token),
    new ActionRowBuilder().addComponents(cookieJson),
    new ActionRowBuilder().addComponents(botIds),
    new ActionRowBuilder().addComponents(serverIds)
  );
  return modal;
}

function parseIds(text) {
  return String(text || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^\d{15,20}$/.test(s));
}

async function main() {
  if (process.argv.includes('--check')) {
    const config = voterConfig();
    const db = store.loadDb();
    console.log('Solver        : API Captopia (captopia.xyz)');
    console.log(`Captopia key  : ${config.captopiaApiKey ? 'terisi' : 'KOSONG (isi CAPTOPIA_API_KEY di .env)'}`);
    console.log(`Discord token : ${process.env.DISCORD_TOKEN ? 'terisi' : 'KOSONG (isi DISCORD_TOKEN di .env)'}`);
    console.log(`Client ID     : ${process.env.CLIENT_ID ? 'terisi' : 'KOSONG (isi CLIENT_ID di .env)'}`);
    console.log(`User terdaftar: ${Object.keys(db.users).length}`);
    return;
  }

  if (!process.env.DISCORD_TOKEN) {
    console.error('DISCORD_TOKEN kosong di .env');
    process.exit(1);
  }

  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  client.once('ready', () => {
    console.log(`Bot online sebagai ${client.user.tag}`);
    console.log('Solver captcha: API Captopia (captopia.xyz)');
    // Pengecekan otomatis tiap 1 menit, vote jalan sendiri saat cooldown habis.
    // Antar akun diberi jeda acak 120-180 detik (pola repo publik
    // lrmn7/topgg-auto-vote) supaya pola vote tidak terlihat serentak.
    setInterval(() => {
      enqueue(async () => {
        const db = store.loadDb();
        const ids = Object.keys(db.users);
        for (const [i, discordId] of ids.entries()) {
          await prosesUser(client, discordId, { hanyaYangDue: true });
          if (i < ids.length - 1) {
            const min = Number(process.env.ACCOUNT_DELAY_MIN_SECONDS || 120);
            const max = Number(process.env.ACCOUNT_DELAY_MAX_SECONDS || 180);
            const jeda = Math.floor((min + Math.random() * Math.max(0, max - min)) * 1000);
            if (jeda > 0) await new Promise((r) => setTimeout(r, jeda));
          }
        }
      }).catch((err) => console.error(`[jadwal] ${err.message}`));
    }, 60000);
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'ping') {
          await interaction.reply({ content: 'Bot aktif dan siap.', ephemeral: true });
          return;
        }

        if (interaction.commandName === 'tambah') {
          await interaction.showModal(modalTambah());
          return;
        }

        if (interaction.commandName === 'status') {
          const db = store.loadDb();
          const user = store.getUser(db, interaction.user.id);
          const embed = new EmbedBuilder()
            .setTitle('Status Auto Vote top.gg')
            .setDescription(statusText(interaction.user.id, user))
            .setColor(0x5865f2);
          await interaction.reply({ embeds: [embed], ephemeral: true });
          return;
        }

        if (interaction.commandName === 'vote') {
          const db = store.loadDb();
          const user = store.getUser(db, interaction.user.id);
          if (!user) {
            await interaction.reply({ content: 'Kamu belum mendaftarkan akun. Pakai /tambah dulu.', ephemeral: true });
            return;
          }
          await interaction.deferReply({ ephemeral: true });
          const hasil = await enqueue(() => prosesUser(client, interaction.user.id, { hanyaYangDue: true }));
          if (hasil.length === 0) {
            const next = store.targetsOf(user)
              .map((t) => `${t.label}: ${formatSisa(store.nextDueIn(user, t.url))}`)
              .join('\n');
            await interaction.editReply(`Semua target masih cooldown.\n${next}`);
          } else {
            const ringkasan = hasil
              .map(({ target, result }) => `- ${target.label}: ${result.ok ? 'berhasil' : `gagal (${result.detail})`}`)
              .join('\n');
            await interaction.editReply(`Selesai memproses vote:\n${ringkasan}`);
          }
          return;
        }

        if (interaction.commandName === 'hapus') {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`hapus-konfirmasi:${interaction.user.id}`).setLabel('Ya, hapus data saya').setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`hapus-batal:${interaction.user.id}`).setLabel('Batalkan').setStyle(ButtonStyle.Secondary)
          );
          await interaction.reply({
            content: 'Hapus akun top.gg dan semua jadwal vote kamu dari bot ini?',
            components: [row],
            ephemeral: true,
          });
          return;
        }
      }

      if (interaction.isModalSubmit() && interaction.customId === 'tambah-akun') {
        const tokenRaw = interaction.fields.getTextInputValue('session_token').trim();
        const cookieJsonRaw = interaction.fields.getTextInputValue('cookie_json').trim();
        let token = tokenRaw.includes('=') ? tokenRaw.slice(tokenRaw.indexOf('=') + 1) : tokenRaw;
        let cookiesEncrypted = null;
        let profile = null;
        if (cookieJsonRaw) {
          try {
            const parsed = parseCookieJson(cookieJsonRaw);
            token = parsed.sessionToken;
            cookiesEncrypted = store.encrypt(JSON.stringify(parsed.cookies));
            profile = parsed.profile;
          } catch (err) {
            await interaction.reply({ content: `Cookie JSON tidak valid: ${err.message}. Data belum disimpan.`, ephemeral: true });
            return;
          }
        }
        if (!token) {
          await interaction.reply({
            content: 'Isi salah satu: session token top.gg (cara 1) atau cookie JSON hasil export browser (cara 2). Data belum disimpan.',
            ephemeral: true,
          });
          return;
        }
        if (!profile) profile = decodeProfile(token);
        const botIds = parseIds(interaction.fields.getTextInputValue('bot_ids'));
        const serverIds = parseIds(interaction.fields.getTextInputValue('server_ids'));
        if (botIds.length === 0 && serverIds.length === 0) {
          await interaction.reply({
            content: 'Isi minimal satu ID bot atau ID server yang valid (angka 15-20 digit). Data belum disimpan.',
            ephemeral: true,
          });
          return;
        }
        const db = store.loadDb();
        store.setUser(db, interaction.user.id, {
          sessionToken: store.encrypt(token),
          cookiesEncrypted,
          profileName: profile && profile.name ? profile.name : null,
          botIds,
          serverIds,
          createdAt: (store.getUser(db, interaction.user.id) || {}).createdAt || Date.now(),
        });
        await interaction.reply({
          content: `Data tersimpan. Target vote: ${[...botIds.map((id) => `Bot ${id}`), ...serverIds.map((id) => `Server ${id}`)].join(', ')}. Vote pertama akan diproses otomatis dalam 1 menit, atau pakai /vote untuk langsung mencoba.`,
          ephemeral: true,
        });
        // Langsung coba vote pertama tanpa menunggu jadwal.
        enqueue(() => prosesUser(client, interaction.user.id, { hanyaYangDue: true })).catch((err) =>
          console.error(`[vote-awal] ${err.message}`)
        );
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith('hapus-')) {
        const [, ownerId] = interaction.customId.split(':');
        if (interaction.user.id !== ownerId) {
          await interaction.reply({ content: 'Tombol ini bukan untuk kamu.', ephemeral: true });
          return;
        }
        if (interaction.customId.startsWith('hapus-konfirmasi')) {
          const db = store.loadDb();
          store.deleteUser(db, interaction.user.id);
          await interaction.update({ content: 'Data kamu sudah dihapus dari bot ini.', components: [] });
        } else {
          await interaction.update({ content: 'Penghapusan dibatalkan.', components: [] });
        }
        return;
      }
    } catch (err) {
      console.error(`[interaction] ${err.stack || err.message}`);
      const pesan = 'Terjadi kesalahan saat memproses perintah ini.';
      if (interaction.deferred || interaction.replied) await interaction.followUp({ content: pesan, ephemeral: true }).catch(() => {});
      else if (interaction.isRepliable()) await interaction.reply({ content: pesan, ephemeral: true }).catch(() => {});
    }
  });

  await client.login(process.env.DISCORD_TOKEN);
}

main().catch((err) => {
  console.error(`[fatal] ${err.stack || err.message}`);
  process.exit(1);
});
