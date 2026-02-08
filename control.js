const API_BASE_URL = "http://localhost:4173";
const page = document.body.dataset.page || "";
const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

let csrfToken = "";
let serverId = "server-1";
let myServers = [];
let selectedServerMeta = null;

function toast(msg, typeOrError = "success") {
  const t = document.getElementById("toast");
  if (!t) return;
  const type = typeof typeOrError === "boolean" ? (typeOrError ? "error" : "success") : typeOrError;
  const icon = type === "error" ? "✖" : type === "loading" ? "⏳" : "✔";
  t.textContent = `${icon} ${msg}`;
  t.classList.add("show");
  t.classList.remove("error", "success", "loading");
  t.classList.add(type);
  const timeout = type === "loading" ? 1400 : 2400;
  setTimeout(() => t.classList.remove("show"), timeout);
}

function setButtonLoading(button, loading, label = "Processing...") {
  if (!button) return;
  if (loading) {
    if (!button.dataset.defaultLabel) button.dataset.defaultLabel = button.textContent;
    button.disabled = true;
    button.textContent = label;
    button.classList.add("is-loading");
    return;
  }
  button.disabled = false;
  button.classList.remove("is-loading");
  if (button.dataset.defaultLabel) button.textContent = button.dataset.defaultLabel;
}

async function waitForJob(jobId, { button = null, loadingLabel = "Waiting for editor…", successMessage = "Success", failureMessage = "Failed" } = {}) {
  if (!jobId) return;
  setButtonLoading(button, true, loadingLabel);
  toast(loadingLabel, "loading");
  const started = Date.now();
  try {
    while (Date.now() - started < 120000) {
      const state = await api(`/api/jobs/status/${jobId}`);
      if (state.status === "done") {
        toast(successMessage, "success");
        return state;
      }
      if (state.status === "failed") {
        throw new Error(state.error || failureMessage);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Job timeout. Please try again.");
  } finally {
    setButtonLoading(button, false);
  }
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if ((options.method || "GET") !== "GET") headers["x-csrf-token"] = csrfToken;
  const res = await fetch(`${API_BASE_URL}${path}`, { credentials: "include", ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Request failed");
  return data;
}

function isPremiumServer(server) {
  return ["pro", "ultra"].includes(server?.plan || "free");
}


async function initBase() {
  const csrf = await api("/api/security/csrf");
  csrfToken = csrf.csrfToken || "";
  const me = await api("/api/auth/me");
  const select = document.getElementById("serverSelect");
  myServers = Array.isArray(me.servers) ? me.servers : [];

  if (page === "giveaways") {
    myServers = myServers.filter((s) => s.manageGuild && s.botPresent);
  }

  if (select && myServers.length) {
    select.innerHTML = "";
    myServers.forEach((s) => {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = `${s.name} (${(s.plan || "free").toUpperCase()})`;
      select.appendChild(o);
    });
    serverId = select.value;
    selectedServerMeta = myServers.find((s) => s.id === serverId) || null;
    select.addEventListener("change", () => {
      serverId = select.value;
      selectedServerMeta = myServers.find((s) => s.id === serverId) || null;
      boot().catch((e) => {
  if ((e.message || "").toLowerCase().includes("login required")) {
    renderLoginRequiredState();
    return;
  }
  toast(e.message, true);
});
    });
  }
}


function renderLoginRequiredState() {
  const main = document.querySelector("main");
  if (!main) return;
  main.innerHTML = `
    <section class="premium-card auth-required-card">
      <h1>Login required</h1>
      <p class="subtitle">You must login to access this tab.</p>
      <div class="cta-row">
        <button id="authRequiredLogin" class="btn btn-primary" type="button">Login with Discord</button>
      </div>
    </section>
  `;
  document.getElementById("authRequiredLogin")?.addEventListener("click", () => {
    window.location.href = `${API_BASE_URL}/api/auth/discord/start`;
  });
}

function setupAuthButtons() {
  document.getElementById("discordLogin")?.addEventListener("click", () => {
    window.location.href = `${API_BASE_URL}/api/auth/discord/start`;
  });
  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
      toast("Logged out");
    } catch (e) {
      toast(e.message, true);
    }
  });
}

async function bootWelcome() {
  const cfg = await api(`/api/welcome/save/${serverId}`);
  document.getElementById("welcomeEnabled").checked = !!cfg.enabled;
  document.getElementById("welcomeBackground").value = cfg.background || "";
  document.getElementById("welcomeChannel").value = cfg.channelId || "";
  document.getElementById("welcomeTemplate").value = cfg.text || "";
  renderWelcomePreview();

  document.getElementById("saveWelcome").onclick = async () => {
    try {
      const response = await api(`/api/welcome/save/${serverId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: document.getElementById("welcomeEnabled").checked,
          background: document.getElementById("welcomeBackground").value,
          text: document.getElementById("welcomeTemplate").value,
          channelId: document.getElementById("welcomeChannel").value
        })
      });
      await waitForJob(response.jobId, {
        button: document.getElementById("saveWelcome"),
        loadingLabel: "Saving welcome settings...",
        successMessage: "Welcome settings saved",
        failureMessage: "Welcome settings failed"
      });
      renderWelcomePreview();
    } catch (e) {
      toast(e.message, true);
    }
  };

  document.getElementById("testWelcome").onclick = async () => {
    try {
      const data = await api(`/api/welcome/test/${serverId}`, { method: "POST" });
      toast(data.message || "Welcome test sent");
    } catch (e) {
      toast(e.message, true);
    }
  };

  document.getElementById("welcomeTemplate").oninput = renderWelcomePreview;
}

function renderWelcomePreview() {
  const preview = document.getElementById("welcomePreview");
  if (!preview) return;
  const template = document.getElementById("welcomeTemplate").value;
  preview.textContent = template
    .replaceAll("{user}", "ArcadeUser")
    .replaceAll("{server}", "ArcadeX Hub")
    .replaceAll("{count}", "1024")
    .replaceAll("{date}", new Date().toISOString().slice(0, 10));
}

async function bootMusic() {
  const data = await api(`/api/music/state/${serverId}`);
  renderMusic(data);
  document.getElementById("musicVolume").oninput = (e) => {
    document.getElementById("volumeValue").textContent = e.target.value;
  };
  ["playpause", "skip", "stop", "loop", "shuffle"].forEach((action) => {
    const id = `music${action.charAt(0).toUpperCase()}${action.slice(1)}`;
    document.getElementById(id)?.addEventListener("click", () => postMusic(action));
  });
}

async function postMusic(action) {
  try {
    const response = await api(`/api/music/control/${serverId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action,
        volume: Number(document.getElementById("musicVolume").value || 70),
        mode247: document.getElementById("music247").checked
      })
    });
    await waitForJob(response.jobId, {
      button: document.getElementById(`music${action.charAt(0).toUpperCase()}${action.slice(1)}`),
      loadingLabel: `Applying ${action}...`,
      successMessage: `Music ${action} done`,
      failureMessage: `Music ${action} failed`
    });
    const data = await api(`/api/music/state/${serverId}`);
    renderMusic(data);
  } catch (e) {
    toast(e.message, true);
  }
}

function renderMusic(state) {
  document.getElementById("currentSong").textContent = `${state.song.title} (${state.song.duration}s) • ${state.song.requester}`;
  document.getElementById("musicVolume").value = String(state.volume || 70);
  document.getElementById("volumeValue").textContent = String(state.volume || 70);
  document.getElementById("music247").checked = !!state.mode247;
  const list = document.getElementById("queuePreview");
  list.innerHTML = "";
  (state.queue || []).forEach((q) => {
    const li = document.createElement("li");
    li.textContent = `${q.title} • ${q.requester}`;
    list.appendChild(li);
  });
}

async function bootModeration() {
  const logsData = await api(`/api/moderation/logs/${serverId}`);
  renderModLogs(logsData.logs || []);
  document.getElementById("moderationExecute").onclick = async () => {
    try {
      const response = await api("/api/moderation/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serverId,
          userId: document.getElementById("modUserId").value,
          action: document.getElementById("modAction").value,
          duration: Number(document.getElementById("modDuration").value || 0),
          reason: document.getElementById("modReason").value
        })
      });
      await waitForJob(response.jobId, {
        button: document.getElementById("moderationExecute"),
        loadingLabel: "Running moderation action...",
        successMessage: "Moderation action sent",
        failureMessage: "Moderation action failed"
      });
      const next = await api(`/api/moderation/logs/${serverId}`);
      renderModLogs(next.logs || []);
    } catch (e) {
      toast(e.message, true);
    }
  };
}

function renderModLogs(logs) {
  const ul = document.getElementById("moderationLogs");
  ul.innerHTML = "";
  logs.forEach((l) => {
    const li = document.createElement("li");
    li.textContent = `${l.time} • ${l.action} • ${l.userId} • ${l.reason || "No reason"}`;
    ul.appendChild(li);
  });
}

async function bootAutoMod() {
  const data = await api(`/api/automod/rules/${serverId}`);
  renderRules(data.rules || []);

  document.getElementById("saveRule").onclick = async () => {
    try {
      const response = await api(`/api/automod/rules/${serverId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: document.getElementById("ruleType").value,
          action: document.getElementById("ruleAction").value,
          threshold: Number(document.getElementById("ruleThreshold").value || 1),
          enabled: document.getElementById("ruleEnabled").checked,
          priority: Number(document.getElementById("rulePriority").value || 1)
        })
      });
      await waitForJob(response.jobId, {
        button: document.getElementById("saveRule"),
        loadingLabel: "Saving automod rule...",
        successMessage: "Rule saved",
        failureMessage: "Rule save failed"
      });
      const rules = await api(`/api/automod/rules/${serverId}`);
      renderRules(rules.rules || []);
    } catch (e) {
      toast(e.message, true);
    }
  };

  document.getElementById("testRule").onclick = () => toast("Rule test simulated");
}

function renderRules(rules) {
  const ul = document.getElementById("automodRules");
  ul.innerHTML = "";
  rules.forEach((r) => {
    const li = document.createElement("li");
    li.textContent = `${r.priority}. ${r.type} -> ${r.action} (${r.threshold}) ${r.enabled ? "ON" : "OFF"}`;
    ul.appendChild(li);
  });
}

function updateEndModeUi() {
  const mode = document.getElementById("giveEndMode")?.value || "duration";
  document.getElementById("durationWrap")?.classList.toggle("hidden", mode !== "duration");
  document.getElementById("exactWrap")?.classList.toggle("hidden", mode !== "exact");
}


function wireSteppers() {
  document.querySelectorAll(".step-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.dataset.target;
      const step = Number(btn.dataset.step || 1);
      const input = document.getElementById(targetId);
      if (!input) return;
      const min = Number(input.min || 0);
      const next = Math.max(min, Number(input.value || 0) + step);
      input.value = String(next);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
}

function getExactEndsAtIso() {
  const month = Number(document.getElementById("giveEndMonth").value || 0);
  const day = Number(document.getElementById("giveEndDay").value || 0);
  const year = Number(document.getElementById("giveEndYear").value || 0);
  const time = String(document.getElementById("giveEndTime").value || "").trim();
  const [h, m] = time.split(":").map((x) => Number(x));

  if (!month || !day || !year || Number.isNaN(h) || Number.isNaN(m)) return null;
  const dt = new Date(Date.UTC(year, month - 1, day, h, m, 0));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toISOString();
}

async function loadGiveawayChannels() {
  const data = await api(`/api/servers/${serverId}/channels`);
  const select = document.getElementById("giveChannel");
  if (!select) return;
  select.innerHTML = "";
  (data.channels || []).forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = `#${c.name}`;
    select.appendChild(opt);
  });
}

function renderGiveaways(items) {
  const wrap = document.getElementById("giveawayList");
  if (!wrap) return;
  wrap.innerHTML = "";

  if (!items.length) {
    wrap.innerHTML = '<p class="small-note">No giveaways yet.</p>';
    return;
  }

  items.forEach((g) => {
    const card = document.createElement("article");
    card.className = "module-card";
    const endsIn = g.active ? `Ends in ${g.endsInHuman}` : "Ended";
    card.innerHTML = `
      <h4>${g.prize}</h4>
      <p>Status: <strong>${g.active ? "Active" : "Ended"}</strong></p>
      <p>${endsIn}</p>
      <p>Branding: <strong>${g.branding?.showArcadeX ? "ArcadeX" : "White-label"}</strong></p>
      <div class="cta-row">
        <button class="btn btn-ghost" data-act="end" data-id="${g.id}" ${g.active ? "" : "disabled"}>End</button>
        <button class="btn btn-ghost" data-act="reroll" data-id="${g.id}">Reroll (premium)</button>
        <button class="btn btn-ghost" data-act="duplicate" data-id="${g.id}">Duplicate (premium)</button>
        <button class="btn btn-ghost" data-act="delete" data-id="${g.id}">Delete</button>
      </div>
    `;
    wrap.appendChild(card);
  });

  wrap.querySelectorAll("button[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => giveawayAction(btn.dataset.act, btn.dataset.id));
  });
}

async function giveawayAction(action, giveawayId) {
  try {
    const response = await api(`/api/giveaways/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serverId, giveawayId })
    });
    await waitForJob(response.jobId, {
      loadingLabel: `Running giveaway ${action}...`,
      successMessage: `Giveaway ${action} done`,
      failureMessage: `Giveaway ${action} failed`
    });
    const next = await api(`/api/giveaways/${serverId}`);
    renderGiveaways(next.items || []);
  } catch (e) {
    toast(e.message, true);
  }
}

async function bootGiveaways() {
  if (!myServers.length) {
    document.getElementById("giveawayList").innerHTML = '<p class="small-note">No eligible servers found (need MANAGE_GUILD and bot in server).</p>';
    return;
  }

  wireSteppers();
  updateEndModeUi();
  document.getElementById("giveEndMode").onchange = updateEndModeUi;
  selectedServerMeta = myServers.find((s) => s.id === serverId) || null;
  await loadGiveawayChannels();

  const current = await api(`/api/giveaways/${serverId}`);
  renderGiveaways(current.items || []);

  document.getElementById("createGiveaway").onclick = async () => {
    try {
      const endMode = document.getElementById("giveEndMode").value;
      const endsAt = endMode === "exact" ? getExactEndsAtIso() : null;
      if (endMode === "exact" && !endsAt) throw new Error("Please enter a valid exact end date/time");

      const payload = {
        serverId,
        channelId: document.getElementById("giveChannel").value,
        prize: document.getElementById("givePrize").value,
        winners: Number(document.getElementById("giveWinners").value || 1),
        durationMinutes: endMode === "duration" ? Number(document.getElementById("giveDurationPreset").value || 60) : undefined,
        endsAt,
        requirements: {
          roleId: document.getElementById("giveRole").value || null,
          minAccountAge: Number(document.getElementById("giveMinAccountAge").value || 0),
          minJoinAge: Number(document.getElementById("giveMinJoinAge").value || 0)
        }
      };

      const response = await api("/api/giveaways/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      await waitForJob(response.jobId, {
        button: document.getElementById("createGiveaway"),
        loadingLabel: "Creating giveaway...",
        successMessage: "Giveaway created",
        failureMessage: "Giveaway creation failed"
      });
      const next = await api(`/api/giveaways/${serverId}`);
      renderGiveaways(next.items || []);
    } catch (e) {
      toast(e.message, true);
    }
  };
}

async function bootPremium() {
  const status = await api(`/api/premium/status?serverId=${encodeURIComponent(serverId)}`);
  renderPremium(status);
  document.querySelectorAll("button[data-plan]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        const response = await api("/api/premium/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan: btn.dataset.plan, serverId })
        });
        await waitForJob(response.jobId, {
          button: btn,
          loadingLabel: "Starting checkout...",
          successMessage: "Checkout initialized",
          failureMessage: "Checkout failed"
        });
        renderPremium(await api(`/api/premium/status?serverId=${encodeURIComponent(serverId)}`));
      } catch (e) {
        toast(e.message, true);
      }
    };
  });
  document.getElementById("cancelPremium")?.addEventListener("click", async () => {
    try {
      const response = await api("/api/premium/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serverId }) });
      await waitForJob(response.jobId, {
        button: document.getElementById("cancelPremium"),
        loadingLabel: "Canceling premium...",
        successMessage: "Premium canceled",
        failureMessage: "Cancel failed"
      });
      renderPremium(await api(`/api/premium/status?serverId=${encodeURIComponent(serverId)}`));
    } catch (e) {
      toast(e.message, true);
    }
  });
}

function renderPremium(status) {
  document.getElementById("premiumStatus").textContent = `Plan: ${status.plan} • Expires: ${status.expiresAt}`;
  const list = document.getElementById("paymentHistory");
  if (list) {
    list.innerHTML = "";
    (status.history || []).forEach((h) => {
      const li = document.createElement("li");
      li.textContent = `${h.date} • ${h.plan} • ${h.status}`;
      list.appendChild(li);
    });
  }

  const brandingLink = document.getElementById("brandingSettingsLink");
  if (brandingLink) {
    const premium = ["pro", "ultra"].includes(status.plan || "free");
    brandingLink.classList.toggle("disabled-link", !premium);
    brandingLink.setAttribute("aria-disabled", premium ? "false" : "true");
    if (!premium) {
      brandingLink.title = "Upgrade to Pro or Ultra to access branding controls";
      brandingLink.onclick = (e) => {
        e.preventDefault();
        toast("Upgrade to Pro or Ultra to access branding settings", true);
      };
    } else {
      brandingLink.title = "";
      brandingLink.onclick = null;
    }
  }
}

async function bootSettings() {
  const data = await api(`/api/server/settings/${serverId}`);
  applySettings(data.settings, data.plan);
  document.getElementById("saveServerSettings").onclick = async () => {
    try {
      const response = await api(`/api/server/settings/${serverId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prefix: document.getElementById("serverPrefix").value,
          djRole: document.getElementById("djRole").value,
          logsChannel: document.getElementById("logsChannel").value,
          features: {
            music: document.getElementById("toggleMusic").checked,
            welcome: document.getElementById("toggleWelcome").checked,
            games: document.getElementById("toggleGames").checked,
            emoji: document.getElementById("toggleEmoji").checked
          },
          branding: {
            showArcadeX: document.getElementById("showArcadeXBranding").checked,
            customFooter: document.getElementById("customFooter").value,
            footerIcon: document.getElementById("footerIcon").value
          }
        })
      });
      await waitForJob(response.jobId, {
        button: document.getElementById("saveServerSettings"),
        loadingLabel: "Saving settings...",
        successMessage: "Settings saved",
        failureMessage: "Settings save failed"
      });
    } catch (e) {
      toast(e.message, true);
    }
  };
}

function applySettings(s, plan = "free") {
  document.getElementById("serverPrefix").value = s.prefix;
  document.getElementById("djRole").value = s.djRole;
  document.getElementById("logsChannel").value = s.logsChannel;
  document.getElementById("toggleMusic").checked = s.features.music;
  document.getElementById("toggleWelcome").checked = s.features.welcome;
  document.getElementById("toggleGames").checked = s.features.games;
  document.getElementById("toggleEmoji").checked = s.features.emoji;

  const showBrand = document.getElementById("showArcadeXBranding");
  const customFooter = document.getElementById("customFooter");
  const footerIcon = document.getElementById("footerIcon");
  const note = document.getElementById("brandingSettingsNote");
  if (showBrand && customFooter && footerIcon && note) {
    showBrand.checked = s.branding?.showArcadeX ?? true;
    customFooter.value = s.branding?.customFooter || "";
    footerIcon.value = s.branding?.footerIcon || "";

    const premium = ["pro", "ultra"].includes(plan);
    showBrand.disabled = !premium;
    customFooter.disabled = plan !== "ultra";
    footerIcon.disabled = plan !== "ultra";
    note.textContent = premium
      ? plan === "ultra" ? "Ultra: full white-label + custom footer/icon available." : "Pro: branding toggle available."
      : "Upgrade to Pro/Ultra to control white-label settings.";
  }
}

async function bootDashboardHome() {
  const me = await api("/api/auth/me");
  document.getElementById("authStatus").textContent = `Logged in as ${me.user.username}`;
  const stats = await api(`/api/stats/${me.servers[0]?.id || "server-1"}`);
  document.getElementById("statCommands").textContent = String(stats.commandsToday);
  document.getElementById("statMusic").textContent = String(stats.musicPlays);
  document.getElementById("statWelcomes").textContent = String(stats.welcomesSent);
  document.getElementById("statGrowth").textContent = `${stats.serverGrowth}%`;
  setupAuthButtons();
}

async function boot() {
  await initBase();
  if (page === "welcome") return bootWelcome();
  if (page === "music") return bootMusic();
  if (page === "moderation") return bootModeration();
  if (page === "automod") return bootAutoMod();
  if (page === "giveaways") return bootGiveaways();
  if (page === "premium") return bootPremium();
  if (page === "settings") return bootSettings();
  if (page === "dashboard-home") return bootDashboardHome();
}

boot().catch((e) => {
  if ((e.message || "").toLowerCase().includes("login required")) {
    renderLoginRequiredState();
    return;
  }
  toast(e.message, true);
});
