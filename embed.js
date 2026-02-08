const API_BASE_URL = "http://localhost:4173";
const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());

let csrfToken = "";
let channelsByGuild = {};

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
    return;
  }
  button.disabled = false;
  if (button.dataset.defaultLabel) button.textContent = button.dataset.defaultLabel;
}

async function waitForJob(jobId, { button = null, loadingLabel = "Waiting for editor...", successMessage = "Success", failureMessage = "Failed" } = {}) {
  if (!jobId) return;
  setButtonLoading(button, true, loadingLabel);
  toast(loadingLabel, "loading");
  const started = Date.now();
  try {
    while (Date.now() - started < 120000) {
      const status = await api(`/api/jobs/status/${jobId}`);
      if (status.status === "done") {
        toast(successMessage, "success");
        return;
      }
      if (status.status === "failed") throw new Error(status.error || failureMessage);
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

function getEmbedPayload() {
  const fields = [...document.querySelectorAll(".field-row")].map((row) => ({
    name: row.querySelector(".field-name").value.trim(),
    value: row.querySelector(".field-value").value.trim(),
    inline: row.querySelector(".field-inline").checked
  })).filter((f) => f.name && f.value);

  return {
    guildId: document.getElementById("embedGuild").value,
    channelId: document.getElementById("embedChannel").value,
    embed: {
      title: document.getElementById("embedTitle").value.trim(),
      description: document.getElementById("embedDescription").value.trim(),
      url: document.getElementById("embedUrl").value.trim(),
      color: document.getElementById("embedColor").value,
      author: {
        name: document.getElementById("embedAuthor").value.trim(),
        icon_url: document.getElementById("embedAuthorIcon").value.trim()
      },
      thumbnail: { url: document.getElementById("embedThumbnail").value.trim() },
      image: { url: document.getElementById("embedImage").value.trim() },
      footer: {
        text: document.getElementById("embedFooter").value.trim(),
        icon_url: document.getElementById("embedFooterIcon").value.trim()
      },
      timestamp: document.getElementById("embedTimestamp").checked ? new Date().toISOString() : null,
      fields
    }
  };
}

function addField(field = { name: "", value: "", inline: false }) {
  const wrap = document.createElement("div");
  wrap.className = "field-row";
  wrap.innerHTML = `<input class="field-name" placeholder="Field name" value="${field.name || ""}" />
  <input class="field-value" placeholder="Field value" value="${field.value || ""}" />
  <label><input class="field-inline" type="checkbox" ${field.inline ? "checked" : ""}/> Inline</label>
  <button class="btn btn-ghost field-up" type="button">↑</button>
  <button class="btn btn-ghost field-down" type="button">↓</button>
  <button class="btn btn-ghost field-remove" type="button">Remove</button>`;
  document.getElementById("fieldsContainer").appendChild(wrap);

  wrap.querySelector(".field-remove").onclick = () => {
    wrap.remove();
    renderPreview();
  };
  wrap.querySelector(".field-up").onclick = () => {
    const prev = wrap.previousElementSibling;
    if (prev) prev.before(wrap);
    renderPreview();
  };
  wrap.querySelector(".field-down").onclick = () => {
    const next = wrap.nextElementSibling;
    if (next) next.after(wrap);
    renderPreview();
  };
  wrap.querySelectorAll("input").forEach((n) => n.addEventListener("input", renderPreview));
}

function renderPreview() {
  const payload = getEmbedPayload().embed;
  const preview = document.getElementById("embedPreview");
  const fieldsHtml = (payload.fields || []).map((f) => `<div class="preview-field"><strong>${f.name}</strong><p>${f.value}</p></div>`).join("");
  preview.innerHTML = `<article class="discord-embed" style="--embed-color:${payload.color || "#5865F2"}">
    ${payload.author?.name ? `<div class="preview-author">${payload.author.name}</div>` : ""}
    ${payload.title ? `<h4>${payload.url ? `<a href="${payload.url}" target="_blank">${payload.title}</a>` : payload.title}</h4>` : ""}
    ${payload.description ? `<p>${payload.description}</p>` : ""}
    ${fieldsHtml ? `<div class="preview-fields">${fieldsHtml}</div>` : ""}
    ${payload.footer?.text ? `<div class="preview-footer">${payload.footer.text}</div>` : ""}
  </article>`;
}

async function bootstrap() {
  const csrf = await api("/api/security/csrf");
  csrfToken = csrf.csrfToken;
  const data = await api("/api/embed/bootstrap");
  channelsByGuild = data.channelsByGuild;

  const guildSelect = document.getElementById("embedGuild");
  data.guilds.forEach((g) => {
    const opt = document.createElement("option");
    opt.value = g.id;
    opt.textContent = g.name;
    guildSelect.appendChild(opt);
  });

  function loadChannels() {
    const channelSelect = document.getElementById("embedChannel");
    channelSelect.innerHTML = "";
    (channelsByGuild[guildSelect.value] || []).forEach((c) => {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = `#${c.name}`;
      channelSelect.appendChild(o);
    });
  }
  guildSelect.onchange = loadChannels;
  loadChannels();

  const historyList = document.getElementById("embedHistory");
  data.history.forEach((h) => {
    const li = document.createElement("li");
    li.textContent = `${h.sentAt} • ${h.guildName} • #${h.channelName} • ${h.title || "Untitled"}`;
    historyList.appendChild(li);
  });

  addField();
  ["embedTitle","embedDescription","embedUrl","embedColor","embedAuthor","embedAuthorIcon","embedThumbnail","embedImage","embedFooter","embedFooterIcon","embedTimestamp"].forEach((id)=>{
    document.getElementById(id).addEventListener("input", renderPreview);
    document.getElementById(id).addEventListener("change", renderPreview);
  });
  renderPreview();
}

document.getElementById("addField").addEventListener("click", () => addField());

document.getElementById("sendEmbed").addEventListener("click", async () => {
  const btn = document.getElementById("sendEmbed");
  try {
    const payload = getEmbedPayload();
    const response = await api("/api/embed/send", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    await waitForJob(response.jobId, {
      button: btn,
      loadingLabel: "Sending embed...",
      successMessage: "Embed sent successfully",
      failureMessage: "Embed send failed"
    });
  } catch (e) {
    toast(e.message, true);
  }
});

document.getElementById("saveTemplate").addEventListener("click", async () => {
  const btn = document.getElementById("saveTemplate");
  try {
    const payload = getEmbedPayload().embed;
    const response = await api("/api/embed/templates", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: payload.title || "Template", embed: payload }) });
    await waitForJob(response.jobId, {
      button: btn,
      loadingLabel: "Saving template...",
      successMessage: "Template saved",
      failureMessage: "Template save failed"
    });
  } catch (e) {
    toast(e.message, true);
  }
});

bootstrap().catch((e) => toast(e.message, true));
