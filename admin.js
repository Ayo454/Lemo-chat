(() => {
  const $ = (selector) => document.querySelector(selector);
  const notice = $("#notice");
  const titles = {
    overview: "Overview",
    users: "People",
    messages: "Messages",
    statuses: "Statuses",
    billing: "Billing & numbers",
    activity: "Activity log"
  };
  let activeSection = "overview";
  let searchTimer;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function formatDate(value) {
    const date = new Date(Number(value));
    return Number.isNaN(date.getTime()) ? "Unknown date" : date.toLocaleString();
  }

  function showNotice(message) {
    notice.textContent = message;
    notice.hidden = !message;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...options.headers
      }
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.href = "/getstart";
      throw new Error("Please sign in again.");
    }
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }

  function renderActivity(rows, target) {
    if (!rows.length) {
      target.innerHTML = '<p class="empty-state">No activity recorded yet.</p>';
      return;
    }
    target.innerHTML = rows.map((row) => {
      const actor = row.actor_name || row.actor_email || "System";
      const details = row.details && Object.keys(row.details).length
        ? ` · ${JSON.stringify(row.details)}`
        : "";
      return `<article class="activity-row">
        <span class="activity-icon" aria-hidden="true">↗</span>
        <div class="activity-copy"><strong>${escapeHtml(row.action.replace(/[._]/g, " "))}</strong>
          <small>${escapeHtml(actor)}${escapeHtml(details)}</small></div>
        <time class="activity-time">${escapeHtml(formatDate(row.created_at))}</time>
      </article>`;
    }).join("");
  }

  async function loadOverview() {
    const data = await api("/api/admin/overview");
    const entries = [
      ["People", data.counts.users],
      ["Conversations", data.counts.conversations],
      ["Messages", data.counts.messages],
      ["Active statuses", data.counts.statuses],
      ["Active sessions", data.counts.activeSessions]
    ];
    $("#stats-grid").innerHTML = entries.map(([label, count]) => `
      <article class="stat-card"><span>${escapeHtml(label)}</span><strong>${Number(count).toLocaleString()}</strong></article>
    `).join("");
    renderActivity(data.activity, $("#overview-activity"));
  }

  async function loadUsers(query = "") {
    const data = await api(`/api/admin/users?q=${encodeURIComponent(query)}`);
    const body = $("#users-table");
    if (!data.users.length) {
      body.innerHTML = '<tr><td class="empty-state" colspan="6">No people found.</td></tr>';
      return;
    }
    body.innerHTML = data.users.map((user) => {
      const isAdmin = user.role === "admin";
      const status = user.suspended ? "Suspended" : isAdmin ? "Admin" : "Active";
      const action = isAdmin ? "" : `<button class="row-action" type="button" data-user-id="${escapeHtml(user.id)}" data-suspended="${!user.suspended}">${user.suspended ? "Restore" : "Suspend"}</button>`;
      return `<tr>
        <td class="person-cell"><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.phone)}</small></td>
        <td>${escapeHtml(user.email)}</td>
        <td>${escapeHtml(formatDate(user.created_at))}</td>
        <td>${Number(user.messages_sent).toLocaleString()}</td>
        <td><span class="state-pill${user.suspended ? " suspended" : ""}">${status}</span></td>
        <td>${action}</td>
      </tr>`;
    }).join("");
  }

  async function loadMessages() {
    const { messages } = await api("/api/admin/messages");
    const target = $("#messages-list");
    target.innerHTML = messages.length ? messages.map((message) => `
      <article class="record-card">
        <div class="record-meta"><span>${escapeHtml(message.sender_name)} · ${escapeHtml(message.sender_email)}</span>
          <time>${escapeHtml(formatDate(message.created_at))}</time></div>
        <p class="record-body">${escapeHtml(message.body)}</p>
        <div class="record-meta"><span>${escapeHtml(message.conversation_name || "Direct conversation")} · ${escapeHtml(message.conversation_kind)}</span></div>
      </article>
    `).join("") : '<p class="empty-state">No messages yet.</p>';
  }

  async function loadStatuses() {
    const { statuses } = await api("/api/admin/statuses");
    const target = $("#statuses-list");
    target.innerHTML = statuses.length ? statuses.map((status) => `
      <article class="record-card">
        <div class="record-meta"><span>${escapeHtml(status.user_name)} · ${escapeHtml(status.user_email)}</span>
          <time>${escapeHtml(formatDate(status.created_at))}</time></div>
        <p class="record-body">${escapeHtml(status.text || "Photo update")}</p>
        <div class="record-meta"><span>Audience: ${escapeHtml(status.audience)}</span><span>Expires ${escapeHtml(formatDate(status.expires_at))}</span></div>
      </article>
    `).join("") : '<p class="empty-state">No statuses found.</p>';
  }

  async function loadActivity() {
    const { activity } = await api("/api/admin/activity");
    renderActivity(activity, $("#activity-list"));
  }

  function formatMoney(amountMinor, currency) {
    return new Intl.NumberFormat(undefined, { style: "currency", currency })
      .format(Number(amountMinor) / 100);
  }

  function renderPhoneNumbers(numbers) {
    const body = $("#phone-numbers-table");
    body.replaceChildren();
    if (!numbers.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.className = "empty-state";
      cell.colSpan = 6;
      cell.textContent = "No phone numbers have been added.";
      row.append(cell);
      body.append(row);
      return;
    }
    numbers.forEach((number) => {
      const row = document.createElement("tr");
      const values = [
        number.phone,
        number.countryName,
        formatMoney(number.priceMinor, number.currency),
        number.status,
        number.assignedUserName
          ? `${number.assignedUserName} · ${number.assignedUserEmail} · until ${formatDate(number.rentalExpiresAt)}`
          : number.reservedBy
            ? "Pending payment reservation"
            : "—"
      ];
      values.forEach((value) => {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      });
      const actionCell = document.createElement("td");
      if (number.status === "available" || number.status === "inactive") {
        const button = document.createElement("button");
        button.className = "row-action";
        button.type = "button";
        button.dataset.numberId = number.id;
        button.dataset.numberAction = number.status === "available" ? "disable" : "enable";
        button.textContent = number.status === "available" ? "Disable" : "Enable";
        actionCell.append(button);
      } else if (number.status === "assigned" && Number(number.rentalExpiresAt || 0) <= Date.now()) {
        const button = document.createElement("button");
        button.className = "row-action";
        button.type = "button";
        button.dataset.numberId = number.id;
        button.dataset.numberAction = "release";
        button.textContent = "Release";
        actionCell.append(button);
      } else {
        actionCell.textContent = "—";
      }
      row.append(actionCell);
      body.append(row);
    });
  }

  async function loadBilling() {
    const [settings, inventory] = await Promise.all([
      api("/api/admin/billing-settings"),
      api("/api/admin/phone-numbers")
    ]);
    $("#plan-currency").replaceChildren(...settings.supportedCurrencies.map((currency) => new Option(currency, currency)));
    $("#plan-currency").value = settings.currency;
    $("#plan-price").value = settings.planPriceMinor ? Number(settings.planPriceMinor) / 100 : "";
    $("#plan-price").placeholder = settings.planPriceMinor ? "" : "Set a price";
    await window.populateCountrySelect($("#number-country"));
    renderPhoneNumbers(inventory.numbers);
  }

  async function loadSection(section) {
    showNotice("");
    try {
      if (section === "overview") await loadOverview();
      if (section === "users") await loadUsers($("#user-search").value.trim());
      if (section === "messages") await loadMessages();
      if (section === "statuses") await loadStatuses();
      if (section === "billing") await loadBilling();
      if (section === "activity") await loadActivity();
    } catch (error) {
      showNotice(error.message);
    }
  }

  document.querySelectorAll("[data-section]").forEach((button) => {
    button.addEventListener("click", () => {
      activeSection = button.dataset.section;
      document.querySelectorAll("[data-section]").forEach((item) => item.classList.toggle("active", item === button));
      document.querySelectorAll("[data-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.panel !== activeSection;
        panel.classList.toggle("active", !panel.hidden);
      });
      $("#page-title").textContent = titles[activeSection];
      loadSection(activeSection);
    });
  });

  document.querySelectorAll("[data-go]").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelector(`[data-section="${button.dataset.go}"]`).click();
    });
  });

  $("#refresh-button").addEventListener("click", () => loadSection(activeSection));
  $("#user-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadUsers($("#user-search").value.trim()).catch((error) => showNotice(error.message)), 250);
  });

  $("#users-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-user-id]");
    if (!button) return;
    const suspended = button.dataset.suspended === "true";
    if (!window.confirm(`${suspended ? "Suspend" : "Restore"} this account?`)) return;
    button.disabled = true;
    try {
      await api(`/api/admin/users/${encodeURIComponent(button.dataset.userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ suspended })
      });
      await loadUsers($("#user-search").value.trim());
    } catch (error) {
      showNotice(error.message);
      button.disabled = false;
    }
  });

  $("#plan-config-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/billing-settings", {
        method: "PUT",
        body: JSON.stringify({
          planPrice: $("#plan-price").value,
          currency: $("#plan-currency").value
        })
      });
      showNotice("The messaging plan price has been saved.");
      await loadBilling();
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#phone-number-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/phone-numbers", {
        method: "POST",
        body: JSON.stringify({
          countryCode: $("#number-country").value,
          phone: $("#number-phone").value,
          price: $("#number-price").value
        })
      });
      $("#number-phone").value = "";
      $("#number-price").value = "";
      showNotice("The number has been added to the inventory.");
      await loadBilling();
    } catch (error) {
      showNotice(error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#phone-numbers-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-number-id]");
    if (!button) return;
    const numberId = button.dataset.numberId;
    const action = button.dataset.numberAction;
    if (action === "release" && !window.confirm("Only release this number after your provider confirms it is no longer assigned and safe to return to inventory. Continue?")) return;
    button.disabled = true;
    try {
      await api(`/api/admin/phone-numbers/${encodeURIComponent(numberId)}`, {
        method: "PATCH",
        body: JSON.stringify(action === "release"
          ? { release: true, confirmRecycled: true }
          : { active: action === "enable" })
      });
      showNotice("The phone-number inventory has been updated.");
      await loadBilling();
    } catch (error) {
      showNotice(error.message);
      button.disabled = false;
    }
  });

  $("#logout-button").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
      window.location.href = "/getstart";
    } catch (error) {
      showNotice(error.message);
    }
  });

  api("/api/auth/me").then(({ user }) => {
    if (user.role !== "admin") throw new Error("Administrator access is required.");
    $("#admin-name").textContent = user.name;
    return loadOverview();
  }).catch((error) => showNotice(error.message));
})();
