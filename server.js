const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 4173;
const ROOT = __dirname;
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1218168431703097354";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || "";
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || "http://localhost:4173/api/auth/discord/callback";

const sessions = new Map();
const csrfStore = new Map();
const rateLimitStore = new Map();

const db = {
  users: { demo: { id: "demo", username: "ArcadeOwner", avatar: "" } },
  servers: [
    { id: "server-1", name: "ArcadeX Hub", ownerId: "demo", permissions: ["MANAGE_GUILD"], botPresent: true, plan: "ultra" },
    { id: "server-2", name: "ArcadeX Lounge", ownerId: "demo", permissions: ["MANAGE_GUILD"], botPresent: true, plan: "free" }
  ],
  channelsByGuild: {
    "server-1": [
      { id: "ch-1", name: "announcements", type: "text", botPermissions: ["SEND_MESSAGES", "EMBED_LINKS"] },
      { id: "ch-2", name: "events", type: "text", botPermissions: ["SEND_MESSAGES", "EMBED_LINKS"] }
    ],
    "server-2": [
      { id: "ch-3", name: "general", type: "text", botPermissions: ["SEND_MESSAGES", "EMBED_LINKS"] },
      { id: "ch-4", name: "chat", type: "text", botPermissions: ["SEND_MESSAGES"] }
    ]
  },
  welcomeSettings: { "server-1": { enabled: true, background: "", text: "Welcome {user}!", channelId: "ch-1" } },
  musicState: { "server-1": { song: { title: "Believer", duration: 210, requester: "ArcadeUser" }, queue: [], volume: 70, mode247: false, loop: false } },
  moderationLogs: { "server-1": [] },
  automodRules: { "server-1": [] },
  giveaways: { "server-1": [] },
  premiumHistoryByServer: {
    "server-1": [{ date: "2026-02-01", plan: "ultra", status: "Active" }],
    "server-2": [{ date: "2026-02-01", plan: "free", status: "Active" }]
  },
  stats: { "server-1": { commandsToday: 1829, musicPlays: 347, welcomesSent: 76, serverGrowth: 12 } },
  serverSettings: {
    "server-1": {
      prefix: "!",
      djRole: "DJ",
      logsChannel: "#mod-logs",
      features: { music: true, welcome: true, games: true, emoji: true },
      branding: { showArcadeX: false, customFooter: "Official Events", footerIcon: "" }
    },
    "server-2": {
      prefix: "!",
      djRole: "DJ",
      logsChannel: "#mod-logs",
      features: { music: true, welcome: true, games: true, emoji: true },
      branding: { showArcadeX: true, customFooter: "", footerIcon: "" }
    }
  },
  jobs: [],
  embedTemplates: [],
  embedHistory: []
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}
function redirect(res, location) { res.writeHead(302, { Location: location }); res.end(); }
function parseCookies(req) {
  const raw = req.headers.cookie || "";
  return raw.split(";").map((v) => v.trim()).filter(Boolean).reduce((acc, part) => {
    const [k, ...rest] = part.split("=");
    acc[k] = decodeURIComponent(rest.join("="));
    return acc;
  }, {});
}
function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  const prev = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", prev ? [...prev, parts.join("; ")] : [parts.join("; ")]);
}
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) reject(new Error("Payload too large"));
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); } catch { reject(new Error("Invalid JSON")); }
    });
  });
}
function serveStatic(pathname, res) {
  const requestPath = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(requestPath).replace(/^([.][.][/\\])+/, "");
  const filePath = path.join(ROOT, safePath);
  if (!filePath.startsWith(ROOT)) return sendJson(res, 403, { message: "Forbidden" });
  fs.readFile(filePath, (error, buf) => {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME_TYPES[path.extname(filePath)] || "application/octet-stream" });
    res.end(buf);
  });
}
function checkRateLimit(req, res) {
  const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket.remoteAddress || "local";
  const now = Date.now();
  const entry = rateLimitStore.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + 60_000; }
  entry.count += 1;
  rateLimitStore.set(ip, entry);
  if (entry.count > 220) { sendJson(res, 429, { message: "Rate limit exceeded" }); return false; }
  return true;
}
function getSession(req) { const c = parseCookies(req); return sessions.get(c.session_id) || null; }
function requireAuth(req, res) { const s = getSession(req); if (!s) { sendJson(res, 401, { message: "Login required" }); return null; } return s; }
function verifyCsrf(req, res) {
  if (req.method === "GET") return true;
  const c = parseCookies(req);
  const expected = csrfStore.get(c.csrf_id || "");
  if (!expected || req.headers["x-csrf-token"] !== expected) { sendJson(res, 403, { message: "CSRF check failed" }); return false; }
  return true;
}
function ensureDemoSession(req, res) {
  const current = getSession(req);
  if (current) return current;
  const sid = crypto.randomBytes(12).toString("hex");
  const session = { sid, userId: "demo", serverIds: ["server-1", "server-2"], expiresAt: Date.now() + 86400000 };
  sessions.set(sid, session);
  setCookie(res, "session_id", sid, { httpOnly: true, path: "/", maxAge: 86400, sameSite: "Lax" });
  return session;
}
function ensureServerAccess(session, serverId, res) {
  if (!session.serverIds.includes(serverId)) { sendJson(res, 403, { message: "No access to server" }); return false; }
  return true;
}
function replaceVariables(text, session, serverName) {
  return String(text || "")
    .replaceAll("{user}", db.users[session.userId].username)
    .replaceAll("{server}", serverName)
    .replaceAll("{count}", "1000")
    .replaceAll("{date}", new Date().toISOString().slice(0, 10));
}
function getServer(serverId) { return db.servers.find((s) => s.id === serverId); }
function getPlan(serverId) { return getServer(serverId)?.plan || "free"; }
function isPremium(serverId) { return ["pro", "ultra"].includes(getPlan(serverId)); }
function isUltra(serverId) { return getPlan(serverId) === "ultra"; }

function enforceBrandingPolicy(serverId, inputBranding = {}) {
  const settings = db.serverSettings[serverId] || { branding: { showArcadeX: true, customFooter: "", footerIcon: "" } };
  const existing = settings.branding || { showArcadeX: true, customFooter: "", footerIcon: "" };
  const next = {
    showArcadeX: typeof inputBranding.showArcadeX === "boolean" ? inputBranding.showArcadeX : existing.showArcadeX,
    customFooter: String(inputBranding.customFooter ?? existing.customFooter ?? "").trim().slice(0, 60),
    footerIcon: String(inputBranding.footerIcon ?? existing.footerIcon ?? "").trim()
  };

  if (!isPremium(serverId)) next.showArcadeX = true;
  if (!isUltra(serverId)) {
    next.customFooter = "";
    next.footerIcon = "";
  }

  if (/(https?:\/\/|www\.|discord\.gg)/i.test(next.customFooter)) {
    throw new Error("Custom footer cannot contain promo links");
  }

  return next;
}

function applyBranding(embed, serverId) {
  const settings = db.serverSettings[serverId]?.branding || { showArcadeX: true, customFooter: "", footerIcon: "" };
  const branded = { ...embed, footer: { ...(embed.footer || {}) } };

  if (!isPremium(serverId) || settings.showArcadeX) {
    branded.footer = { text: "Powered by ArcadeX", icon_url: "" };
    return branded;
  }

  if (isUltra(serverId) && settings.customFooter) {
    branded.footer = { text: settings.customFooter, icon_url: settings.footerIcon || "" };
    return branded;
  }

  branded.footer = { ...(embed.footer || {}), text: "" };
  return branded;
}

function enforceBrandingOnDowngrade(serverId) {
  const settings = db.serverSettings[serverId] || { branding: { showArcadeX: true, customFooter: "", footerIcon: "" } };
  settings.branding.showArcadeX = true;
  settings.branding.customFooter = "";
  settings.branding.footerIcon = "";
  db.serverSettings[serverId] = settings;
}

function formatEndsIn(isoDate) {
  const ms = new Date(isoDate).getTime() - Date.now();
  if (ms <= 0) return "ended";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function enqueueJob(type, payload, userId) {
  const job = {
    id: crypto.randomUUID(),
    type,
    payload,
    status: "pending",
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    result: null,
    error: null,
    userId
  };
  db.jobs.push(job);
  return job;
}

function validateJobInput(type, payload, session, res) {
  if (!payload || typeof payload !== "object") {
    sendJson(res, 400, { message: "Invalid payload" });
    return null;
  }

  const serverId = String(payload.serverId || payload.guildId || "");
  if (!serverId) {
    sendJson(res, 400, { message: "payload.serverId is required" });
    return null;
  }
  if (!ensureServerAccess(session, serverId, res)) return null;

  if (type === "giveaway") {
    const channel = (db.channelsByGuild[serverId] || []).find((ch) => ch.id === payload.channelId);
    if (!channel || !channel.botPermissions.includes("SEND_MESSAGES") || !channel.botPermissions.includes("EMBED_LINKS")) {
      sendJson(res, 400, { message: "Channel missing bot permissions" });
      return null;
    }
  }

  if (type === "embed") {
    const channel = (db.channelsByGuild[serverId] || []).find((ch) => ch.id === payload.channelId);
    if (!channel) {
      sendJson(res, 400, { message: "Invalid channel for selected server" });
      return null;
    }
  }

  return serverId;
}

function applyJobEffect(job, output = {}) {
  const body = job.payload || {};
  const sid = String(body.serverId || body.guildId || "");

  if (job.type === "welcome_save") {
    db.welcomeSettings[sid] = {
      enabled: !!body.enabled,
      background: String(body.background || ""),
      text: String(body.text || "Welcome {user}!"),
      channelId: String(body.channelId || "")
    };
  }

  if (job.type === "moderation") {
    db.moderationLogs[sid] = db.moderationLogs[sid] || [];
    db.moderationLogs[sid].unshift({
      time: new Date().toISOString(),
      action: String(body.action || "kick"),
      userId: String(body.userId || ""),
      reason: String(body.reason || "")
    });
  }

  if (job.type === "automod_save") {
    const rule = {
      id: crypto.randomBytes(5).toString("hex"),
      type: String(body.type || "bad_words"),
      action: String(body.action || "delete"),
      threshold: Number(body.threshold || 1),
      enabled: !!body.enabled,
      priority: Number(body.priority || 1)
    };
    db.automodRules[sid] = db.automodRules[sid] || [];
    db.automodRules[sid].push(rule);
    db.automodRules[sid].sort((a, b) => a.priority - b.priority);
  }

  if (job.type === "music_control") {
    const state = db.musicState[sid] || { song: { title: "None", duration: 0, requester: "-" }, queue: [], volume: 70, mode247: false, loop: false };
    state.volume = Math.min(100, Math.max(0, Number(body.volume || state.volume)));
    state.mode247 = Boolean(body.mode247) && isPremium(sid);
    db.musicState[sid] = state;
  }

  if (job.type === "giveaway_create") {
    const explicitEndsAt = body.endsAt ? new Date(body.endsAt).toISOString() : null;
    const durationEndsAt = new Date(Date.now() + (Number(body.durationMinutes || 60) * 60_000)).toISOString();
    const endsAt = explicitEndsAt || durationEndsAt;
    const branding = enforceBrandingPolicy(sid, {});
    const entry = {
      id: crypto.randomUUID(),
      serverId: sid,
      channelId: String(body.channelId),
      prize: String(body.prize || "Prize").slice(0, 120),
      winners: Math.max(1, Number(body.winners || 1)),
      endsAt,
      requirements: {
        roleId: body.requirements?.roleId || null,
        minAccountAge: Math.max(0, Number(body.requirements?.minAccountAge || 0)),
        minJoinAge: Math.max(0, Number(body.requirements?.minJoinAge || 0))
      },
      mode: "auto",
      embed: null,
      branding: { showArcadeX: branding.showArcadeX },
      active: true,
      footerPreview: branding.showArcadeX ? "ArcadeX • Discord Automation" : (branding.customFooter || "")
    };
    db.giveaways[sid] = db.giveaways[sid] || [];
    db.giveaways[sid].unshift(entry);
  }

  if (job.type === "giveaway_action") {
    const list = db.giveaways[sid] || [];
    const idx = list.findIndex((g) => g.id === body.giveawayId);
    if (idx >= 0) {
      const action = String(body.action || "");
      if (action === "end") list[idx].active = false;
      if (action === "delete") list.splice(idx, 1);
      if (action === "reroll") list[idx].lastRerolledAt = new Date().toISOString();
      if (action === "duplicate") {
        const copy = { ...list[idx], id: crypto.randomUUID(), active: true, endsAt: new Date(Date.now() + 3600000).toISOString() };
        list.unshift(copy);
      }
    }
  }

  if (job.type === "premium_checkout") {
    const plan = ["pro", "ultra", "free"].includes(body.plan) ? body.plan : "free";
    const s = getServer(sid);
    if (s) {
      s.plan = plan;
      db.premiumHistoryByServer[sid] = db.premiumHistoryByServer[sid] || [];
      db.premiumHistoryByServer[sid].unshift({ date: new Date().toISOString().slice(0, 10), plan, status: "Pending" });
      if (plan === "free") enforceBrandingOnDowngrade(sid);
    }
  }

  if (job.type === "premium_cancel") {
    const s = getServer(sid);
    if (s) {
      s.plan = "free";
      db.premiumHistoryByServer[sid] = db.premiumHistoryByServer[sid] || [];
      db.premiumHistoryByServer[sid].unshift({ date: new Date().toISOString().slice(0, 10), plan: "free", status: "Canceled" });
      enforceBrandingOnDowngrade(sid);
    }
  }

  if (job.type === "server_settings") {
    const branding = enforceBrandingPolicy(sid, {});
    db.serverSettings[sid] = {
      prefix: String(body.prefix || "!").slice(0, 5),
      djRole: String(body.djRole || "DJ"),
      logsChannel: String(body.logsChannel || "#mod-logs"),
      features: {
        music: Boolean(body.features?.music),
        welcome: Boolean(body.features?.welcome),
        games: Boolean(body.features?.games),
        emoji: Boolean(body.features?.emoji)
      },
      branding
    };
  }

  if (job.type === "embed_send") {
    const guildId = sid;
    const channelId = String(body.channelId || "");
    const channel = (db.channelsByGuild[guildId] || []).find((ch) => ch.id === channelId);
    if (channel) {
      const embed = applyBranding(body.embed || {}, guildId);
      db.embedHistory.unshift({ id: crypto.randomBytes(6).toString("hex"), guildName: getServer(guildId)?.name || "Server", channelName: channel.name, title: String(embed.title || ""), sentBy: db.users[job.userId]?.username || "Worker", sentAt: new Date().toISOString() });
      db.embedHistory = db.embedHistory.slice(0, 10);
    }
  }

  if (job.type === "embed_template") {
    if (body.embed && typeof body.embed === "object") {
      db.embedTemplates.unshift({ id: crypto.randomBytes(6).toString("hex"), name: String(body.name || "Template").slice(0, 80), embed: body.embed, ownerId: job.userId, createdAt: new Date().toISOString() });
    }
  }

  return output;
}

const server = http.createServer(async (req, res) => {
  try {
    if (!checkRateLimit(req, res)) return;
    const parsed = new URL(req.url, `http://${req.headers.host || `localhost:${PORT}`}`);
    const { pathname, searchParams } = parsed;

    if (pathname === "/api/security/csrf" && req.method === "GET") {
      const csrfId = crypto.randomBytes(12).toString("hex");
      const csrfToken = crypto.randomBytes(24).toString("hex");
      csrfStore.set(csrfId, csrfToken);
      setCookie(res, "csrf_id", csrfId, { httpOnly: true, path: "/", maxAge: 3600, sameSite: "Lax" });
      sendJson(res, 200, { csrfToken });
      return;
    }

    if (req.method !== "GET" && !verifyCsrf(req, res)) return;

    if (pathname === "/api/auth/discord/start" && req.method === "GET") {
      const state = crypto.randomBytes(16).toString("hex");
      setCookie(res, "oauth_state", state, { httpOnly: true, path: "/", maxAge: 600, sameSite: "Lax" });
      const authUrl = new URL("https://discord.com/oauth2/authorize");
      authUrl.searchParams.set("client_id", DISCORD_CLIENT_ID);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("redirect_uri", DISCORD_REDIRECT_URI);
      authUrl.searchParams.set("scope", "identify guilds");
      authUrl.searchParams.set("state", state);
      redirect(res, authUrl.toString());
      return;
    }

    if (pathname === "/api/auth/me" && req.method === "GET") {
      const session = requireAuth(req, res);
      if (!session) return;
      const user = db.users[session.userId];
      const servers = db.servers.filter((s) => session.serverIds.includes(s.id)).map((s) => ({
        id: s.id,
        name: s.name,
        permissions: s.permissions,
        manageGuild: s.permissions.includes("MANAGE_GUILD"),
        botPresent: !!s.botPresent,
        plan: s.plan,
        isPremium: isPremium(s.id),
        branding: db.serverSettings[s.id]?.branding || { showArcadeX: true }
      }));
      sendJson(res, 200, { user: { id: user.id, username: user.username, avatar: user.avatar }, servers });
      return;
    }

    if (pathname === "/api/auth/logout" && req.method === "POST") {
      const c = parseCookies(req);
      sessions.delete(c.session_id || "");
      setCookie(res, "session_id", "", { httpOnly: true, path: "/", maxAge: 0, sameSite: "Lax" });
      sendJson(res, 200, { ok: true });
      return;
    }


    if (pathname === "/api/jobs/create" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const type = String(body.type || "").trim();
      const payload = body.payload || {};
      const serverId = validateJobInput(type, payload, session, res);
      if (!serverId) return;

      if (type === "giveaway") {
        const srv = getServer(serverId);
        if (!srv?.botPresent || !srv.permissions.includes("MANAGE_GUILD")) return sendJson(res, 400, { message: "Server is not eligible for giveaway setup" });
      }
      if (type === "premium" && !["pro", "ultra", "free"].includes(String(payload.plan || ""))) {
        return sendJson(res, 400, { message: "Invalid premium plan" });
      }

      const map = {
        embed: "embed_send",
        giveaway: "giveaway_create",
        moderation: "moderation",
        music: "music_control",
        welcome: "welcome_save",
        automod: "automod_save",
        premium: "premium_checkout",
        settings: "server_settings"
      };
      const mappedType = map[type];
      if (!mappedType) return sendJson(res, 400, { message: "Unsupported job type" });

      const job = enqueueJob(mappedType, payload, session.userId);
      sendJson(res, 200, { jobId: job.id, status: job.status });
      return;
    }

    if (pathname === "/api/jobs/next" && req.method === "GET") {
      const pending = db.jobs.find((j) => j.status === "pending");
      if (!pending) return sendJson(res, 200, { job: null });
      pending.status = "processing";
      pending.startedAt = new Date().toISOString();
      sendJson(res, 200, { job: pending });
      return;
    }

    if (pathname === "/api/jobs/done" && req.method === "POST") {
      const body = await parseBody(req);
      const jobId = String(body.jobId || "");
      const result = String(body.result || "failed");
      const job = db.jobs.find((j) => j.id === jobId);
      if (!job) return sendJson(res, 404, { message: "Job not found" });
      if (!["success", "failed"].includes(result)) return sendJson(res, 400, { message: "result must be success or failed" });

      job.status = result === "success" ? "done" : "failed";
      job.result = result;
      job.error = body.error || null;
      job.completedAt = new Date().toISOString();
      if (result === "success") applyJobEffect(job, body.output || {});
      sendJson(res, 200, { ok: true, status: job.status });
      return;
    }

    const jobStatusMatch = pathname.match(/^\/api\/jobs\/status\/([^/]+)$/);
    if (jobStatusMatch && req.method === "GET") {
      const job = db.jobs.find((j) => j.id === jobStatusMatch[1]);
      if (!job) return sendJson(res, 404, { message: "Job not found" });
      sendJson(res, 200, { status: job.status, result: job.result, error: job.error, createdAt: job.createdAt, completedAt: job.completedAt });
      return;
    }

    const serverChannelsMatch = pathname.match(/^\/api\/servers\/([^/]+)\/channels$/);
    if (serverChannelsMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      const serverId = serverChannelsMatch[1];
      if (!ensureServerAccess(session, serverId, res)) return;
      const channels = (db.channelsByGuild[serverId] || []).filter((c) => c.type === "text"
        && c.botPermissions.includes("SEND_MESSAGES")
        && c.botPermissions.includes("EMBED_LINKS"));
      sendJson(res, 200, { channels });
      return;
    }

    const welcomeSaveMatch = pathname.match(/^\/api\/welcome\/save\/([^/]+)$/);
    if (welcomeSaveMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      const serverId = welcomeSaveMatch[1];
      if (!ensureServerAccess(session, serverId, res)) return;
      sendJson(res, 200, db.welcomeSettings[serverId] || { enabled: false, background: "", text: "", channelId: "" });
      return;
    }
    if (welcomeSaveMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const serverId = welcomeSaveMatch[1];
      if (!ensureServerAccess(session, serverId, res)) return;
      const body = await parseBody(req);
      const job = enqueueJob("welcome_save", { ...body, serverId }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }
    const welcomeTestMatch = pathname.match(/^\/api\/welcome\/test\/([^/]+)$/);
    if (welcomeTestMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const serverId = welcomeTestMatch[1];
      if (!ensureServerAccess(session, serverId, res)) return;
      const serverName = getServer(serverId)?.name || "Server";
      const cfg = db.welcomeSettings[serverId] || { text: "Welcome {user}!" };
      const message = replaceVariables(cfg.text, session, serverName);
      const embed = applyBranding({ title: "Welcome", description: message, footer: {} }, serverId);
      sendJson(res, 200, { ok: true, message, embed });
      return;
    }

    const musicStateMatch = pathname.match(/^\/api\/music\/state\/([^/]+)$/);
    if (musicStateMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      const sid = musicStateMatch[1];
      if (!ensureServerAccess(session, sid, res)) return;
      sendJson(res, 200, db.musicState[sid] || { song: { title: "None", duration: 0, requester: "-" }, queue: [], volume: 70, mode247: false, loop: false });
      return;
    }
    const musicControlMatch = pathname.match(/^\/api\/music\/control\/([^/]+)$/);
    if (musicControlMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const sid = musicControlMatch[1];
      if (!ensureServerAccess(session, sid, res)) return;
      const body = await parseBody(req);
      const job = enqueueJob("music_control", { ...body, serverId: sid }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    if (pathname === "/api/moderation/action" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      if (!ensureServerAccess(session, String(body.serverId || ""), res)) return;
      const job = enqueueJob("moderation", body, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }
    const modLogsMatch = pathname.match(/^\/api\/moderation\/logs\/([^/]+)$/);
    if (modLogsMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      if (!ensureServerAccess(session, modLogsMatch[1], res)) return;
      sendJson(res, 200, { logs: db.moderationLogs[modLogsMatch[1]] || [] });
      return;
    }

    const automodMatch = pathname.match(/^\/api\/automod\/rules\/([^/]+)$/);
    if (automodMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      if (!ensureServerAccess(session, automodMatch[1], res)) return;
      sendJson(res, 200, { rules: db.automodRules[automodMatch[1]] || [] });
      return;
    }
    if (automodMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      if (!ensureServerAccess(session, automodMatch[1], res)) return;
      const body = await parseBody(req);
      const job = enqueueJob("automod_save", { ...body, serverId: automodMatch[1] }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    const createGiveawayPath = ["/api/giveaways/create", "/api/giveaways/create-auto", "/api/giveaways/create-custom"];
    if (createGiveawayPath.includes(pathname) && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const sid = String(body.serverId || "");
      if (!ensureServerAccess(session, sid, res)) return;
      const srv = getServer(sid);
      if (!srv?.botPresent || !srv.permissions.includes("MANAGE_GUILD")) return sendJson(res, 400, { message: "Server is not eligible for giveaway setup" });
      const channel = (db.channelsByGuild[sid] || []).find((ch) => ch.id === body.channelId);
      if (!channel || !channel.botPermissions.includes("SEND_MESSAGES") || !channel.botPermissions.includes("EMBED_LINKS")) {
        return sendJson(res, 400, { message: "Channel missing bot permissions" });
      }
      const job = enqueueJob("giveaway_create", { ...body, serverId: sid }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    const giveawayActionMatch = pathname.match(/^\/api\/giveaways\/(end|reroll|duplicate|delete)$/);
    if (giveawayActionMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const sid = String(body.serverId || "");
      if (!ensureServerAccess(session, sid, res)) return;
      const list = db.giveaways[sid] || [];
      const idx = list.findIndex((g) => g.id === body.giveawayId);
      if (idx < 0) return sendJson(res, 404, { message: "Giveaway not found" });
      const action = giveawayActionMatch[1];
      if ((action === "reroll" || action === "duplicate") && !isPremium(sid)) return sendJson(res, 403, { message: "Premium required" });
      const job = enqueueJob("giveaway_action", { ...body, action, serverId: sid }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    const giveawaysMatch = pathname.match(/^\/api\/giveaways\/([^/]+)$/);
    if (giveawaysMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      const sid = giveawaysMatch[1];
      if (!ensureServerAccess(session, sid, res)) return;
      const items = (db.giveaways[sid] || []).map((g) => ({ ...g, endsInHuman: formatEndsIn(g.endsAt) }));
      sendJson(res, 200, { items });
      return;
    }

    if (pathname === "/api/premium/status" && req.method === "GET") {
      const sid = searchParams.get("serverId") || "server-1";
      sendJson(res, 200, { plan: getPlan(sid), expiresAt: getPlan(sid) === "free" ? "N/A" : new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10), history: db.premiumHistoryByServer[sid] || [] });
      return;
    }
    if (pathname === "/api/premium/checkout" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const sid = String(body.serverId || "server-1");
      if (!ensureServerAccess(session, sid, res)) return;
      const plan = ["pro", "ultra", "free"].includes(body.plan) ? body.plan : "free";
      const s = getServer(sid); if (!s) return sendJson(res, 404, { message: "Server not found" });
      const job = enqueueJob("premium_checkout", { serverId: sid, plan }, session.userId);
      sendJson(res, 200, { checkoutUrl: `https://example-payment-provider.test/checkout?plan=${encodeURIComponent(plan)}`, jobId: job.id, status: job.status });
      return;
    }
    if (pathname === "/api/premium/cancel" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const sid = String(body.serverId || "server-1");
      if (!ensureServerAccess(session, sid, res)) return;
      const s = getServer(sid); if (!s) return sendJson(res, 404, { message: "Server not found" });
      const job = enqueueJob("premium_cancel", { serverId: sid }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    const statsMatch = pathname.match(/^\/api\/stats\/([^/]+)$/);
    if (statsMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      if (!ensureServerAccess(session, statsMatch[1], res)) return;
      sendJson(res, 200, db.stats[statsMatch[1]] || { commandsToday: 0, musicPlays: 0, welcomesSent: 0, serverGrowth: 0 });
      return;
    }

    const settingsMatch = pathname.match(/^\/api\/server\/settings\/([^/]+)$/);
    if (settingsMatch && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      const sid = settingsMatch[1];
      if (!ensureServerAccess(session, sid, res)) return;
      sendJson(res, 200, { settings: db.serverSettings[sid] || db.serverSettings["server-1"], plan: getPlan(sid) });
      return;
    }
    if (settingsMatch && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const sid = settingsMatch[1];
      if (!ensureServerAccess(session, sid, res)) return;
      const body = await parseBody(req);
      const job = enqueueJob("server_settings", { ...body, serverId: sid }, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }

    if (pathname === "/api/embed/bootstrap" && req.method === "GET") {
      const session = ensureDemoSession(req, res);
      sendJson(res, 200, {
        guilds: db.servers.filter((g) => session.serverIds.includes(g.id)).map((g) => ({ id: g.id, name: g.name })),
        channelsByGuild: db.channelsByGuild,
        templates: db.embedTemplates.slice(0, 20),
        history: db.embedHistory.slice(0, 10)
      });
      return;
    }
    if (pathname === "/api/embed/templates" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      if (!body.embed || typeof body.embed !== "object") return sendJson(res, 400, { message: "Invalid template payload" });
      const job = enqueueJob("embed_template", body, session.userId);
      sendJson(res, 200, { ok: true, jobId: job.id, status: job.status });
      return;
    }
    if (pathname === "/api/embed/send" && req.method === "POST") {
      const session = requireAuth(req, res); if (!session) return;
      const body = await parseBody(req);
      const guildId = String(body.guildId || "");
      const channelId = String(body.channelId || "");
      if (!guildId || !channelId) return sendJson(res, 400, { message: "guildId and channelId are required" });
      if (!ensureServerAccess(session, guildId, res)) return;
      const channel = (db.channelsByGuild[guildId] || []).find((ch) => ch.id === channelId);
      if (!channel) return sendJson(res, 400, { message: "Invalid channel for selected server" });
      const job = enqueueJob("embed_send", { ...body, serverId: guildId }, session.userId);
      sendJson(res, 200, { ok: true, message: `Embed queued for #${channel.name}`, jobId: job.id, status: job.status });
      return;
    }

    if (req.method === "GET") return serveStatic(pathname, res);
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
  } catch (error) {
    sendJson(res, 500, { message: `Server error: ${error.message}` });
  }
});

server.listen(PORT, () => console.log(`ArcadeX local server running at http://localhost:${PORT}`));
