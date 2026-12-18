(() => {
  const $ = (selector) => document.querySelector(selector);
  const state = {
    user: null,
    conversations: [],
    contacts: [],
    phoneContactGroups: [],
    statuses: [],
    activeStatus: null,
    statusInteractions: null,
    statusInteractionVersion: 0,
    activeConversation: null,
    pendingAvatar: undefined,
    pendingStatusImage: null,
    installPrompt: null,
    socket: null,
    peopleSearchVersion: 0
  };

  function notify(message, isError = false) {
    const notice = $("#app-notice");
    notice.textContent = message;
    notice.classList.toggle("error", isError);
    notice.hidden = !message;
  }

  async function api(url, method = "GET", body) {
    const options = { method, credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    let data = {};
    const text = await response.text();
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
      error.verificationRequired = data.verificationRequired;
      error.email = data.email;
      throw error;
    }
    return data;
  }

  function setAuthScreen(mode = "login", message = "") {
    $("#app-shell").hidden = true;
    $("#auth-screen").hidden = false;
    $("#auth-notice").textContent = message;
    $("#login-form").hidden = mode !== "login";
    $("#register-form").hidden = mode !== "register";
    $("#verify-form").hidden = mode !== "verify";
    $("#auth-switch").hidden = mode === "verify";
    $("#auth-title").textContent = mode === "register"
      ? "Make a little space."
      : mode === "verify"
        ? "Check your email"
        : "Welcome back";
    document.querySelectorAll("[data-auth-mode]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.authMode === mode);
    });
  }

  function initials(name) {
    return String(name || "L").trim().charAt(0).toUpperCase() || "L";
  }

  function setAvatar(element, name, image) {
    element.replaceChildren();
    if (image) {
      const picture = document.createElement("img");
      picture.src = image;
      picture.alt = "";
      element.append(picture);
    } else {
      element.textContent = initials(name);
    }
  }

  function makeAvatar(name, image, className = "avatar") {
    const avatar = document.createElement(image ? "img" : "span");
    avatar.className = className;
    if (image) {
      avatar.src = image;
      avatar.alt = "";
    } else {
      avatar.textContent = initials(name);
      avatar.setAttribute("aria-hidden", "true");
    }
    return avatar;
  }

  function displayTime(timestamp) {
    const date = new Date(Number(timestamp));
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }

  function timeAgo(timestamp) {
    const elapsed = Math.max(0, Date.now() - Number(timestamp));
    const minutes = Math.floor(elapsed / 60000);
    if (minutes < 1) return "Just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  function switchPage(page, updateHistory = true) {
    const validPages = ["home", "chats", "statuses", "people", "profile"];
    if (!validPages.includes(page)) page = "home";
    document.querySelectorAll("[data-screen]").forEach((screen) => {
      screen.hidden = screen.dataset.screen !== page;
      screen.classList.toggle("active", !screen.hidden);
    });
    document.querySelectorAll("[data-page]").forEach((button) => {
      button.classList.toggle("selected", button.dataset.page === page);
    });
    if (updateHistory && location.hash !== `#${page}`) {
      history.pushState({ page }, "", `#${page}`);
    }
    if (page === "chats") renderConversations($("#chat-search").value.trim());
    if (page === "statuses") renderStatusesPage();
    if (page === "people") {
      renderContacts();
      renderPhoneContactGroups();
    }
    if (page === "profile") populateProfile();
    notify("");
  }

  function updateUser(user) {
    state.user = user;
    $("#greeting-title").textContent = `A good day to say hello, ${user.name.split(/\s+/)[0]}.`;
    $("#side-name").textContent = user.name;
    setAvatar($("#side-avatar"), user.name, user.avatar);
    setAvatar($("#top-avatar"), user.name, user.avatar);
    populateProfile();
  }

  function populateProfile() {
    if (!state.user) return;
    $("#profile-name").value = state.user.name || "";
    $("#profile-about").value = state.user.about || "";
    $("#profile-email").value = state.user.email || "";
    $("#profile-phone").value = state.user.phone || "";
    setAvatar($("#profile-avatar"), state.user.name, state.user.avatar);
  }

  function renderConversationCard(conversation, compact = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = compact ? "conversation-card" : "chat-item";
    button.dataset.openConversation = conversation.id;
    if (!compact && state.activeConversation?.id === conversation.id) button.classList.add("selected");
    button.append(makeAvatar(conversation.name, conversation.avatar));
    const copy = document.createElement("span");
    copy.className = compact ? "conversation-copy" : "chat-copy";
    const name = document.createElement("strong");
    name.textContent = conversation.name || "Conversation";
    const preview = document.createElement("small");
    const message = conversation.lastMessage;
    preview.textContent = message
      ? `${message.senderId === state.user.id ? "You: " : ""}${message.body}`
      : "Start the conversation";
    copy.append(name, preview);
    button.append(copy);
    if (compact) {
      const meta = document.createElement("span");
      meta.className = "conversation-meta";
      const time = document.createElement("time");
      time.textContent = message ? timeAgo(message.createdAt) : "";
      meta.append(time);
      if (conversation.unread) {
        const unread = document.createElement("b");
        unread.className = "unread-count";
        unread.textContent = String(conversation.unread);
        meta.append(unread);
      }
      button.append(meta);
    } else if (conversation.unread) {
      const unread = document.createElement("b");
      unread.className = "chat-unread";
      unread.textContent = String(conversation.unread);
      button.append(unread);
    }
    return button;
  }

  function renderConversations(query = "") {
    const normalized = query.toLowerCase();
    const rows = state.conversations.filter((conversation) => (
      !normalized ||
      conversation.name.toLowerCase().includes(normalized) ||
      (conversation.lastMessage?.body || "").toLowerCase().includes(normalized)
    ));
    const home = $("#conversation-list");
    const chatList = $("#chat-list");
    home.replaceChildren();
    chatList.replaceChildren();
    rows.slice(0, 5).forEach((row) => home.append(renderConversationCard(row, true)));
    rows.forEach((row) => chatList.append(renderConversationCard(row)));
    if (!rows.length) {
      const message = document.createElement("p");
      message.className = "empty-state";
      message.textContent = state.conversations.length ? "No conversations match that search." : "Your first conversation is one hello away.";
      home.append(message.cloneNode(true));
      chatList.append(message);
    }
  }

  function renderFriends() {
    const target = $("#friend-list");
    target.replaceChildren();
    if (!state.contacts.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "Add people to your circle to see them here.";
      target.append(empty);
      return;
    }
    state.contacts.slice(0, 6).forEach((contact) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "friend-row";
      row.dataset.openConversation = contact.conversation_id || "";
      row.append(makeAvatar(contact.name, contact.avatar));
      const name = document.createElement("strong");
      name.textContent = contact.name;
      row.append(name);
      target.append(row);
    });
  }

  function renderStatuses() {
    const strip = $("#status-strip");
    strip.replaceChildren();
    const ownStatus = state.statuses.find((status) => status.user_id === state.user.id);
    const own = document.createElement("button");
    own.type = "button";
    own.className = "status-card own";
    own.dataset.page = "statuses";
    own.dataset.openStatus = ownStatus?.id || "";
    const plus = document.createElement("span");
    plus.className = "status-add";
    plus.textContent = "＋";
    const copy = document.createElement("span");
    copy.className = "status-copy";
    const ownTitle = document.createElement("strong");
    ownTitle.textContent = "Your status";
    const ownSummary = document.createElement("small");
    ownSummary.textContent = ownStatus
      ? ownStatus.text || "Photo status shared with your friends"
      : "Add a little moment";
    copy.append(ownTitle, ownSummary);
    own.append(plus, copy);
    strip.append(own);
    state.statuses.filter((status) => status.user_id !== state.user.id).slice(0, 8).forEach((status) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "status-card";
      const avatar = makeAvatar(status.name, status.avatar);
      const details = document.createElement("span");
      details.className = "status-copy";
      const name = document.createElement("strong");
      name.textContent = status.name;
      const summary = document.createElement("small");
      summary.textContent = `${status.text || "Photo update"} · ${timeAgo(status.created_at)}`;
      details.append(name, summary);
      card.append(avatar, details);
      card.addEventListener("click", () => openStatus(status.id));
      strip.append(card);
    });
  }

  function renderStatusesPage() {
    const target = $("#status-page-list");
    target.replaceChildren();
    if (!state.statuses.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "No status updates yet. Share a little moment with your friends.";
      target.append(empty);
      return;
    }
    state.statuses.forEach((status) => {
      const card = document.createElement("article");
      card.className = "status-page-card";
      card.dataset.openStatus = status.id;
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.append(makeAvatar(status.name, status.avatar));
      const copy = document.createElement("div");
      copy.className = "status-page-copy";
      const name = document.createElement("strong");
      name.textContent = status.user_id === state.user.id ? "Your status" : status.name;
      const timestamp = document.createElement("small");
      timestamp.textContent = `${timeAgo(status.created_at)} · ${status.audience}`;
      copy.append(name, timestamp);
      if (status.text) {
        const text = document.createElement("p");
        text.textContent = status.text;
        copy.append(text);
      }
      if (status.image_data) {
        const image = document.createElement("img");
        image.src = status.image_data;
        image.alt = "Status photo";
        copy.append(image);
      }
      card.append(copy);
      target.append(card);
    });
  }

  const statusReactionOptions = [
    { key: "like", emoji: "👍", label: "Like" },
    { key: "love", emoji: "❤️", label: "Love" },
    { key: "laugh", emoji: "😂", label: "Laugh" },
    { key: "wow", emoji: "😮", label: "Wow" },
    { key: "sad", emoji: "😢", label: "Sad" }
  ];

  function statusAudienceLabel(audience) {
    if (audience === "only-me") return "Only you";
    if (audience === "everyone") return "Everyone";
    return "Friends";
  }

  function setStatusViewerNotice(message, isSuccess = false) {
    const notice = $("#status-viewer-notice");
    notice.textContent = message;
    notice.classList.toggle("success", isSuccess);
  }

  function renderStatusViewer(status) {
    $("#status-viewer-name").textContent = status.user_id === state.user.id ? "Your status" : status.name;
    $("#status-viewer-time").textContent = `${timeAgo(status.created_at)} · ${statusAudienceLabel(status.audience)}`;
    setAvatar($("#status-viewer-avatar"), status.name, status.avatar);
    const body = $("#status-viewer-body");
    body.replaceChildren();
    if (status.text) {
      const text = document.createElement("p");
      text.textContent = status.text;
      body.append(text);
    }
    if (status.image_data) {
      const image = document.createElement("img");
      image.src = status.image_data;
      image.alt = "Status photo";
      body.append(image);
    }
    setStatusViewerNotice("");
    $("#status-reaction-buttons").replaceChildren();
    $("#status-reply-list").replaceChildren();
    $("#status-reply-list").append(Object.assign(document.createElement("p"), {
      className: "empty-state",
      textContent: "Loading replies…"
    }));
    $("#status-reply-form").hidden = true;
  }

  function renderStatusInteractions(interactions) {
    setStatusViewerNotice("");
    const reactionCounts = new Map(interactions.reactions.map((item) => [item.reaction, Number(item.count)]));
    const reactionButtons = $("#status-reaction-buttons");
    reactionButtons.replaceChildren();
    statusReactionOptions.forEach((option) => {
      const button = document.createElement("button");
      const count = reactionCounts.get(option.key) || 0;
      const selected = interactions.myReaction === option.key;
      button.type = "button";
      button.className = `status-reaction${selected ? " selected" : ""}`;
      button.dataset.statusReaction = option.key;
      button.setAttribute("aria-label", `${option.label}${count ? `, ${count}` : ""}`);
      button.setAttribute("aria-pressed", String(selected));
      button.title = option.label;
      button.textContent = `${option.emoji}${count ? ` ${count}` : ""}`;
      reactionButtons.append(button);
    });

    const replyList = $("#status-reply-list");
    replyList.replaceChildren();
    if (!interactions.replies.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "No replies yet.";
      replyList.append(empty);
    } else {
      interactions.replies.forEach((reply) => {
        const card = document.createElement("article");
        card.className = "status-reply-card";
        const heading = document.createElement("div");
        const name = document.createElement("strong");
        name.textContent = reply.userId === state.user.id ? "You" : reply.name;
        const time = document.createElement("time");
        const date = new Date(Number(reply.createdAt));
        time.textContent = Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
        heading.append(name, time);
        const text = document.createElement("p");
        text.textContent = reply.body;
        card.append(heading, text);
        replyList.append(card);
      });
    }
    $("#status-reply-form").hidden = !interactions.canReply;
  }

  async function loadStatusInteractions(statusId) {
    const version = ++state.statusInteractionVersion;
    const interactions = await api(`/api/statuses/${encodeURIComponent(statusId)}/interactions`);
    if (state.activeStatus?.id !== statusId || state.statusInteractionVersion !== version) return;
    state.statusInteractions = interactions;
    renderStatusInteractions(interactions);
  }

  function openStatus(statusId) {
    const status = state.statuses.find((item) => item.id === statusId);
    if (!status) {
      notify("That status is no longer available.", true);
      return;
    }
    state.activeStatus = status;
    state.statusInteractions = null;
    renderStatusViewer(status);
    const dialog = $("#status-viewer-dialog");
    if (!dialog.open) dialog.showModal();
    loadStatusInteractions(status.id).catch((error) => {
      if (state.activeStatus?.id === status.id) setStatusViewerNotice(error.message);
    });
  }

  function renderContacts() {
    const target = $("#contacts-list");
    target.replaceChildren();
    if (!state.contacts.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "Your friends will appear here after you add them.";
      target.append(empty);
      return;
    }
    state.contacts.forEach((contact) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "contact-card";
      button.dataset.openConversation = contact.conversation_id || "";
      button.append(makeAvatar(contact.name, contact.avatar));
      const name = document.createElement("span");
      name.textContent = contact.name;
      button.append(name);
      target.append(button);
    });
  }

  function renderPeopleResults(results) {
    const target = $("#people-results");
    target.replaceChildren();
    if (!results.length) {
      const empty = document.createElement("p");
      empty.className = "empty-state";
      empty.textContent = "No people found. Try a name, email or full phone number.";
      target.append(empty);
      return;
    }
    results.forEach((person) => {
      const card = document.createElement("article");
      card.className = "people-result";
      card.append(makeAvatar(person.name, person.avatar));
      const copy = document.createElement("span");
      copy.className = "people-result-copy";
      const name = document.createElement("strong");
      name.textContent = person.name;
      copy.append(name);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "add-person";
      button.textContent = "Add";
      button.dataset.addPerson = person.id;
      card.append(copy, button);
      target.append(card);
    });
  }

  function renderPhoneLookupResults(target, groups) {
    target.replaceChildren();
    const entries = groups.flatMap((group) => (group.phoneResults || []).map((result) => ({ group, result })));
    if (!entries.length) return;

    entries.forEach(({ group, result }) => {
      const card = document.createElement("article");
      card.className = "phone-contact-card";
      const person = result.user;
      const displayName = person?.name || group.name || result.phone;
      card.append(makeAvatar(displayName, person?.avatar));
      const copy = document.createElement("span");
      copy.className = "phone-contact-copy";
      const name = document.createElement("strong");
      name.textContent = displayName;
      const status = document.createElement("small");
      status.textContent = result.status === "registered"
        ? `${result.phone} · Registered on Luma`
        : result.status === "not_registered"
          ? `${result.phone} · Not registered yet`
          : result.status === "self"
            ? `${result.phone} · This is your number`
            : `${result.phone} · Use a valid phone number`;
      copy.append(name, status);
      card.append(copy);

      const actions = document.createElement("span");
      actions.className = "phone-contact-actions";
      if (result.status === "registered") {
        const existingContact = state.contacts.find((contact) => contact.id === person.id);
        const action = document.createElement("button");
        action.type = "button";
        action.className = "add-person";
        if (existingContact) {
          action.textContent = "Message";
          action.dataset.openConversation = existingContact.conversation_id || "";
        } else {
          action.textContent = "Add";
          action.dataset.addPerson = person.id;
        }
        actions.append(action);
      } else if (result.status === "not_registered") {
        const invite = document.createElement("button");
        invite.type = "button";
        invite.className = "add-person";
        invite.textContent = "Invite";
        invite.dataset.inviteName = group.name || "";
        actions.append(invite);
      }
      if (actions.childElementCount) card.append(actions);
      target.append(card);
    });
  }

  function renderPhoneContactGroups() {
    renderPhoneLookupResults($("#phone-contact-results"), state.phoneContactGroups);
  }

  function looksLikePhoneSearch(query) {
    return /^[+()\d.\-\s]+$/.test(query) && query.replace(/\D/g, "").length >= 7;
  }

  function getPhoneLookupSupport() {
    return Boolean(
      window.isSecureContext &&
      navigator.contacts &&
      typeof navigator.contacts.select === "function"
    );
  }

  async function shareInvite(name) {
    const url = new URL("/getstart", window.location.origin).href;
    const message = `Join me on Luma${name ? `, ${name}` : ""}. Sign up here: ${url}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: "Join me on Luma", text: message, url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message);
        notify("Invite message copied. Share it with your contact.");
      } else {
        notify(message);
      }
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message || "Could not share the invite.", true);
    }
  }

  async function addPerson(button) {
    const shouldOpenConversation = Boolean(button.closest("#people-results"));
    button.disabled = true;
    try {
      const { conversationId } = await api("/api/contacts", "POST", { userId: button.dataset.addPerson });
      await loadAppData();
      notify("Friend added. Your conversation is ready.");
      if (shouldOpenConversation) await openConversation(conversationId);
    } catch (error) {
      notify(error.message, true);
      button.disabled = false;
    }
  }

  function renderMessages(messages) {
    const target = $("#message-list");
    target.replaceChildren();
    messages.forEach((message) => {
      const bubble = document.createElement("article");
      bubble.className = `message-bubble ${message.senderId === state.user.id ? "mine" : "theirs"}`;
      const text = document.createElement("span");
      text.textContent = message.body;
      const time = document.createElement("time");
      time.textContent = displayTime(message.createdAt);
      bubble.append(text, time);
      target.append(bubble);
    });
    target.scrollTop = target.scrollHeight;
  }

  async function openConversation(id) {
    if (!id) {
      switchPage("people");
      notify("Add this person first to begin a conversation.");
      return;
    }
    const conversation = state.conversations.find((row) => row.id === id);
    if (!conversation) {
      notify("That conversation is not available.", true);
      return;
    }
    state.activeConversation = { ...conversation, messages: [] };
    switchPage("chats");
    $("#chat-workspace").classList.add("has-chat");
    $("#chat-empty").hidden = true;
    $("#chat-header").hidden = false;
    $("#message-form").hidden = false;
    $("#chat-name").textContent = conversation.name;
    $("#chat-member-info").textContent = conversation.kind === "direct" ? "Luma conversation" : `${conversation.members.length} people`;
    setAvatar($("#chat-avatar"), conversation.name, conversation.avatar);
    $("#message-list").replaceChildren();
    try {
      if (state.socket?.connected) {
        state.socket.emit("conversation:join", id, (result) => {
          if (!result?.ok) notify(result?.error || "Could not join this live chat.", true);
        });
      }
      const { messages } = await api(`/api/conversations/${encodeURIComponent(id)}/messages`);
      if (state.activeConversation?.id !== id) return;
      state.activeConversation.messages = messages;
      renderMessages(messages);
      await api(`/api/conversations/${encodeURIComponent(id)}/read`, "POST", {});
      conversation.unread = 0;
      renderConversations($("#global-search").value.trim());
      $("#message-input").focus();
    } catch (error) {
      notify(error.message, true);
    }
  }

  async function loadAppData() {
    const [{ conversations }, { statuses }, { contacts }] = await Promise.all([
      api("/api/conversations"),
      api("/api/statuses"),
      api("/api/contacts")
    ]);
    state.conversations = conversations;
    state.statuses = statuses;
    state.contacts = contacts;
    renderConversations($("#global-search").value.trim());
    renderFriends();
    renderStatuses();
    renderStatusesPage();
    renderContacts();
    renderPhoneContactGroups();
    if (state.activeConversation) {
      const refreshed = conversations.find((row) => row.id === state.activeConversation.id);
      if (refreshed) state.activeConversation = { ...refreshed, messages: state.activeConversation.messages };
    }
  }

  async function enterApp(user) {
    state.user = user;
    $("#auth-screen").hidden = true;
    $("#app-shell").hidden = false;
    updateUser(user);
    const page = location.hash.slice(1);
    switchPage(page || "home");
    try {
      await loadAppData();
    } catch (error) {
      notify(error.message, true);
    }
    connectLiveUpdates();
  }

  function connectLiveUpdates() {
    if (state.socket || !window.io) return;
    state.socket = window.io({ withCredentials: true, transports: ["polling"] });
    state.socket.on("connect", () => {
      if (state.activeConversation) {
        state.socket.emit("conversation:join", state.activeConversation.id);
      }
    });
    state.socket.on("message:new", (message) => {
      const conversation = state.conversations.find((row) => row.id === message.conversationId);
      if (!conversation) {
        loadAppData().catch((error) => notify(error.message, true));
        return;
      }
      conversation.lastMessage = message;
      if (state.activeConversation?.id === message.conversationId) {
        const exists = state.activeConversation.messages.some((item) => item.id === message.id);
        if (!exists) state.activeConversation.messages.push(message);
        renderMessages(state.activeConversation.messages);
        api(`/api/conversations/${encodeURIComponent(message.conversationId)}/read`, "POST", {})
          .catch((error) => notify(error.message, true));
      } else if (message.senderId !== state.user.id) {
        conversation.unread = Number(conversation.unread || 0) + 1;
      }
      renderConversations($("#global-search").value.trim());
    });
    state.socket.on("conversations:changed", () => loadAppData().catch((error) => notify(error.message, true)));
    state.socket.on("contacts:changed", () => loadAppData().catch((error) => notify(error.message, true)));
    state.socket.on("statuses:changed", () => {
      loadAppData().catch((error) => notify(error.message, true));
      if (state.activeStatus) {
        loadStatusInteractions(state.activeStatus.id).catch((error) => {
          if (state.activeStatus) setStatusViewerNotice(error.message);
        });
      }
    });
    state.socket.on("connect_error", () => notify("Live connection is reconnecting. Check your internet connection."));
  }

  function fileAsDataUrl(file, maxBytes) {
    if (!file || !file.type.startsWith("image/")) return Promise.reject(new Error("Choose an image file."));
    if (file.size > maxBytes) return Promise.reject(new Error("That image is too large."));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read that image."));
      reader.readAsDataURL(file);
    });
  }

  document.querySelectorAll("[data-auth-mode]").forEach((button) => {
    button.addEventListener("click", () => setAuthScreen(button.dataset.authMode));
  });

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const { user } = await api("/api/auth/login", "POST", values);
      await enterApp(user);
    } catch (error) {
      if (error.verificationRequired) {
        $("#verify-form").elements.email.value = error.email || values.email;
        setAuthScreen("verify", error.message);
      } else {
        $("#auth-notice").textContent = error.message;
      }
    }
  });

  $("#register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await api("/api/auth/register", "POST", values);
      $("#verify-form").elements.email.value = result.email || values.email;
      setAuthScreen("verify", "We sent a code to your email. Enter it below to finish creating your account.");
    } catch (error) {
      if (error.verificationRequired && error.email) {
        $("#verify-form").elements.email.value = error.email;
        setAuthScreen("verify", error.message);
      } else {
        $("#auth-notice").textContent = error.message;
      }
    }
  });

  $("#verify-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const { user, welcomeEmailSent } = await api("/api/auth/verification/confirm", "POST", values);
      await enterApp(user);
      notify(welcomeEmailSent ? "Your account is ready. Welcome to Luma!" : "Your account is ready. We could not send the welcome email.");
    } catch (error) {
      $("#auth-notice").textContent = error.message;
    }
  });

  $("#resend-code").addEventListener("click", async () => {
    const email = $("#verify-form").elements.email.value.trim();
    try {
      const result = await api("/api/auth/verification/resend", "POST", { email });
      $("#auth-notice").textContent = result.message;
    } catch (error) {
      $("#auth-notice").textContent = error.message;
    }
  });

  document.querySelectorAll("[data-page]").forEach((button) => {
    button.addEventListener("click", () => switchPage(button.dataset.page));
  });
  window.addEventListener("popstate", () => switchPage(location.hash.slice(1) || "home", false));

  document.querySelectorAll("[data-open-conversation]").forEach((button) => {
    button.addEventListener("click", () => openConversation(button.dataset.openConversation));
  });

  $("#global-search").addEventListener("input", (event) => {
    renderConversations(event.target.value.trim());
    $("#chat-search").value = event.target.value;
  });
  $("#chat-search").addEventListener("input", (event) => renderConversations(event.target.value.trim()));
  $("#chat-back").addEventListener("click", () => {
    $("#chat-workspace").classList.remove("has-chat");
    state.activeConversation = null;
    $("#chat-empty").hidden = false;
    $("#chat-header").hidden = true;
    $("#message-form").hidden = true;
    $("#message-list").replaceChildren();
  });

  $("#message-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = $("#message-input").value.trim();
    const conversation = state.activeConversation;
    if (!body || !conversation) return;
    const submit = event.currentTarget.querySelector("button[type=submit]");
    submit.disabled = true;
    try {
      const { message } = await api(`/api/conversations/${encodeURIComponent(conversation.id)}/messages`, "POST", { body });
      if (!conversation.messages.some((item) => item.id === message.id)) conversation.messages.push(message);
      $("#message-input").value = "";
      renderMessages(conversation.messages);
      await loadAppData();
    } catch (error) {
      notify(error.message, true);
    } finally {
      submit.disabled = false;
    }
  });

  $("#create-status").addEventListener("click", () => $("#status-dialog").showModal());
  $("#status-strip").addEventListener("click", (event) => {
    const ownStatusCard = event.target.closest(".status-card.own");
    if (!ownStatusCard) return;
    if (ownStatusCard.dataset.openStatus) openStatus(ownStatusCard.dataset.openStatus);
    else switchPage("statuses");
  });
  $("#status-page-list").addEventListener("click", (event) => {
    const card = event.target.closest("[data-open-status]");
    if (card) openStatus(card.dataset.openStatus);
  });
  $("#status-page-list").addEventListener("keydown", (event) => {
    const card = event.target.closest("[data-open-status]");
    if (!card || !["Enter", " "].includes(event.key)) return;
    event.preventDefault();
    openStatus(card.dataset.openStatus);
  });
  $("#close-status-viewer").addEventListener("click", () => $("#status-viewer-dialog").close());
  $("#status-viewer-dialog").addEventListener("close", () => {
    state.activeStatus = null;
    state.statusInteractions = null;
    state.statusInteractionVersion += 1;
    $("#status-reply-input").value = "";
  });
  $("#status-reaction-buttons").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-status-reaction]");
    const statusId = state.activeStatus?.id;
    if (!button || !statusId) return;
    button.disabled = true;
    try {
      if (state.statusInteractions?.myReaction === button.dataset.statusReaction) {
        await api(`/api/statuses/${encodeURIComponent(statusId)}/reaction`, "DELETE");
      } else {
        await api(`/api/statuses/${encodeURIComponent(statusId)}/reactions`, "POST", {
          reaction: button.dataset.statusReaction
        });
      }
      await loadStatusInteractions(statusId);
    } catch (error) {
      setStatusViewerNotice(error.message);
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });
  $("#status-reply-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const statusId = state.activeStatus?.id;
    const body = $("#status-reply-input").value.trim();
    if (!statusId || !body) return;
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api(`/api/statuses/${encodeURIComponent(statusId)}/replies`, "POST", { body });
      $("#status-reply-input").value = "";
      await loadStatusInteractions(statusId);
      setStatusViewerNotice("Your reply was sent privately to the status owner.", true);
    } catch (error) {
      setStatusViewerNotice(error.message);
    } finally {
      submit.disabled = false;
    }
  });
  document.querySelectorAll("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => $("#status-dialog").close());
  });
  $("#status-image").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      state.pendingStatusImage = await fileAsDataUrl(file, 5 * 1024 * 1024);
      $("#status-image-name").textContent = file.name;
    } catch (error) {
      state.pendingStatusImage = null;
      event.target.value = "";
      $("#status-image-name").textContent = error.message;
    }
  });
  $("#status-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const text = $("#status-text").value.trim();
    if (!text && !state.pendingStatusImage) {
      notify("Add a thought or a photo before sharing.", true);
      return;
    }
    try {
      const { status } = await api("/api/statuses", "POST", {
        text,
        image: state.pendingStatusImage,
        audience: $("#status-audience").value
      });
      state.statuses = [status, ...state.statuses.filter((item) => item.id !== status.id)];
      renderStatuses();
      renderStatusesPage();
      form.reset();
      state.pendingStatusImage = null;
      $("#status-image-name").textContent = "Optional · up to 5 MB";
      updateStatusAudienceNote();
      $("#status-dialog").close();
      switchPage("statuses");
      notify("Your status has been shared.");
    } catch (error) {
      notify(error.message, true);
    }
  });

  const statusAudienceNotes = {
    friends: "You and your Luma friends can view this status.",
    "only-me": "Only you can view this status.",
    everyone: "You and everyone on Luma can view this status."
  };
  function updateStatusAudienceNote() {
    $("#status-audience-note").textContent = statusAudienceNotes[$("#status-audience").value];
  }
  $("#status-audience").addEventListener("change", updateStatusAudienceNote);
  updateStatusAudienceNote();

  let searchTimer;
  $("#people-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    const query = $("#people-search").value.trim();
    const version = ++state.peopleSearchVersion;
    if (query.length < 2) {
      renderPeopleResults([]);
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        if (looksLikePhoneSearch(query)) {
          const { results } = await api("/api/users/lookup-phones", "POST", { phones: [query] });
          if (version === state.peopleSearchVersion) {
            renderPhoneLookupResults($("#people-results"), [{
              name: "",
              phoneResults: [{ phone: query, ...results[0] }]
            }]);
          }
        } else {
          const { users } = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
          if (version === state.peopleSearchVersion) renderPeopleResults(users);
        }
      } catch (error) {
        if (version === state.peopleSearchVersion) notify(error.message, true);
      }
    }, 250);
  });
  async function handlePeopleAction(event) {
    const button = event.target.closest("[data-add-person], [data-invite-name], [data-open-conversation]");
    if (!button) return;
    if (button.dataset.addPerson) {
      await addPerson(button);
    } else if (button.dataset.inviteName !== undefined) {
      await shareInvite(button.dataset.inviteName);
    } else {
      await openConversation(button.dataset.openConversation);
    }
  }
  $("#people-results").addEventListener("click", handlePeopleAction);
  $("#phone-contact-results").addEventListener("click", handlePeopleAction);

  const phoneContactPicker = $("#phone-contact-picker");
  if (!getPhoneLookupSupport()) {
    phoneContactPicker.disabled = true;
    $("#phone-contact-support").textContent = "This browser cannot open your contacts. You can still search a phone number below.";
  }
  phoneContactPicker.addEventListener("click", async () => {
    phoneContactPicker.disabled = true;
    try {
      const selected = await navigator.contacts.select(["name", "tel"], { multiple: true });
      const groups = selected.map((contact) => ({
        name: Array.isArray(contact.name) ? contact.name.find((value) => typeof value === "string" && value.trim())?.trim() || "" : "",
        phoneResults: (Array.isArray(contact.tel) ? contact.tel : [])
          .filter((phone) => typeof phone === "string" && phone.trim())
          .map((phone) => ({ phone: phone.trim() }))
      })).filter((group) => group.phoneResults.length);
      const entries = groups.flatMap((group) => group.phoneResults);
      if (!entries.length) {
        $("#phone-contact-support").textContent = "No phone numbers were selected.";
        return;
      }
      if (entries.length > 500) {
        $("#phone-contact-support").textContent = "Choose no more than 500 phone numbers at a time.";
        return;
      }
      const { results } = await api("/api/users/lookup-phones", "POST", {
        phones: entries.map((entry) => entry.phone)
      });
      results.forEach((result) => {
        if (entries[result.index]) entries[result.index].status = result.status;
        if (entries[result.index] && result.user) entries[result.index].user = result.user;
      });
      state.phoneContactGroups = groups;
      renderPhoneContactGroups();
      $("#phone-contact-support").textContent = `Checked ${entries.length} selected phone number${entries.length === 1 ? "" : "s"}. Your phone contacts are not saved to Luma.`;
    } catch (error) {
      if (error.name !== "AbortError") notify(error.message || "Could not check the selected contacts.", true);
    } finally {
      phoneContactPicker.disabled = !getPhoneLookupSupport();
    }
  });

  $("#contacts-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-conversation]");
    if (button) openConversation(button.dataset.openConversation);
  });
  $("#friend-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-conversation]");
    if (button) openConversation(button.dataset.openConversation);
  });
  $("#conversation-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-conversation]");
    if (button) openConversation(button.dataset.openConversation);
  });
  $("#chat-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-open-conversation]");
    if (button) openConversation(button.dataset.openConversation);
  });

  $("#profile-picture").addEventListener("change", async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      state.pendingAvatar = await fileAsDataUrl(file, 5 * 1024 * 1024);
      setAvatar($("#profile-avatar"), state.user.name, state.pendingAvatar);
      $("#picture-name").textContent = file.name;
    } catch (error) {
      state.pendingAvatar = undefined;
      event.target.value = "";
      notify(error.message, true);
    }
  });
  $("#profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = {
      name: $("#profile-name").value.trim(),
      about: $("#profile-about").value.trim()
    };
    if (state.pendingAvatar !== undefined) body.avatar = state.pendingAvatar;
    const button = event.currentTarget.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const { user } = await api("/api/profile", "PUT", body);
      state.pendingAvatar = undefined;
      updateUser(user);
      $("#picture-name").textContent = "Your profile photo";
      await loadAppData();
      notify("Your profile has been saved.");
    } catch (error) {
      notify(error.message, true);
    } finally {
      button.disabled = false;
    }
  });
  $("#signout-button").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", "POST", {});
      state.socket?.disconnect();
      state.socket = null;
      state.user = null;
      state.phoneContactGroups = [];
      $("#phone-contact-results").replaceChildren();
      setAuthScreen("login", "You have signed out.");
    } catch (error) {
      notify(error.message, true);
    }
  });

  const appTopbar = $(".app-topbar");
  const updatePinnedHeader = () => {
    appTopbar.classList.toggle("is-pinned", appTopbar.getBoundingClientRect().top <= 1);
  };
  window.addEventListener("scroll", updatePinnedHeader, { passive: true });
  window.addEventListener("resize", updatePinnedHeader);
  updatePinnedHeader();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.installPrompt = event;
    $("#install-button").hidden = false;
  });
  $("#install-button").addEventListener("click", async () => {
    if (!state.installPrompt) {
      notify("To install, use your browser menu and choose “Add to Home Screen” or “Install app”.");
      return;
    }
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    $("#install-button").hidden = true;
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js").catch((error) => {
      console.error("Could not register the Luma app service worker:", error);
    });
  }

  (async () => {
    $("#app-shell").hidden = true;
    $("#auth-screen").hidden = false;
    try {
      const { user } = await api("/api/auth/me");
      await enterApp(user);
    } catch (error) {
      setAuthScreen("login", error.status === 401 ? "" : error.message);
    }
  })();
  window.populateCountrySelect($("#register-country"))
    .catch((error) => { $("#auth-notice").textContent = error.message; });
})();
