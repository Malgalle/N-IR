import { Client, Events, GatewayIntentBits, SlashCommandBuilder, REST, Routes, EmbedBuilder } from "discord.js";
import crypto from "crypto";

// ===== KEY STORAGE =====
const KEYS = new Set([
  "VW-TEST-0001",
  "VW-TEST-0002",
  "VW-AAAA-1111",
  "VW-BBBB-2222",
  "VW-CCCC-3333",
]);

// Твой Discord ID (ПКМ по себе → Копировать ID; нужен Developer Mode).
// Пока пусто — команды keys/keygen/keydel доступны всем. Допиши свой ID.
const OWNER_IDS = new Set([
  // "123456789012345678",
]);

function genKey() {
  const a = crypto.randomBytes(2).toString("hex").toUpperCase();
  const b = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `VW-${a}-${b}`;
}

function isOwner(userId) {
  if (OWNER_IDS.size === 0) return true;
  return OWNER_IDS.has(userId);
}

// ===== SLASH COMMANDS DEFINITION =====
const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Проверить, жив ли бот"),
  new SlashCommandBuilder()
    .setName("hello")
    .setDescription("Приветствие")
    .addUserOption(opt => opt.setName("user").setDescription("Кого поздороваться").setRequired(false)),
  new SlashCommandBuilder()
    .setName("redeem")
    .setDescription("Проверить ключ")
    .addStringOption(opt => opt.setName("key").setDescription("Ключ вида VW-XXXX-XXXX").setRequired(true)),
  new SlashCommandBuilder()
    .setName("keys")
    .setDescription("Показать все ключи (только владелец)"),
  new SlashCommandBuilder()
    .setName("keygen")
    .setDescription("Сгенерировать новый ключ (только владелец)"),
  new SlashCommandBuilder()
    .setName("keydel")
    .setDescription("Удалить ключ (только владелец)")
    .addStringOption(opt => opt.setName("key").setDescription("Ключ для удаления").setRequired(true)),
].map(cmd => cmd.toJSON());

// ===== BOT =====
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, async (c) => {
  console.log(`Logged in as ${c.user.tag}`);

  // Регистрация слэш-команд
  const token = process.env.DISCORD_TOKEN;
  const rest = new REST({ version: "10" }).setToken(token);
  try {
    await rest.put(Routes.applicationCommands(c.user.id), { body: commands });
    console.log("Slash commands registered.");
  } catch (err) {
    console.error("Failed to register slash commands:", err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  if (commandName === "ping") {
    await interaction.reply({ content: "pong", ephemeral: false });
    return;
  }

  if (commandName === "hello") {
    const target = interaction.options.getUser("user") || interaction.user;
    await interaction.reply({ content: `Привет, ${target.username}!` });
    return;
  }

  if (commandName === "redeem") {
    const key = (interaction.options.getString("key") || "").trim().toUpperCase();
    if (!key) {
      await interaction.reply({ content: "Укажи ключ: `/redeem key: VW-XXXX-XXXX`", ephemeral: true });
      return;
    }
    if (KEYS.has(key)) {
      await interaction.reply({ content: `✅ Ключ принят: \`${key}\`` });
    } else {
      await interaction.reply({ content: `❌ Ключ не найден: \`${key}\``, ephemeral: true });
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
    const embed = new EmbedBuilder()
      .setTitle(`Ключи (${KEYS.size})`)
      .setDescription(lines.slice(0, 4000))
      .setColor(0x5865F2);
    await interaction.reply({ embeds: [embed], ephemeral: true });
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
    if (!key) {
      await interaction.reply({ content: "Укажи ключ: `/keydel key: VW-XXXX-XXXX`", ephemeral: true });
      return;
    }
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
