import { Client, Events, GatewayIntentBits, SlashCommandBuilder, REST, Routes, EmbedBuilder } from "discord.js";
import crypto from "crypto";
import http from "http";

const KEYS = new Set(["VW-TEST-0001"]);
const OWNER_IDS = new Set([]);
const KEY_CHANNEL_ID = "1578624857753649303";
const ROTATION_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 часов
const KEY_TITLE = "🔑 Новый ключ";
const KEY_RE = /VW-[0-9A-F]{4}-[0-9A-F]{4}/;
const PORT = process.env.PORT || 3000;

let lastKeyMessageId = null;
let currentKey = null; // ключ, который выдан сообщением в канале (ротация)

function genKey() {
  const a = crypto.randomBytes(2).toString("hex").toUpperCase();
  const b = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `VW-${a}-${b}`;
}
function isOwner(id) { return OWNER_IDS.size === 0 ? true : OWNER_IDS.has(id); }

const commands = [
  new SlashCommandBuilder().setName("ping").setDescription("ping"),
  new SlashCommandBuilder().setName("hello").setDescription("hello")
    .addUserOption(o => o.setName("user").setDescription("user").setRequired(false)),
  new SlashCommandBuilder().setName("redeem").setDescription("Проверить ключ")
    .addStringOption(o => o.setName("key").setDescription("Ключ").setRequired(true)),
  new SlashCommandBuilder().setName("keys").setDescription("Показать ключи"),
  new SlashCommandBuilder().setName("keygen").setDescription("Новый ключ"),
  new SlashCommandBuilder().setName("keydel").setDescription("Удалить ключ")
    .addStringOption(o => o.setName("key").setDescription("Ключ").setRequired(true)),
].map(c => c.toJSON());

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

async function registerCommands(clientId) {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log("Slash commands registered globally");
  } catch (e) { console.error("register err:", e); }
}

async function deleteOldKeyMessage() {
  if (!lastKeyMessageId || !KEY_CHANNEL_ID) return;
  try {
    const ch = await client.channels.fetch(KEY_CHANNEL_ID);
    if (ch && ch.isTextBased()) {
      const msg = await ch.messages.fetch(lastKeyMessageId).catch(() => null);
      if (msg) await msg.delete().catch(e => console.error("del err:", e.message));
    }
  } catch (e) { console.error("del old err:", e.message); }
  lastKeyMessageId = null;
}

async function rotateKey() {
  await deleteOldKeyMessage();
  KEYS.clear();
  const key = genKey();
  KEYS.add(key);
  currentKey = key;
  console.log("[KEY ROTATION] New key:", key);
  if (KEY_CHANNEL_ID) {
    try {
      const ch = await client.channels.fetch(KEY_CHANNEL_ID);
      if (ch && ch.isTextBased()) {
        const embed = new EmbedBuilder()
          .setTitle(KEY_TITLE)
          .setDescription(`Ключ: \`${key}\`\nДействует 6 часов.`)
          .setColor(0x2ecc71)
          .setTimestamp(new Date());
        const sent = await ch.send({ embeds: [embed] });
        lastKeyMessageId = sent.id;
        console.log("[KEY ROTATION] Posted", sent.id);
      }
    } catch (e) { console.error("[KEY ROTATION] send err:", e.message); }
  }
  scheduleNextRotation(ROTATION_INTERVAL_MS);
}

let rotationTimer = null;
function scheduleNextRotation(delayMs) {
  if (rotationTimer) clearTimeout(rotationTimer);
  rotationTimer = setTimeout(() => rotateKey().catch(e => console.error("rotate err:", e)), Math.max(delayMs, 1000));
}

// Решает по сообщениям с ключами из канала (от бота), что оставить, а что удалить.
// entries: [{ createdTimestamp, ... }]. Актуальным считается только самое новое сообщение,
// и только пока с его создания прошло меньше ROTATION_INTERVAL_MS.
function planRestore(entries, now) {
  const sorted = [...entries].sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  const latest = sorted[0];
  if (latest && now < latest.createdTimestamp + ROTATION_INTERVAL_MS) {
    return { keep: latest, remove: sorted.slice(1) };
  }
  return { keep: null, remove: sorted };
}

// Состояние хранится в самом канале: после перезапуска бот находит своё последнее сообщение
// с ключом и продолжает отсчёт 6 часов от его создания, а не выдаёт новый ключ.
async function restoreOrRotate() {
  if (KEY_CHANNEL_ID) {
    try {
      const ch = await client.channels.fetch(KEY_CHANNEL_ID);
      if (ch && ch.isTextBased()) {
        const fetched = await ch.messages.fetch({ limit: 100 });
        const entries = [];
        for (const m of fetched.values()) {
          const embed = m.embeds[0];
          if (m.author.id !== client.user.id || !embed || embed.title !== KEY_TITLE) continue;
          const match = KEY_RE.exec(embed.description || "");
          if (match) entries.push({ message: m, createdTimestamp: m.createdTimestamp, key: match[0] });
        }
        const plan = planRestore(entries, Date.now());
        for (const e of plan.remove) {
          await e.message.delete().catch(err => console.error("[KEY RESTORE] del err:", err.message));
        }
        if (plan.keep) {
          KEYS.clear();
          KEYS.add(plan.keep.key);
          currentKey = plan.keep.key;
          lastKeyMessageId = plan.keep.message.id;
          const left = plan.keep.createdTimestamp + ROTATION_INTERVAL_MS - Date.now();
          scheduleNextRotation(left);
          console.log(`[KEY RESTORE] Kept ${plan.keep.key}, next rotation in ${Math.round(left / 60000)} min`);
          return;
        }
      }
    } catch (e) { console.error("[KEY RESTORE] failed, rotating:", e.message); }
  }
  await rotateKey();
}

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);
  await registerCommands(c.user.id);
  await restoreOrRotate();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const { commandName } = interaction;
  if (commandName === "ping") {
    await interaction.reply({ content: "pong" });
  } else if (commandName === "hello") {
    const target = interaction.options.getUser("user") || interaction.user;
    await interaction.reply({ content: `Привет, ${target.username}!` });
  } else if (commandName === "redeem") {
    const key = (interaction.options.getString("key") || "").trim().toUpperCase();
    if (KEYS.has(key)) await interaction.reply({ content: `✅ Ключ принят: \`${key}\`` });
    else await interaction.reply({ content: "❌ Не найден или истёк.", ephemeral: true });
  } else if (commandName === "keys") {
    if (!isOwner(interaction.user.id)) return interaction.reply({ content: "⛔", ephemeral: true });
    const lines = [...KEYS].map((k, i) => `${i + 1}. \`${k}\``).join("\n") || "пусто";
    await interaction.reply({ content: lines, ephemeral: true });
  } else if (commandName === "keygen") {
    if (!isOwner(interaction.user.id)) return interaction.reply({ content: "⛔", ephemeral: true });
    const key = genKey();
    KEYS.add(key);
    await interaction.reply({ content: `🔑 Новый ключ: \`${key}\`` });
  } else if (commandName === "keydel") {
    if (!isOwner(interaction.user.id)) return interaction.reply({ content: "⛔", ephemeral: true });
    const key = (interaction.options.getString("key") || "").trim().toUpperCase();
    if (KEYS.delete(key)) {
      if (key === currentKey) {
        // ключ из канала больше не работает, его сообщение тоже убираем
        await deleteOldKeyMessage();
        currentKey = null;
      }
      await interaction.reply({ content: `🗑 Удалён: \`${key}\`` });
    } else await interaction.reply({ content: `❌ Не найден: \`${key}\``, ephemeral: true });
  }
});

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  if (url.pathname === "/check") {
    const key = (url.searchParams.get("key") || "").trim().toUpperCase();
    const valid = KEYS.has(key);
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ valid }));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("bot alive");
});
server.listen(PORT, () => console.log(`HTTP server on ${PORT}`));

const token = process.env.DISCORD_TOKEN;
if (!token) { console.error("DISCORD_TOKEN is not set"); process.exit(1); }
client.login(token);
