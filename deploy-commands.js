require('dotenv').config();
const { REST, Routes, SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder().setName('tambah').setDescription('Daftarkan akun top.gg dan target vote kamu'),
  new SlashCommandBuilder().setName('status').setDescription('Lihat status dan jadwal vote berikutnya'),
  new SlashCommandBuilder().setName('vote').setDescription('Jalankan vote sekarang untuk target yang sudah due'),
  new SlashCommandBuilder().setName('hapus').setDescription('Hapus akun dan jadwal vote kamu dari bot'),
  new SlashCommandBuilder().setName('ping').setDescription('Cek bot aktif'),
].map((c) => c.toJSON());

async function main() {
  if (!process.env.DISCORD_TOKEN || !process.env.CLIENT_ID) {
    console.error('DISCORD_TOKEN dan CLIENT_ID wajib diisi di .env');
    process.exit(1);
  }
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);
  const data = await rest.put(Routes.applicationCommands(process.env.CLIENT_ID), { body: commands });
  console.log(`Berhasil mendaftarkan ${data.length} slash command.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
