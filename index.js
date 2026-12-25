import { Client, Events, GatewayIntentBits, SlashCommandBuilder, REST, Routes, EmbedBuilder } from "discord.js";
import crypto from "crypto";

const KEYS = new Set([
  "VW-TEST-0001",
  "VW-TEST-0002",
  "VW-AAAA-1111",
  "VW-BBBB-2222",
  "VW-CCCC-3333",
]);

const OWNER_IDS = new Set([
  // "123456789012345678",
]);

const KEY_CHANNEL_ID = "1578624857753649303";
const ROTATION_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 часов

let lastKeyMessageId = null;

function genKey() {
  const a = crypto.randomBytes(2).toString("hex").toUpperCase();
  const b = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `VW-${a}-${b}`;
}

function isOwner(userId) {
  if (OWNER_IDS.size === 0) return true;
  return OWNER_IDS.has(userId);
}

const commands = [
  new SlashCommandBuilder().setName("ping").setDescription("Проверить, жив ли бот"),
  new SlashCommandBuilder().setName("hello").setDescription("Приветствие")
    .addUserOption(o => o.setName("user").setDescription("Кого поздороваться").setRequired(false)),
  new SlashCommandBuilder().setName("redeem").setDescription("Проверить ключ")
    .addStringOption(o => o.setName("key").setDescription("Ключ").setRequired(true)),
  new SlashCommandBuilder().setName("keys").setDescription("Показать все ключи"),
  new SlashCommandBuilder().setName("keygen").setDescription("Сгенерировать новый ключ"),
  new SlashCommandBuilder().setName("keydel").setDescription("Удалить ключ")
    .addStringOption(o => o.setName("key").setDescription("Ключ").setRequired(true)),
].map(c => c.toJSON());

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

async function registerCommands(clientId) {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  try {
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    console.log("Slash commands registered globally");
  } catch (err) {
    console.error("Failed to register slash commands:", err);
  }
}

async function deleteOldKeyMessage() {
  if (!lastKeyMessageId || !KEY_CHANNEL_ID) return;
  try {
    const ch = await client.channels.fetch(KEY_CHANNEL_ID);
    if (ch && ch.isTextBased()) {
      const msg = await ch.messages.fetch(lastKeyMessageId).catch(() => null);
      if (msg) {
        await msg.delete().catch(err => {
          console.error("[KEY ROTATION] Failed to delete old key message:", err.message);
        });
      }
    }
  } catch (err) {
    console.error("[KEY ROTATION] deleteOldKeyMessage error:", err.message);
  }
  lastKeyMessageId = null;
}

async function rotateKey() {
  await deleteOldKeyMessage();

  KEYS.clear();
  const key = genKey();
  KEYS.add(key);
  console.log(`[KEY ROTATION] New key: ${key}`);

  if (KEY_CHANNEL_ID) {
    try {
      const ch = await client.channels.fetch(KEY_CHANNEL_ID);
      if (ch && ch.isTextBased()) {
        const embed = new EmbedBuilder()
          .setTitle("🔑 Новый ключ")
          .setDescription(`Ключ: \`${key}\`\nДействует до следующей ротации (6 часов).`)
          .setColor(0x2ecc71)
          .setTimestamp(new Date());
        const sent = await ch.send({ embeds: [embed] });
        lastKeyMessageId = sent.id;
        console.log(`[KEY ROTATION] Posted message id ${sent.id}`);
      }
    } catch (err) {
      console.error("[KEY ROTATION] Failed to send key to channel:", err.message);
    }
  }

  scheduleNextRotation();
}

let rotationTimer = null;
function scheduleNextRotation() {
  if (rotationTimer) clearTimeout(rotationTimer);
  rotationTimer = setTimeout(() => {
    rotateKey().catch(err => console.error("rotateKey error:", err));
  }, ROTATION_INTERVAL_MS);
}

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);
  await registerCommands(c.user.id);
  await rotateKey();
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const { commandName } = interaction;

  if (commandName === "ping") {
    await interaction.reply({ content: "pong" });
    return;
  }
  if (commandName === "hello") {
    const target = interaction.options.getUser("user") || interaction.user;
    await interaction.reply({ content: `Привет, ${target.username}!` });
    return;
  }
  if (commandName === "redeem") {
    const key = (interaction.options.getString("key") || "").trim().toUpperCase();
    if (KEYS.has(key)) {
      await interaction.reply({ content: `✅ Ключ принят: \`${key}\`` });
    } else {
      await interaction.reply({ content: `❌ Ключ не найден или истёк.`, ephemeral: true });
    }
    return;
  }
  if (commandName === "keys") {
    if (!isOwner(interaction.user.id)) {
      await interaction.reply({ content: "⛔ Только для владельца.", ephemeral: true });
      return;
    }
    if (KEYS.size === 0) {
      await interaction.reply({ content: "Список ключей пуст.", ephemeral: true });
      return;
    }
    const lines = [...KEYS].map((k, i) => `${i + 1}. \`${k}\``).join("\n");
    await interaction.reply({ content: lines, ephemeral: true });
    return;
  }
  if (commandName === "keygen") {
    if (!isOwner(interaction.user.id)) {
      await interaction.reply({ content: "⛔ Только для владельца.", ephemeral: true });
      return;
    }
    const key = genKey();
    KEYS.add(key);
    await interaction.reply({ content: `🔑 Новый ключ: \`${key}\`` });
    return;
  }
  if (commandName === "keydel") {
    if (!isOwner(interaction.user.id)) {
      await interaction.reply({ content: "⛔ Только для владельца.", ephemeral: true });
      return;
    }
    const key = (interaction.options.getString("key") || "").trim().toUpperCase();
    if (KEYS.delete(key)) {
      await interaction.reply({ content: `🗑 Ключ удалён: \`${key}\`` });
    } else {
      await interaction.reply({ content: `❌ Ключ не найден: \`${key}\``, ephemeral: true });
    }
    return;
  }
});

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("DISCORD_TOKEN is not set");
  process.exit(1);
}
client.login(token);
