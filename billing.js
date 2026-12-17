(() => {
  const $ = (selector) => document.querySelector(selector);
  const params = new URLSearchParams(location.search);
  const from = params.get("from") === "web" ? "web" : "app";
  const state = { numbers: [], countryCode: null, paymentConfigured: false, pendingPlan: null };

  if (from === "web") {
    const mobileNav = $(".billing-mobile-nav");
    if (mobileNav) mobileNav.hidden = true;
  }
  $("#back-link").href = from === "web" ? "/dahbord" : "/app";
  $("#back-link").textContent = from === "web" ? "← Back to chats" : "← Back to app";

  function showNotice(message, error = false) {
    const notice = $("#billing-notice");
    notice.textContent = message;
    notice.classList.toggle("error", error);
    notice.hidden = !message;
  }

  async function api(url, method = "GET", body) {
    const options = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error("The server returned an unreadable response.");
      }
    }
    if (!response.ok) {
      const error = new Error(data.error || `The server returned ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function money(amountMinor, currency) {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amountMinor) / 100);
  }

  function dateLabel(timestamp) {
    return timestamp ? new Date(Number(timestamp)).toLocaleDateString() : "";
  }

  function createNumberRow(number, owned = false) {
    const row = document.createElement("article");
    row.className = "number-row";
    const phone = document.createElement("span");
    phone.className = "number-value";
    phone.textContent = number.phone;
    const price = document.createElement("span");
    price.className = "number-price";
    price.textContent = owned && Number(number.rentalExpiresAt) > Date.now()
      ? `Active until ${dateLabel(number.rentalExpiresAt)}`
      : `${money(number.priceMinor, number.currency)} · 30 days`;
    const button = document.createElement("button");
    button.className = "primary-button";
    button.type = "button";
    const pending = number.status === "reserved";
    button.textContent = pending ? "Continue payment" : owned ? "Renew for 30 days" : "Rent for 30 days";
    button.disabled = pending ? !number.authorizationUrl : !state.paymentConfigured;
    button.addEventListener("click", () => pending
      ? continuePaystack(number.authorizationUrl)
      : startCheckout({ type: "phone", phoneNumberId: number.id }, button));
    row.append(phone, price, button);
    return row;
  }

  function renderNumbers() {
    const owned = state.numbers.filter((number) => number.status === "assigned");
    const reserved = state.numbers.filter((number) => number.status === "reserved");
    const available = state.numbers.filter((number) => number.status === "available");
    const ownedTarget = $("#owned-number");
    ownedTarget.replaceChildren();
    if (owned.length || reserved.length) {
      const title = document.createElement("h3");
      title.textContent = reserved.length ? "Your numbers and pending rentals" : "Your assigned numbers";
      const copy = document.createElement("p");
      copy.textContent = "An expired number remains assigned to you until renewal or safe release. Continue any pending checkout below.";
      ownedTarget.append(title, copy);
      const list = document.createElement("div");
      list.className = "number-list";
      owned.forEach((number) => list.append(createNumberRow(number, true)));
      reserved.forEach((number) => list.append(createNumberRow(number)));
      ownedTarget.append(list);
      ownedTarget.hidden = false;
    } else {
      ownedTarget.hidden = true;
    }

    const groupsTarget = $("#number-groups");
    groupsTarget.replaceChildren();
    const grouped = new Map();
    available.forEach((number) => {
      if (!grouped.has(number.countryCode)) {
        grouped.set(number.countryCode, { name: number.countryName, numbers: [] });
      }
      grouped.get(number.countryCode).numbers.push(number);
    });
    if (!grouped.size) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "No foreign numbers are available right now. Check back after the administrator adds inventory.";
      groupsTarget.append(empty);
      return;
    }
    [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name)).forEach((group) => {
      const section = document.createElement("section");
      section.className = "number-group";
      const heading = document.createElement("header");
      heading.className = "number-group-heading";
      const title = document.createElement("h3");
      title.textContent = group.name;
      const count = document.createElement("span");
      count.textContent = `${group.numbers.length} available`;
      heading.append(title, count);
      const list = document.createElement("div");
      list.className = "number-list";
      group.numbers.forEach((number) => list.append(createNumberRow(number)));
      section.append(heading, list);
      groupsTarget.append(section);
    });
  }

  function renderBilling(data) {
    state.numbers = data.numbers || [];
    state.countryCode = data.countryCode;
    state.paymentConfigured = data.paymentConfigured;
    state.pendingPlan = data.pendingPlan;
    $("#signin-card").hidden = true;
    $("#account-content").hidden = Boolean(!data.countryCode);
    $("#country-card").hidden = Boolean(data.countryCode);
    if (!data.countryCode) {
      window.populateCountrySelect($("#account-country"))
        .catch((error) => showNotice(error.message, true));
      return;
    }

    const usage = data.usage;
    $("#plan-badge").textContent = usage.plan === "plus" ? "Luma Plus" : "Free";
    $("#usage-copy").textContent = usage.plan === "plus"
      ? "Your paid plan is active. It allows up to 2,500 outgoing messages this month."
      : "Your free plan includes 500 outgoing messages each calendar month.";
    $("#usage-meter").max = usage.limit;
    $("#usage-meter").value = Math.min(usage.sent, usage.limit);
    $("#usage-count").textContent = `${usage.sent.toLocaleString()} / ${usage.limit.toLocaleString()} messages`;
    $("#period-label").textContent = "Calendar month · UTC";
    $("#plan-expiry").textContent = usage.plan === "plus"
      ? `Plan active until ${dateLabel(usage.subscriptionExpiresAt)}. Renewals are manual.`
      : "Upgrade for 2,500 messages per month.";
    const planPrice = data.plan;
    $("#plan-price").textContent = planPrice.configured
      ? `${money(planPrice.priceMinor, planPrice.currency)} / 30 days`
      : "Price not set by the administrator";
    const subscribeButton = $("#subscribe-button");
    subscribeButton.textContent = state.pendingPlan
      ? "Continue pending payment →"
      : usage.plan === "plus" ? "Renew for 30 days →" : "Upgrade for 30 days →";
    subscribeButton.disabled = state.pendingPlan
      ? !state.pendingPlan.authorizationUrl
      : !planPrice.configured || !state.paymentConfigured;
    if (state.pendingPlan && !state.pendingPlan.authorizationUrl) {
      subscribeButton.textContent = "Pending payment · contact support";
    } else if (!state.paymentConfigured) {
      subscribeButton.textContent = "Payments not configured";
    } else if (!planPrice.configured) {
      subscribeButton.textContent = "Plan price not set";
    }
    renderNumbers();
  }

  async function loadBilling() {
    try {
      const data = await api("/api/billing/me");
      renderBilling(data);
    } catch (error) {
      if (error.status === 401) {
        $("#signin-card").hidden = false;
        $("#account-content").hidden = true;
        $("#country-card").hidden = true;
      } else {
        showNotice(error.message, true);
      }
    }
  }

  async function startCheckout(body, button) {
    if (button.disabled) return;
    const initialText = button.textContent;
    button.disabled = true;
    button.textContent = "Opening Paystack…";
    showNotice("");
    try {
      const result = await api("/api/billing/checkout", "POST", { ...body, from });
      const checkoutUrl = new URL(result.authorizationUrl);
      if (
        checkoutUrl.protocol !== "https:" ||
        (checkoutUrl.hostname !== "paystack.com" && !checkoutUrl.hostname.endsWith(".paystack.com"))
      ) {
        throw new Error("Paystack returned an unexpected checkout address.");
      }
      location.assign(checkoutUrl.toString());
    } catch (error) {
      showNotice(error.message, true);
      button.textContent = initialText;
      button.disabled = false;
    }
  }

  $("#subscribe-button").addEventListener("click", (event) => {
    if (state.pendingPlan?.authorizationUrl) {
      continuePaystack(state.pendingPlan.authorizationUrl);
      return;
    }
    startCheckout({ type: "plan" }, event.currentTarget);
  });

  function continuePaystack(authorizationUrl) {
    try {
      const checkoutUrl = new URL(authorizationUrl);
      if (
        checkoutUrl.protocol !== "https:" ||
        (checkoutUrl.hostname !== "paystack.com" && !checkoutUrl.hostname.endsWith(".paystack.com"))
      ) throw new Error("The saved payment address is invalid. Contact support.");
      location.assign(checkoutUrl.toString());
    } catch (error) {
      showNotice(error.message, true);
    }
  }

  $("#country-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/billing/country", "POST", { countryCode: $("#account-country").value });
      showNotice("Your home country has been saved.");
      await loadBilling();
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  async function handlePaystackReturn() {
    const reference = params.get("reference");
    if (!reference) return;
    showNotice("Confirming your payment with Paystack…");
    try {
      const result = await api("/api/billing/verify", "POST", { reference });
      if (!result.paid) {
        showNotice("Paystack is still processing this payment. Refresh this page in a moment.");
        return;
      }
      showNotice(result.orderType === "plan"
        ? "Payment confirmed. Your messaging plan is now active."
        : "Payment confirmed. Your number has been assigned to your account.");
      params.delete("reference");
      params.delete("trxref");
      history.replaceState(null, "", `${location.pathname}${params.toString() ? `?${params}` : ""}`);
      await loadBilling();
    } catch (error) {
      showNotice(error.message, true);
    }
  }

  loadBilling().then(handlePaystackReturn);
})();
