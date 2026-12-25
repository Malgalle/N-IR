import { Client, Events, GatewayIntentBits } from "discord.js";
import crypto from "crypto";

// ===== KEY STORAGE =====
const KEYS = new Set([
  "VW-TEST-0001",
  "VW-TEST-0002",
  "VW-AAAA-1111",
  "VW-BBBB-2222",
  "VW-CCCC-3333",
]);

// Твой Discord ID (для команд keys/keygen). Узнать: ПКМ по себе → Копировать ID (нужен Developer Mode).
const OWNER_IDS = new Set([
  // "123456789012345678",
]);

function genKey() {
  const a = crypto.randomBytes(2).toString("hex").toUpperCase();
  const b = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `VW-${a}-${b}`;
}

function isOwner(userId) {
  if (OWNER_IDS.size === 0) return true; // если ID не задан — разрешаем всем (временно)
  return OWNER_IDS.has(userId);
}

// ===== BOT =====
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

client.once(Events.ClientReady, (c) => {
  console.log(`Logged in as ${c.user.tag}`);
});

client.on(Events.MessageCreate, async (msg) => {
  if (msg.author.bot) return;
  const content = msg.content.trim();
  if (!content.startsWith("!")) return;

  const [cmd, ...args] = content.slice(1).split(/\s+/);
  const command = cmd.toLowerCase();

  if (command === "ping") {
    await msg.reply("pong");
    return;
  }

  if (command === "hello") {
    await msg.reply(`Привет, ${msg.author.username}!`);
    return;
  }

  if (command === "redeem") {
    const key = (args[0] || "").toUpperCase();
    if (!key) {
      await msg.reply("Использование: `!redeem VW-XXXX-XXXX`");
      return;
    }
    if (KEYS.has(key)) {
      await msg.reply(`✅ Ключ принят: \`${key}\``);
    } else {
      await msg.reply(`❌ Ключ не найден: \`${key}\``);
    }
    return;
  }

  if (command === "keys") {
    if (!isOwner(msg.author.id)) {
      await msg.reply("⛔ Только для владельца.");
      return;
    }
    if (KEYS.size === 0) {
      await msg.reply("Список ключей пуст.");
      return;
    }
    const list = [...KEYS].map((k) => `\`${k}\``).join("\n");
    await msg.reply(`Всего ключей: ${KEYS.size}\n${list}`);
    return;
  }

  if (command === "keygen") {
    if (!isOwner(msg.author.id)) {
      await msg.reply("⛔ Только для владельца.");
      return;
    }
    const key = genKey();
    KEYS.add(key);
    await msg.reply(`🔑 Новый ключ: \`${key}\``);
    return;
  }

  if (command === "keydel") {
    if (!isOwner(msg.author.id)) {
      await msg.reply("⛔ Только для владельца.");
      return;
    }
    const key = (args[0] || "").toUpperCase();
    if (!key) {
      await msg.reply("Использование: `!keydel VW-XXXX-XXXX`");
      return;
    }
    if (KEYS.delete(key)) {
      await msg.reply(`🗑 Ключ удалён: \`${key}\``);
    } else {
      await msg.reply(`❌ Ключ не найден: \`${key}\``);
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
