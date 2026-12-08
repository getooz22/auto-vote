# Bot Discord Auto Vote top.gg - Solver Captopia

Bot Discord yang memvote akun top.gg secara otomatis setiap cooldown
habis (12 jam 5 menit), dengan solver captcha hCaptcha dari Captopia
(https://captopia.xyz).

Tiap user Discord mendaftarkan akun top.gg miliknya sendiri lewat bot,
jadi satu bot bisa dipakai banyak user dan banyak akun.

Pola kerjanya mengikuti repo publik auto vote top.gg yang terbukti di
GitHub, terutama lrmn7/topgg-auto-vote (cookie session Auth.js,
puppeteer-real-browser, database cooldown 12 jam, jeda acak antar akun,
penanganan iklan hitung mundur di halaman vote, dan laporan webhook),
digabung dengan solver captcha API Captopia dan antarmuka bot Discord.

## Cara kerja

1. User menjalankan `/tambah`, muncul formulir (modal) berisi:
   session token top.gg (cara 1) atau tempelan cookie JSON hasil
   export browser (cara 2, lebih lengkap, seperti repo publik di
   GitHub), ID bot yang mau divote, dan ID server (opsional).
   Nama akun top.gg dibaca otomatis dari JWT session kalau tersedia.
2. Bot menyimpan data itu di `data/users.json` (session token
   terenkripsi kalau `STORE_SECRET` diisi).
3. Setiap 1 menit bot memeriksa jadwal. Target yang cooldown-nya habis
   langsung divote memakai Chrome asli (puppeteer-real-browser).
4. Kalau muncul captcha hCaptcha, token diminta ke API Captopia
   (`POST /api/solve`, polling `GET /api/result/{job_id}`, header
   `X-API-Key`), lalu token diisi ke halaman vote dan tombol Vote
   ditekan.
5. Hasil vote hanya dicatat di console, dikirim ke channel log
   (kalau `LOG_CHANNEL_ID` diisi), dan ke webhook Discord berbentuk
   embed (kalau `DISCORD_WEBHOOK_URL` diisi). Bot tidak mengirim DM
   ke user. User mengecek hasil sendiri lewat perintah `/status`.
6. Jadwal otomatis memberi jeda acak 120-180 detik antar akun dan
   60 detik antar target, dan halaman vote ditangani mengikuti pola
   repo publik: dialog privasi ditutup, sesi yang belum terbaca
   dimuat ulang sekali, iklan hitung mundur ditunggu, dan keberhasilan
   vote dikonfirmasi dari jawaban GraphQL `voteEntity` top.gg.

Solver di bot ini hanya satu: API Captopia, tidak ada solver lain.
Captopia hanya mendukung hCaptcha dan image-to-text, bukan Cloudflare
Turnstile. Kalau captcha di halaman vote setelah login ternyata
Turnstile, bot akan melaporkan gagal dengan sebab itu.

## Perintah

- `/tambah` - daftarkan / perbarui akun top.gg dan target vote
- `/status` - lihat target, vote terakhir, dan kapan bisa vote lagi
- `/vote` - jalankan vote sekarang untuk target yang sudah due
- `/hapus` - hapus data dan jadwal vote kamu dari bot
- `/ping` - cek bot aktif

## Cara mengambil session token top.gg

1. Buka https://top.gg di browser, login dengan Discord.
2. Tekan F12, buka Application > Cookies > https://top.gg.
3. Cari cookie bernama `__Secure-authjs.session-token`, salin nilainya.
4. Tempel nilai itu di formulir `/tambah`.

Session token adalah kunci login akun top.gg. Formulir `/tambah`
bersifat pribadi (hanya kamu dan bot yang melihat), jangan pernah
kirim token lewat chat biasa atau ke orang lain.

## Menjalankan bot

```bash
npm install
cp .env.example .env
```

Isi `.env`:

- `DISCORD_TOKEN` dan `CLIENT_ID` dari Discord Developer Portal
- `CAPTOPIA_API_KEY` dari Dashboard captopia.xyz (perlu saldo,
  hCaptcha Rp20 per solve, solve gagal gratis)
- `STORE_SECRET` teks acak panjang untuk enkripsi token user

Lalu:

```bash
npm run deploy
npm start
```

Cek konfigurasi tanpa menyalakan bot:

```bash
npm run check
```

Di Termux/VPS, jalankan dengan pm2 supaya tetap hidup:
`pm2 start index.js --name autovote-topgg`. Di VPS Linux tanpa layar,
jalankan di bawah `xvfb-run -a` karena mode browser terlihat
(`HEADLESS=false`) lebih gampang lolos captcha.

## Catatan

- top.gg hanya mengizinkan 1 vote per akun per bot/server tiap 12 jam.
  Bot mengikuti batas itu.
- Vote dijalankan satu per satu lewat antrean, bukan bersamaan,
  supaya ringan dan tidak bentrok antar akun.
- Screenshot kegagalan vote tersimpan di folder `screenshots/`.
