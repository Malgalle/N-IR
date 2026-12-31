import {
  Client,
  Events,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  EmbedBuilder,
  MessageFlags,
} from "discord.js";

import crypto from "node:crypto";
import http from "node:http";

const CONFIG = {
  keyChannelId: process.env.KEY_CHANNEL_ID || "1578624857753649303",
  rotationIntervalMs: 6 * 60 * 60 * 1000,
  port: Number(process.env.PORT || 3000),
  keyTitle: "🔑 Current access key",
  keyPattern: /VW-[0-9A-F]{4}-[0-9A-F]{4}/,
};

const token = process.env.DISCORD_TOKEN;

const ownerIds = new Set(
  (process.env.OWNER_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

if (!token) {
  console.error("[CONFIG] DISCORD_TOKEN is not set.");
  process.exit(1);
}

if (ownerIds.size === 0) {
  console.error("[CONFIG] OWNER_IDS is empty.");
  process.exit(1);
}

const keys = new Set(["VW-TEST-0001"]);

let currentKey = null;
let lastKeyMessageId = null;
let rotationTimer = null;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
  ],
});

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Check whether the bot is responding"),

  new SlashCommandBuilder()
    .setName("hello")
    .setDescription("Say hello to a user")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("User to greet")
        .setRequired(false),
    ),

  new SlashCommandBuilder()
    .setName("redeem")
    .setDescription("Validate an access key")
    .addStringOption((option) =>
      option
        .setName("key")
        .setDescription("Your access key")
        .setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName("keys")
    .setDescription("List active access keys"),

  new SlashCommandBuilder()
    .setName("keygen")
    .setDescription("Generate a new access key"),

  new SlashCommandBuilder()
    .setName("keydel")
    .setDescription("Delete an access key")
    .addStringOption((option) =>
      option
        .setName("key")
        .setDescription("Key to delete")
        .setRequired(true),
    ),
].map((command) => command.toJSON());

function isOwner(userId) {
  return ownerIds.has(userId);
}

function generateKey() {
  const first = crypto.randomBytes(2)
    .toString("hex")
    .toUpperCase();

  const second = crypto.randomBytes(2)
    .toString("hex")
    .toUpperCase();

  return `VW-${first}-${second}`;
}

function makeEmbed(
  title,
  description,
  color = 0x5865f2,
) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setFooter({
      text: "VW Access • Key Management",
    })
    .setTimestamp();
}

async function getKeyChannel() {
  if (!CONFIG.keyChannelId) return null;

  const channel = await client.channels.fetch(
    CONFIG.keyChannelId,
  );

  return channel?.isTextBased() && "send" in channel
    ? channel
    : null;
}

async function deleteCurrentKeyMessage() {
  if (!lastKeyMessageId) return;

  try {
    const channel = await getKeyChannel();

    if (channel && "messages" in channel) {
      const message = await channel.messages
        .fetch(lastKeyMessageId)
        .catch(() => null);

      if (message) {
        await message.delete().catch((error) => {
          console.error(
            "[KEY] Could not delete old key message:",
            error.message,
          );
        });
      }
    }
  } catch (error) {
    console.error(
      "[KEY] Message cleanup failed:",
      error.message,
    );
  } finally {
    lastKeyMessageId = null;
  }
}

function scheduleNextRotation(delayMs) {
  if (rotationTimer) {
    clearTimeout(rotationTimer);
  }

  rotationTimer = setTimeout(() => {
    rotateKey().catch((error) =>
      console.error("[ROTATION] Failed:", error),
    );
  }, Math.max(1000, delayMs));

  rotationTimer.unref?.();
}

async function rotateKey() {
  await deleteCurrentKeyMessage();

  keys.clear();

  const key = generateKey();

  keys.add(key);
  currentKey = key;

  try {
    const channel = await getKeyChannel();

    if (channel) {
      const message = await channel.send({
        embeds: [
          makeEmbed(
            CONFIG.keyTitle,
            `Your new access key:\n\`\`\`${key}\`\`\`\nThis key expires in **6 hours**.`,
            0x2ecc71,
          ),
        ],
      });

      lastKeyMessageId = message.id;

      console.log(
        `[ROTATION] New key posted. Message ID: ${message.id}`,
      );
    } else {
      console.warn(
        "[ROTATION] Key channel is unavailable.",
      );
    }
  } catch (error) {
    console.error(
      "[ROTATION] Could not post key:",
      error.message,
    );
  }

  scheduleNextRotation(
    CONFIG.rotationIntervalMs,
  );
}

function planRestore(entries, now) {
  const sorted = [...entries].sort(
    (a, b) => b.createdTimestamp - a.createdTimestamp,
  );

  const latest = sorted[0];

  if (
    latest &&
    now < latest.createdTimestamp + CONFIG.rotationIntervalMs
  ) {
    return {
      keep: latest,
      remove: sorted.slice(1),
    };
  }

  return {
    keep: null,
    remove: sorted,
  };
}

async function restoreOrRotate() {
  try {
    const channel = await getKeyChannel();

    if (channel && "messages" in channel) {
      const messages = await channel.messages.fetch({
        limit: 100,
      });

      const entries = [];

      for (const message of messages.values()) {
        const embed = message.embeds[0];

        if (
          message.author.id !== client.user.id ||
          !embed ||
          embed.title !== CONFIG.keyTitle
        ) {
          continue;
        }

        const match = CONFIG.keyPattern.exec(
          embed.description || "",
        );

        if (match) {
          entries.push({
            message,
            createdTimestamp: message.createdTimestamp,
            key: match[0],
          });
        }
      }

      const plan = planRestore(
        entries,
        Date.now(),
      );

      for (const entry of plan.remove) {
        await entry.message.delete().catch((error) => {
          console.error(
            "[RESTORE] Could not remove stale message:",
            error.message,
          );
        });
      }

      if (plan.keep) {
        keys.clear();

        keys.add(plan.keep.key);

        currentKey = plan.keep.key;
        lastKeyMessageId = plan.keep.message.id;

        const remaining =
          plan.keep.createdTimestamp +
          CONFIG.rotationIntervalMs -
          Date.now();

        scheduleNextRotation(remaining);

        console.log(
          `[RESTORE] Existing key restored; rotation in ${Math.ceil(
            remaining / 60000,
          )} minutes.`,
        );

        return;
      }
    }
  } catch (error) {
    console.error(
      "[RESTORE] Could not restore key:",
      error.message,
    );
  }

  await rotateKey();
}

async function registerCommands(applicationId) {
  const rest = new REST({
    version: "10",
  }).setToken(token);

  await rest.put(
    Routes.applicationCommands(applicationId),
    {
      body: commands,
    },
  );

  console.log(
    "[COMMANDS] Global slash commands registered.",
  );
}

async function handleInteraction(interaction) {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;

  try {
    if (commandName === "ping") {
      const latency = Math.round(client.ws.ping);

      await interaction.reply({
        embeds: [
          makeEmbed(
            "🏓 Pong!",
            `Gateway latency: **${latency} ms**`,
            0x2ecc71,
          ),
        ],
      });

      return;
    }

    if (commandName === "hello") {
      const user =
        interaction.options.getUser("user") ||
        interaction.user;

      await interaction.reply({
        embeds: [
          makeEmbed(
            "👋 Hello!",
            `Welcome, **${user.username}**!`,
          ),
        ],
      });

      return;
    }

    if (commandName === "redeem") {
      const key = interaction.options
        .getString("key", true)
        .trim()
        .toUpperCase();

      const valid = keys.has(key);

      await interaction.reply({
        embeds: [
          makeEmbed(
            valid
              ? "✅ Key accepted"
              : "❌ Invalid key",

            valid
              ? "Your access key is valid."
              : "This key was not found or has expired.",

            valid
              ? 0x2ecc71
              : 0xe74c3c,
          ),
        ],

        flags: valid
          ? undefined
          : MessageFlags.Ephemeral,
      });

      return;
    }

    if (
      ["keys", "keygen", "keydel"].includes(commandName)
    ) {
      if (!isOwner(interaction.user.id)) {
        await interaction.reply({
          content:
            "⛔ You are not authorized to use this command.",

          flags: MessageFlags.Ephemeral,
        });

        return;
      }
    }

    if (commandName === "keys") {
      const list = [...keys];

      const description = list.length
        ? list
            .map(
              (key, index) =>
                `**${index + 1}.** \`${key}\``,
            )
            .join("\n")
        : "There are no active keys.";

      await interaction.reply({
        embeds: [
          makeEmbed(
            "🔐 Active keys",
            description,
          ),
        ],

        flags: MessageFlags.Ephemeral,
      });

      return;
    }

    if (commandName === "keygen") {
      const key = generateKey();

      keys.add(key);

      await interaction.reply({
        embeds: [
          makeEmbed(
            "🔑 Key generated",
            `New key:\n\`\`\`${key}\`\`\``,
            0x2ecc71,
          ),
        ],

        flags: MessageFlags.Ephemeral,
      });

      return;
    }

    if (commandName === "keydel") {
      const key = interaction.options
        .getString("key", true)
        .trim()
        .toUpperCase();

      if (!keys.delete(key)) {
        await interaction.reply({
          content: `❌ Key \`${key}\` was not found.`,

          flags: MessageFlags.Ephemeral,
        });

        return;
      }

      if (key === currentKey) {
        await deleteCurrentKeyMessage();

        currentKey = null;
      }

      await interaction.reply({
        embeds: [
          makeEmbed(
            "🗑️ Key deleted",
            `The key \`${key}\` has been removed.`,
            0xe67e22,
          ),
        ],

        flags: MessageFlags.Ephemeral,
      });
    }
  } catch (error) {
    console.error(
      `[COMMAND:${commandName}]`,
      error,
    );

    const payload = {
      content:
        "⚠️ Something went wrong while processing that command.",

      flags: MessageFlags.Ephemeral,
    };

    if (
      interaction.replied ||
      interaction.deferred
    ) {
      await interaction.followUp(payload).catch(() => {});
    } else {
      await interaction.reply(payload).catch(() => {});
    }
  }
}

client.once(
  Events.ClientReady,
  async (readyClient) => {
    console.log(
      `[DISCORD] Logged in as ${readyClient.user.tag}`,
    );

    try {
      await registerCommands(readyClient.user.id);
    } catch (error) {
      console.error(
        "[COMMANDS] Registration failed:",
        error,
      );
    }

    await restoreOrRotate();
  },
);

client.on(
  Events.InteractionCreate,
  handleInteraction,
);

const server = http.createServer(
  (request, response) => {
    const url = new URL(
      request.url || "/",
      `http://localhost:${CONFIG.port}`,
    );

    if (
      url.pathname === "/health" ||
      url.pathname === "/"
    ) {
      response.writeHead(200, {
        "Content-Type": "application/json",
      });

      response.end(
        JSON.stringify({
          status: "ok",
          discordReady: client.isReady(),
          uptimeSeconds: Math.floor(
            process.uptime(),
          ),
        }),
      );

      return;
    }

    if (url.pathname === "/check") {
      const key = (
        url.searchParams.get("key") || ""
      )
        .trim()
        .toUpperCase();

      response.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });

      response.end(
        JSON.stringify({
          valid: keys.has(key),
        }),
      );

      return;
    }

    response.writeHead(404, {
      "Content-Type": "application/json",
    });

    response.end(
      JSON.stringify({
        error: "Not found",
      }),
    );
  },
);

server.listen(
  CONFIG.port,
  "0.0.0.0",
  () => {
    console.log(
      `[HTTP] Health server listening on port ${CONFIG.port}`,
    );
  },
);

async function shutdown(signal) {
  console.log(
    `[SHUTDOWN] Received ${signal}; closing services...`,
  );

  if (rotationTimer) {
    clearTimeout(rotationTimer);
  }

  server.close();

  client.destroy();

  process.exit(0);
}

process.once(
  "SIGINT",
  () => shutdown("SIGINT"),
);

process.once(
  "SIGTERM",
  () => shutdown("SIGTERM"),
);

client.login(token).catch((error) => {
  console.error(
    "[DISCORD] Login failed:",
    error,
  );

  process.exit(1);
});
