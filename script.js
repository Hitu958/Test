const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

const API_BASE_URL = "http://localhost:4173";
const page = document.body.dataset.page || "";
const requiresAuth = document.body.dataset.requiresAuth === "true";

function showToast(message, isError = false) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  toast.classList.toggle("error", isError);
  setTimeout(() => toast.classList.remove("show"), 2200);
}

function showAuthRequired() {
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

async function api(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    credentials: "include",
    ...options,
    headers: { ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Request failed");
  return data;
}

async function ensureAuthForProtectedTab() {
  if (!requiresAuth) return null;
  try {
    const me = await api("/api/auth/me");
    return me;
  } catch {
    showAuthRequired();
    return null;
  }
}

if (page !== "dashboard-home") {
  ensureAuthForProtectedTab();
  window.__arcadexDashboardHome = false;
} else {
  let csrfToken = "";

  function setSidebarProfile(user) {
    const username = user?.username || "Guest";
    const uid = user?.id || "-";
    const nameEl = document.getElementById("sidebarUserName");
    const idEl = document.getElementById("sidebarUserId");
    const triggerName = document.getElementById("sidebarTriggerName");
    const triggerId = document.getElementById("sidebarTriggerId");
    if (nameEl) nameEl.textContent = username;
    if (idEl) idEl.textContent = `ID: ${uid}`;
    if (triggerName) triggerName.textContent = username;
    if (triggerId) triggerId.textContent = `ID: ${uid}`;
  }

  function setupSidebarDropdown() {
    const trigger = document.getElementById("sidebarTrigger");
    const drawer = document.getElementById("profileSidebar");
    if (!trigger || !drawer) return;

    const closeDrawer = () => {
      drawer.classList.remove("open");
      drawer.setAttribute("aria-hidden", "true");
      trigger.setAttribute("aria-expanded", "false");
    };

    trigger.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = drawer.classList.toggle("open");
      drawer.setAttribute("aria-hidden", open ? "false" : "true");
      trigger.setAttribute("aria-expanded", open ? "true" : "false");
    });

    document.addEventListener("click", (event) => {
      if (!drawer.classList.contains("open")) return;
      if (drawer.contains(event.target) || trigger.contains(event.target)) return;
      closeDrawer();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeDrawer();
    });
  }

  async function init() {
    try {
      const me = await ensureAuthForProtectedTab();
      if (!me) return;

      const csrf = await api("/api/security/csrf");
      csrfToken = csrf.csrfToken || "";
      document.getElementById("authStatus").textContent = `Logged in as ${me.user.username}`;
      setSidebarProfile(me.user);

      const stats = await api(`/api/stats/${me.servers[0]?.id || "server-1"}`);
      document.getElementById("statCommands").textContent = String(stats.commandsToday);
      document.getElementById("statMusic").textContent = String(stats.musicPlays);
      document.getElementById("statWelcomes").textContent = String(stats.welcomesSent);
      document.getElementById("statGrowth").textContent = `${stats.serverGrowth}%`;
    } catch (error) {
      setSidebarProfile(null);
      showToast(error.message, true);
    }
  }

  document.getElementById("discordLogin")?.addEventListener("click", () => {
    window.location.href = `${API_BASE_URL}/api/auth/discord/start`;
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST", headers: { "x-csrf-token": csrfToken } });
      showToast("Logged out");
      showAuthRequired();
    } catch (error) {
      showToast(error.message, true);
    }
  });

  setupSidebarDropdown();
  init();
}
