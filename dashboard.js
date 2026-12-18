const appNotice = document.querySelector("#app-notice");
const chatList = document.querySelector("#chat-list");
const chatSearch = document.querySelector("#chat-search");
const activeName = document.querySelector("#active-name");
const activePresence = document.querySelector("#active-presence");
const activeAvatar = document.querySelector("#active-avatar");
const messageList = document.querySelector("#message-list");
const messageForm = document.querySelector("#message-form");
const messageInput = document.querySelector("#message-input");
const emptyList = document.querySelector("#empty-list");
const chatCount = document.querySelector("#chat-count");
const statusList = document.querySelector("#status-list");
const statusDialog = document.querySelector("#status-dialog");
const statusForm = document.querySelector("#status-form");
const statusText = document.querySelector("#status-text");
const statusImage = document.querySelector("#status-image");
const statusError = document.querySelector("#status-error");
const statusViewer = document.querySelector("#status-viewer");
const statusViewName = document.querySelector("#status-view-name");
const statusViewAvatar = document.querySelector("#status-view-avatar");
const statusViewContent = document.querySelector("#status-view-content");
const statusViewTime = document.querySelector("#status-view-time");
const pictureViewer = document.querySelector("#picture-viewer");
const pictureViewerName = document.querySelector("#picture-viewer-name");
const pictureViewerImage = document.querySelector("#picture-viewer-image");
const pictureViewerFallback = document.querySelector("#picture-viewer-fallback");
const callDialog = document.querySelector("#call-dialog");
const callTitle = document.querySelector("#call-title");
const callStatus = document.querySelector("#call-status");
const callRemoteAvatar = document.querySelector("#call-remote-avatar");
const callRemoteName = document.querySelector("#call-remote-name");
const remoteVideo = document.querySelector("#call-remote-video");
const remoteAudio = document.querySelector("#call-remote-audio");
const remotePlaceholder = document.querySelector("#remote-placeholder");
const remotePlaceholderBadge = document.querySelector("#remote-placeholder-badge");
const localVideo = document.querySelector("#call-local-video");
const cameraPlaceholder = document.querySelector("#camera-placeholder");
const screenShareTile = document.querySelector("#screen-share-tile");
const screenShareVideo = document.querySelector("#screen-share-video");
const toggleMicrophoneButton = document.querySelector("#toggle-microphone");
const toggleCameraButton = document.querySelector("#toggle-camera");
const toggleProfileAvatarButton = document.querySelector("#toggle-profile-avatar");
const shareScreenButton = document.querySelector("#share-screen");
const localVideoLabel = document.querySelector("#local-video-label");
const remoteProfileAvatarBadge = document.querySelector("#remote-profile-avatar-badge");
const cameraEffectsCheckbox = document.querySelector("#allow-camera-effects");
const cameraFilterLabel = document.querySelector("#camera-filter-label");
const cameraFilterSelect = document.querySelector("#camera-filter");
const callReactionFeedback = document.querySelector("#call-reaction-feedback");
const incomingCallDialog = document.querySelector("#incoming-call-dialog");
const incomingCallTitle = document.querySelector("#incoming-call-title");
const incomingCallMode = document.querySelector("#incoming-call-mode");
const acceptIncomingButton = document.querySelector("#accept-incoming-call");
const rejectIncomingButton = document.querySelector("#reject-incoming-call");
const settingsView = document.querySelector("#settings-view");
const settingsHeading = document.querySelector("#settings-heading");
const settingsAvatar = document.querySelector("#settings-avatar");
const profileDisplayName = document.querySelector("#profile-display-name");
const profileAboutDisplay = document.querySelector("#profile-about");
const settingsSearch = document.querySelector("#settings-search");
const notificationBanner = document.querySelector("#notification-banner");
const settingsList = document.querySelector("#settings-list");
const settingsEmpty = document.querySelector("#settings-empty");
const openSettingsButton = document.querySelector("#open-settings");
const sidebarProfileAvatar = document.querySelector("#sidebar-profile-avatar");

const conversations = [];
let currentUser = null;
let currentSettings = {};
let activeConversation = null;
let activeFilter = "all";
let statuses = [];
let viewedStatus = null;
let activeCall = null;
let socket = null;
let notificationPromptDismissed = false;
let selectionVersion = 0;

function initialsFor(name) {
  return String(name || "").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "LF";
}

function formatTime(timestamp) {
  if (!timestamp) return "";
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(timestamp));
}

function apiError(result, response) {
  return new Error(result.error || `The server returned ${response.status}.`);
}

async function api(url, method = "GET", body) {
  const options = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const text = await response.text();
  let result = {};
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error("The server returned an unreadable response.");
    }
  }
  if (response.status === 401) {
    window.location.assign("/getstart");
    throw new Error("Your session expired. Please log in again.");
  }
  if (!response.ok) throw apiError(result, response);
  return result;
}

function showNotice(message, isError = false) {
  appNotice.textContent = message;
  appNotice.classList.toggle("is-error", isError);
}

function renderAvatar(element, name, picture = null) {
  element.replaceChildren();
  element.classList.toggle("has-profile-image", Boolean(picture));
  if (picture) {
    const image = document.createElement("img");
    image.src = picture;
    image.alt = "";
    element.append(image);
  } else {
    element.textContent = initialsFor(name);
  }
}

function updateProfileDisplay(user = currentUser) {
  if (!user) return;
  currentUser = user;
  settingsHeading.textContent = user.name;
  profileDisplayName.textContent = user.name;
  profileAboutDisplay.textContent = user.about || "";
  renderAvatar(settingsAvatar, user.name, user.avatar);
  renderAvatar(sidebarProfileAvatar, user.name, user.avatar);
  settingsAvatar.title = user.name;
  sidebarProfileAvatar.title = user.name;
  renderStatuses();
}

function bindPictureViewer(element, details) {
  element.classList.add("is-viewable-avatar");
  element.removeAttribute("aria-hidden");
  element.setAttribute("role", "button");
  element.tabIndex = 0;
  const open = (event) => {
    event.stopPropagation();
    const person = details();
    pictureViewerName.textContent = `${person.name}'s profile picture`;
    pictureViewerImage.hidden = !person.picture;
    pictureViewerFallback.hidden = Boolean(person.picture);
    pictureViewerFallback.textContent = initialsFor(person.name);
    if (person.picture) {
      pictureViewerImage.src = person.picture;
      pictureViewerImage.alt = `${person.name}'s profile picture`;
    } else {
      pictureViewerImage.removeAttribute("src");
      pictureViewerImage.alt = "";
    }
    pictureViewer.showModal();
  };
  element.addEventListener("click", open);
  element.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    open(event);
  });
}

function createAvatar(name, picture = null, extraClass = "") {
  const avatar = document.createElement("span");
  avatar.className = `avatar ${extraClass}`.trim();
  avatar.setAttribute("aria-hidden", "true");
  avatar.title = name;
  renderAvatar(avatar, name, picture);
  return avatar;
}

function normalizeConversation(row) {
  return {
    ...row,
    initials: initialsFor(row.name),
    color: row.kind === "direct" ? "#638f9b" : "#7d9d4e",
    presence: row.kind === "direct" ? "Luma contact" : `${row.members.length} members`,
    messages: []
  };
}

function lastMessage(conversation) {
  const recent = conversation.lastMessage;
  if (!recent) return { text: "Start a conversation", time: "", senderId: null };
  return {
    text: recent.body,
    time: formatTime(recent.createdAt),
    senderId: recent.senderId
  };
}

async function refreshConversations() {
  const { conversations: rows } = await api("/api/conversations");
  const old = new Map(conversations.map((conversation) => [conversation.id, conversation]));
  const updated = rows.map((row) => {
    const conversation = normalizeConversation(row);
    const previous = old.get(row.id);
    if (previous) conversation.messages = previous.messages;
    return conversation;
  });
  conversations.splice(0, conversations.length, ...updated);
  if (activeConversation) {
    activeConversation = conversations.find((conversation) => conversation.id === activeConversation.id) || null;
    if (activeConversation) {
      activeName.textContent = activeConversation.name;
      activePresence.textContent = activeConversation.presence;
      renderAvatar(activeAvatar, activeConversation.name, activeConversation.avatar);
      renderMessages();
    }
  }
  if (!activeConversation && conversations.length > 0) {
    messageInput.disabled = false;
    messageForm.querySelector('[type="submit"]').disabled = false;
    selectConversation(conversations[0].id);
  }
  renderChats();
}

function renderChats() {
  const query = chatSearch.value.trim().toLocaleLowerCase();
  const visible = conversations.filter((conversation) => {
    const recent = lastMessage(conversation);
    const matchesSearch = `${conversation.name} ${recent.text}`.toLocaleLowerCase().includes(query);
    const matchesFilter = activeFilter === "all"
      || (activeFilter === "unread" && conversation.unread > 0)
      || (activeFilter === "favorites" && conversation.favorite);
    return matchesSearch && matchesFilter;
  });
  chatList.replaceChildren();

  visible.forEach((conversation) => {
    const recent = lastMessage(conversation);
    const item = document.createElement("button");
    item.type = "button";
    item.className = `chat-item${activeConversation?.id === conversation.id ? " is-active" : ""}`;
    item.setAttribute("aria-label", `${conversation.name}. ${recent.text}`);
    item.append(createAvatar(conversation.name, conversation.avatar));

    const copy = document.createElement("span");
    copy.className = "chat-copy";
    const nameRow = document.createElement("span");
    nameRow.className = "chat-name-row";
    const name = document.createElement("span");
    name.className = "chat-name";
    name.textContent = conversation.name;
    const time = document.createElement("time");
    time.className = "chat-time";
    time.textContent = recent.time;
    nameRow.append(name, time);

    const previewRow = document.createElement("span");
    previewRow.className = "chat-preview-row";
    const preview = document.createElement("span");
    preview.className = "chat-preview";
    preview.textContent = recent.senderId === currentUser.id ? `You: ${recent.text}` : recent.text;
    previewRow.append(preview);
    if (conversation.unread > 0) {
      const unread = document.createElement("span");
      unread.className = "unread-count";
      unread.textContent = String(conversation.unread);
      previewRow.append(unread);
    }
    copy.append(nameRow, previewRow);
    item.append(copy);
    item.addEventListener("click", () => selectConversation(conversation.id));
    chatList.append(item);
  });

  emptyList.hidden = visible.length > 0;
  chatCount.textContent = `${conversations.length} chats`;
}

function renderMessages() {
  if (!activeConversation) {
    messageList.replaceChildren();
    return;
  }
  messageList.replaceChildren();
  const day = document.createElement("div");
  day.className = "day-divider";
  day.textContent = "Messages";
  messageList.append(day);

  activeConversation.messages.forEach((message) => {
    const mine = message.senderId === currentUser.id;
    const bubble = document.createElement("article");
    bubble.className = `message-bubble ${mine ? "from-me" : "from-them"}`;
    bubble.setAttribute("aria-label", `${mine ? "You" : message.senderName}, ${formatTime(message.createdAt)}`);
    const text = document.createElement("span");
    text.textContent = message.body;
    const time = document.createElement("time");
    time.className = "message-time";
    const readReceipts = currentSettings["read-receipts"] !== false;
    time.textContent = `${formatTime(message.createdAt)}${mine && readReceipts ? " ✓✓" : ""}`;
    bubble.append(text, time);
    messageList.append(bubble);
  });
  messageList.scrollTop = messageList.scrollHeight;
}

async function selectConversation(id, openOnMobile = true) {
  const conversation = conversations.find((item) => item.id === id);
  if (!conversation) {
    showNotice("That conversation is not available in your account.", true);
    return;
  }
  activeConversation = conversation;
  const currentSelection = ++selectionVersion;
  activeConversation.unread = 0;
  activeName.textContent = conversation.name;
  activePresence.textContent = currentSettings["last-seen"] === false ? "" : conversation.presence;
  renderAvatar(activeAvatar, conversation.name, conversation.avatar);
  activeAvatar.title = `View ${conversation.name}'s profile picture`;
  activeAvatar.setAttribute("aria-label", `View ${conversation.name}'s profile picture`);
  document.querySelector("#toggle-favorite").setAttribute("aria-pressed", String(conversation.favorite));
  document.querySelector("#toggle-favorite").querySelector("span:last-child").textContent = conversation.favorite ? "Favorited" : "Favorite";
  document.querySelector("#start-voice-call").disabled = conversation.kind !== "direct";
  document.querySelector("#start-video-call").disabled = conversation.kind !== "direct";
  renderChats();
  renderMessages();
  if (openOnMobile) document.body.classList.add("show-chat");

  try {
    if (socket?.connected) {
      socket.emit("conversation:join", id, (result) => {
        if (!result?.ok) showNotice(result?.error || "Could not join this live conversation.", true);
      });
    }
    const { messages } = await api(`/api/conversations/${encodeURIComponent(id)}/messages`);
    if (currentSelection !== selectionVersion) return;
    conversation.messages = messages;
    renderMessages();
    await api(`/api/conversations/${encodeURIComponent(id)}/read`, "POST", {});
    await refreshConversations();
  } catch (error) {
    showNotice(error.message, true);
  }
}

function mapStatus(status) {
  return {
    id: status.id,
    userId: status.user_id,
    name: status.name,
    avatar: status.avatar,
    text: status.text,
    image: status.image_data,
    audience: status.audience,
    createdAt: status.created_at,
    expiresAt: status.expires_at
  };
}

async function refreshStatuses() {
  const { statuses: rows } = await api("/api/statuses");
  statuses = rows.map(mapStatus);
  renderStatuses();
}

function relativeTime(timestamp) {
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return "Yesterday";
}

function renderStatuses() {
  if (!statusList || !currentUser) return;
  statusList.replaceChildren();
  const latest = new Map();
  statuses.forEach((status) => {
    const previous = latest.get(status.userId);
    if (!previous || previous.createdAt < status.createdAt) latest.set(status.userId, status);
  });
  const myStatus = latest.get(currentUser.id);
  const myButton = document.createElement("button");
  myButton.type = "button";
  myButton.className = `status-person${myStatus ? " has-story" : ""}`;
  myButton.setAttribute("aria-label", myStatus ? "View your status" : "Create your status");
  const ownRing = document.createElement("span");
  ownRing.className = `status-ring own-status-ring${myStatus ? " has-story" : ""}`;
  ownRing.append(createAvatar(currentUser.name, currentUser.avatar, "is-own"));
  const ownLabel = document.createElement("span");
  ownLabel.className = "status-person-label";
  ownLabel.textContent = "My status";
  myButton.append(ownRing, ownLabel);
  myButton.addEventListener("click", () => myStatus ? viewStatus(myStatus) : openStatusComposer());
  statusList.append(myButton);

  [...latest.values()].filter((status) => status.userId !== currentUser.id).forEach((status) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status-person has-story";
    button.setAttribute("aria-label", `View ${status.name}'s status`);
    const ring = document.createElement("span");
    ring.className = "status-ring";
    ring.append(createAvatar(status.name, status.avatar));
    const label = document.createElement("span");
    label.className = "status-person-label";
    label.textContent = status.name.split(" ")[0];
    button.append(ring, label);
    button.addEventListener("click", () => viewStatus(status));
    statusList.append(button);
  });
}

function openStatusComposer() {
  statusForm.reset();
  statusError.textContent = "";
  statusDialog.showModal();
  statusText.focus();
}

function viewStatus(status) {
  viewedStatus = status;
  statusViewName.textContent = status.name || "Your status";
  const audience = status.audience
    ? ` · ${status.audience === "only-me" ? "Only me" : status.audience === "everyone" ? "Everyone" : "My friends"}`
    : "";
  statusViewTime.textContent = `${relativeTime(status.createdAt)}${audience}`;
  renderAvatar(statusViewAvatar, status.name || currentUser.name, status.avatar);
  statusViewContent.replaceChildren();
  statusViewContent.classList.toggle("has-photo", Boolean(status.image));
  if (status.image) {
    const image = document.createElement("img");
    image.src = status.image;
    image.alt = status.text || "Shared status photo";
    statusViewContent.append(image);
  }
  if (status.text) {
    const text = document.createElement("p");
    text.textContent = status.text;
    statusViewContent.append(text);
  }
  statusViewer.showModal();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error("That image could not be read.")));
    reader.readAsDataURL(file);
  });
}

async function submitStatus(event) {
  event.preventDefault();
  const text = statusText.value.trim();
  const file = statusImage.files?.[0];
  if (!text && !file) {
    statusError.textContent = "Add a message or choose a photo to share.";
    return;
  }
  if (file && !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    statusError.textContent = "Choose a JPG, PNG, WebP or GIF image.";
    return;
  }
  if (file && file.size > 5 * 1024 * 1024) {
    statusError.textContent = "That image is larger than 5 MB.";
    return;
  }
  const submit = statusForm.querySelector('[type="submit"]');
  submit.disabled = true;
  statusError.textContent = "";
  try {
    const image = file ? await readFileAsDataUrl(file) : null;
    await api("/api/statuses", "POST", {
      text,
      image,
      audience: currentSettings["status-audience"] || "friends"
    });
    await refreshStatuses();
    statusDialog.close();
  } catch (error) {
    statusError.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
}

function filterSettings() {
  const query = settingsSearch.value.trim().toLocaleLowerCase();
  let visibleCount = 0;
  document.querySelectorAll(".settings-item").forEach((item) => {
    const matches = `${item.textContent} ${item.dataset.search || ""}`.toLocaleLowerCase().includes(query);
    item.hidden = !matches;
    if (matches) visibleCount += 1;
  });
  settingsEmpty.hidden = visibleCount > 0;
}

function openSettings() {
  if (!currentUser) {
    showNotice("Your account details have not loaded. Refresh and try again.", true);
    return;
  }
  settingsView.hidden = false;
  settingsHeading.textContent = currentUser.name;
  settingsSearch.value = "";
  notificationBanner.hidden = notificationPromptDismissed;
  settingsList.hidden = false;
  filterSettings();
  settingsView.scrollTop = 0;
  document.querySelector("#close-settings").focus();
}

function closeSettings() {
  settingsView.hidden = true;
  openSettingsButton.focus();
}

async function logout() {
  try {
    await api("/api/auth/logout", "POST", {});
    window.location.assign("/getstart");
  } catch (error) {
    showNotice(error.message, true);
  }
}

function setCallStatus(message) {
  callStatus.textContent = message;
}

function updateCallControls() {
  const audioTrack = activeCall?.localStream?.getAudioTracks().find((track) => track.readyState === "live");
  const videoTrack = activeCall?.localStream?.getVideoTracks().find((track) => track.readyState === "live");
  const microphoneOn = Boolean(audioTrack && audioTrack.enabled && audioTrack.readyState === "live");
  const cameraOn = Boolean(videoTrack && videoTrack.enabled && videoTrack.readyState === "live");
  toggleMicrophoneButton.setAttribute("aria-pressed", String(microphoneOn));
  toggleMicrophoneButton.querySelector("span:last-child").textContent = microphoneOn ? "Mic on" : "Mic off";
  toggleCameraButton.setAttribute("aria-pressed", String(cameraOn));
  toggleCameraButton.querySelector("span:last-child").textContent = cameraOn ? "Camera on" : "Camera off";
  toggleCameraButton.disabled = !activeCall
    || activeCall.mode !== "video"
    || Boolean(activeCall.profileAvatarEnabled)
    || Boolean(activeCall.cameraStarting);
  toggleProfileAvatarButton.setAttribute("aria-pressed", String(Boolean(activeCall?.profileAvatarEnabled)));
  toggleProfileAvatarButton.querySelector("span:last-child").textContent = activeCall?.profileAvatarEnabled
    ? "Avatar on"
    : currentUser?.avatar
      ? "Profile avatar"
      : "Add profile picture";
  toggleProfileAvatarButton.title = currentUser?.avatar
    ? "Share your profile photo as a clearly labeled static avatar."
    : "Add a profile picture in Profile settings to enable this mode.";
  toggleProfileAvatarButton.disabled = !activeCall
    || activeCall.mode !== "video"
    || !activeCall.callId
    || !activeCall.peer
    || !currentUser?.avatar;
  shareScreenButton.setAttribute("aria-pressed", String(Boolean(activeCall?.screenStream)));
  shareScreenButton.querySelector("span:last-child").textContent = activeCall?.screenStream ? "Stop sharing" : "Share screen";
}

function setLocalVideo() {
  const cameraTrack = activeCall?.localStream?.getVideoTracks().find((track) => track.readyState === "live");
  const cameraOn = Boolean(cameraTrack && cameraTrack.enabled && cameraTrack.readyState === "live");
  const avatarStream = activeCall?.profileAvatarEnabled ? activeCall.profileAvatarStream : null;
  const previewStream = avatarStream || (cameraOn ? activeCall.localStream : null);
  const hasVideo = Boolean(previewStream);
  localVideo.srcObject = previewStream;
  localVideo.hidden = !hasVideo;
  cameraPlaceholder.hidden = hasVideo;
  localVideoLabel.textContent = avatarStream
    ? "Profile avatar · static"
    : cameraOn
      ? "You · live camera"
      : "Camera off";
  if (cameraTrack) {
    cameraTrack.onended = () => {
      if (activeCall?.localStream?.getVideoTracks().includes(cameraTrack)) {
        setLocalVideo();
        updateCallControls();
        setCallStatus("The camera disconnected. End and restart the video call to reconnect it.");
      }
    };
  }
  if (hasVideo && localVideo.paused) {
    localVideo.play().catch(() => {
      if (activeCall && localVideo.srcObject === previewStream) {
        setCallStatus("Your camera is on, but the local preview could not start.");
      }
    });
  }
}

async function createProfileAvatarStream(call) {
  if (!currentUser.avatar) throw new Error("Add a profile picture before using profile avatar mode.");
  if (typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    throw new Error("Your browser cannot share a profile avatar as video.");
  }
  const image = new Image();
  image.src = currentUser.avatar;
  try {
    await image.decode();
  } catch {
    throw new Error("Your profile picture could not be loaded for this call.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not prepare the profile avatar.");
  const drawAvatar = () => {
    context.fillStyle = "#10191e";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const diameter = 300;
    const x = (canvas.width - diameter) / 2;
    const y = 42;
    context.save();
    context.beginPath();
    context.arc(canvas.width / 2, y + diameter / 2, diameter / 2, 0, Math.PI * 2);
    context.clip();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const sourceX = (image.naturalWidth - side) / 2;
    const sourceY = (image.naturalHeight - side) / 2;
    context.drawImage(image, sourceX, sourceY, side, side, x, y, diameter, diameter);
    context.restore();
    context.fillStyle = "#1b2b31";
    context.fillRect(90, 385, 460, 48);
    context.fillStyle = "#c9ef77";
    context.font = "600 20px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText("PROFILE AVATAR · STATIC", canvas.width / 2, 409);
  };
  drawAvatar();
  call.profileAvatarStream = canvas.captureStream(1);
  call.profileAvatarTimer = window.setInterval(drawAvatar, 1000);
  return call.profileAvatarStream;
}

function setRemoteStream(stream) {
  remoteAudio.srcObject = stream;
  remoteVideo.srcObject = stream;
  const hasVideo = stream.getVideoTracks().length > 0;
  remoteVideo.hidden = !hasVideo;
  callRemoteAvatar.hidden = hasVideo;
  remotePlaceholder.hidden = hasVideo;
  remotePlaceholderBadge.hidden = hasVideo;
}

function socketRequest(eventName, payload) {
  if (!socket?.connected) return Promise.reject(new Error("Live connection is unavailable. Try again in a moment."));
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("The live server did not respond.")), 10000);
    socket.emit(eventName, payload, (response) => {
      window.clearTimeout(timeout);
      if (!response?.ok) reject(new Error(response?.error || "The live request failed."));
      else resolve(response);
    });
  });
}

function sendCallSignal(type, data) {
  if (!activeCall?.callId || !socket?.connected) return;
  socket.emit("call:signal", { callId: activeCall.callId, type, data });
}

function getVideoSender(call) {
  if (!call?.peer) return null;
  return call.peer.getSenders().find((sender) => sender.track?.kind === "video")
    || call.peer.getTransceivers().find((transceiver) => transceiver.receiver.track.kind === "video")?.sender
    || null;
}

function createPeerConnection(call) {
  const peer = new RTCPeerConnection({ iceServers: call.iceServers });
  call.peer = peer;
  call.remoteStream = new MediaStream();
  peer.ontrack = (event) => {
    event.streams[0]?.getTracks().forEach((track) => {
      if (!call.remoteStream.getTracks().some((existing) => existing.id === track.id)) call.remoteStream.addTrack(track);
    });
    setRemoteStream(call.remoteStream);
  };
  peer.onicecandidate = (event) => {
    if (event.candidate) sendCallSignal("ice", event.candidate.toJSON());
  };
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === "connected") {
      setCallStatus(`Connected with ${call.person.name}.`);
      remotePlaceholderBadge.textContent = "Connected";
    } else if (peer.connectionState === "failed") {
      setCallStatus("The connection failed. Check your network or TURN configuration.");
    } else if (peer.connectionState === "disconnected") {
      setCallStatus("The connection was interrupted. Waiting to reconnect...");
    }
  };
  const liveTracks = call.localStream.getTracks().filter((track) => track.readyState === "live");
  liveTracks.forEach((track) => peer.addTrack(track, call.localStream));
  if (call.mode === "video" && !liveTracks.some((track) => track.kind === "video")) {
    peer.addTransceiver("video", { direction: "sendrecv" });
  }
  updateCallControls();
  return peer;
}

async function flushIceCandidates(call) {
  for (const candidate of call.pendingCandidates.splice(0)) {
    await call.peer.addIceCandidate(new RTCIceCandidate(candidate));
  }
}

async function handleCallSignal({ callId, type, data }) {
  const call = activeCall;
  if (!call || call.callId !== callId || !call.peer) return;
  try {
    if (type === "ice") {
      if (call.peer.remoteDescription) await call.peer.addIceCandidate(new RTCIceCandidate(data));
      else call.pendingCandidates.push(data);
    } else if (type === "offer" && call.role === "callee") {
      await call.peer.setRemoteDescription(new RTCSessionDescription(data));
      await flushIceCandidates(call);
      const answer = await call.peer.createAnswer();
      await call.peer.setLocalDescription(answer);
      sendCallSignal("answer", call.peer.localDescription.toJSON());
    } else if (type === "answer" && call.role === "caller") {
      await call.peer.setRemoteDescription(new RTCSessionDescription(data));
      await flushIceCandidates(call);
    }
  } catch (error) {
    setCallStatus(`Call negotiation failed: ${error.message}`);
  }
}

async function loadIceServers() {
  const { iceServers } = await api("/api/webrtc-config");
  return iceServers;
}

async function beginCall(mode) {
  if (!activeConversation || activeConversation.kind !== "direct") return;
  if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
    showNotice("Voice and video calls are not supported by this browser.", true);
    return;
  }
  if (!socket?.connected) {
    showNotice("The live connection is unavailable. Try again in a moment.", true);
    return;
  }

  const conversation = activeConversation;
  const person = conversation.members.find((member) => member.id !== currentUser.id) || { name: conversation.name, avatar: conversation.avatar };
  activeCall = {
    role: "caller",
    mode,
    conversationId: conversation.id,
    person,
    callId: null,
    peer: null,
    localStream: null,
    remoteStream: null,
    screenStream: null,
    profileAvatarStream: null,
    profileAvatarTimer: null,
    profileAvatarEnabled: false,
    cameraStarting: false,
    pendingCandidates: [],
    iceServers: []
  };
  callTitle.textContent = mode === "video" ? "Video call" : "Voice call";
  callRemoteName.textContent = person.name;
  renderAvatar(callRemoteAvatar, person.name, person.avatar);
  callRemoteAvatar.hidden = false;
  remoteVideo.hidden = true;
  remoteProfileAvatarBadge.hidden = true;
  remotePlaceholder.hidden = false;
  remotePlaceholderBadge.hidden = false;
  remotePlaceholderBadge.textContent = "Ringing";
  remotePlaceholder.textContent = "Waiting for the other person to connect.";
  callReactionFeedback.textContent = "";
  callDialog.showModal();
  setCallStatus("Requesting microphone permission...");
  try {
    activeCall.iceServers = await loadIceServers();
    activeCall.localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: mode === "video"
    });
    setLocalVideo();
    updateCallControls();
    setCallStatus("Calling...");
    const result = await socketRequest("call:invite", { conversationId: conversation.id, mode });
    activeCall.callId = result.callId;
    updateCallControls();
    setCallStatus(`Ringing ${person.name}...`);
  } catch (error) {
    setCallStatus(error.message);
    showNotice(error.message, true);
    if (!activeCall?.callId) {
      window.setTimeout(() => {
        if (activeCall && !activeCall.callId) endCall(false);
      }, 2000);
    }
  }
}

async function acceptIncomingCall() {
  const call = activeCall;
  if (!call || call.role !== "callee") return;
  acceptIncomingButton.disabled = true;
  callStatus.textContent = "Requesting microphone permission...";
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      throw new Error("Voice and video calls are not supported by this browser.");
    }
    call.iceServers = await loadIceServers();
    call.localStream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.mode === "video"
    });
    createPeerConnection(call);
    setLocalVideo();
    updateCallControls();
    await socketRequest("call:accept", { callId: call.callId });
    incomingCallDialog.close();
    callDialog.showModal();
    setCallStatus("Connecting...");
    remotePlaceholderBadge.textContent = "Connecting";
  } catch (error) {
    callStatus.textContent = error.message;
    try {
      await socketRequest("call:reject", { callId: call.callId });
    } catch {
      callStatus.textContent = error.message;
    }
    cleanupCall();
    showNotice(error.message, true);
  } finally {
    acceptIncomingButton.disabled = false;
  }
}

async function rejectIncomingCall() {
  if (!activeCall?.callId) return;
  const call = activeCall;
  try {
    await socketRequest("call:reject", { callId: call.callId });
  } catch (error) {
    showNotice(error.message, true);
  }
  incomingCallDialog.close();
  cleanupCall();
}

async function handleCallAccepted() {
  const call = activeCall;
  if (!call || call.role !== "caller") return;
  try {
    createPeerConnection(call);
    const offer = await call.peer.createOffer();
    await call.peer.setLocalDescription(offer);
    sendCallSignal("offer", call.peer.localDescription.toJSON());
    setCallStatus("Connecting...");
    remotePlaceholderBadge.textContent = "Connecting";
  } catch (error) {
    setCallStatus(`Could not start the call: ${error.message}`);
  }
}

async function endCall(notifyServer = true) {
  const call = activeCall;
  if (notifyServer && call?.callId) {
    try {
      await socketRequest("call:end", { callId: call.callId });
    } catch (error) {
      showNotice(error.message, true);
    }
  }
  cleanupCall();
}

function cleanupCall() {
  const call = activeCall;
  activeCall = null;
  if (call?.peer) {
    call.peer.ontrack = null;
    call.peer.onicecandidate = null;
    call.peer.close();
  }
  [...(call?.localStream?.getTracks() || []), ...(call?.screenStream?.getTracks() || [])]
    .forEach((track) => track.stop());
  if (call?.profileAvatarTimer) window.clearInterval(call.profileAvatarTimer);
  call?.profileAvatarStream?.getTracks().forEach((track) => track.stop());
  localVideo.srcObject = null;
  remoteVideo.srcObject = null;
  remoteAudio.srcObject = null;
  screenShareVideo.srcObject = null;
  localVideo.hidden = true;
  remoteVideo.hidden = true;
  callRemoteAvatar.hidden = false;
  remoteProfileAvatarBadge.hidden = true;
  cameraPlaceholder.hidden = false;
  localVideoLabel.textContent = "You · live camera";
  screenShareTile.hidden = true;
  toggleMicrophoneButton.setAttribute("aria-pressed", "false");
  toggleCameraButton.setAttribute("aria-pressed", "false");
  toggleProfileAvatarButton.setAttribute("aria-pressed", "false");
  toggleProfileAvatarButton.disabled = true;
  shareScreenButton.setAttribute("aria-pressed", "false");
  if (callDialog.open) callDialog.close();
  if (incomingCallDialog.open) incomingCallDialog.close();
}

async function toggleTrack(kind) {
  if (kind === "video" && activeCall?.profileAvatarEnabled) {
    setCallStatus("Turn off profile avatar mode before changing your camera.");
    return;
  }
  const call = activeCall;
  const track = kind === "audio"
    ? call?.localStream?.getAudioTracks().find((item) => item.readyState === "live")
    : call?.localStream?.getVideoTracks().find((item) => item.readyState === "live");
  if (!track) {
    if (kind === "audio") {
      setCallStatus("No microphone is available.");
      return;
    }
    if (!call || call.mode !== "video" || !call.localStream) {
      setCallStatus("Camera is available during video calls.");
      return;
    }

    call.cameraStarting = true;
    updateCallControls();
    let cameraStream = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera access is not available in this browser.");
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      const cameraTrack = cameraStream.getVideoTracks()[0];
      if (!cameraTrack) throw new Error("The browser did not provide a camera track.");
      if (activeCall !== call) return;

      const sender = getVideoSender(call);
      if (sender) await sender.replaceTrack(cameraTrack);
      call.localStream.getVideoTracks().forEach((item) => {
        call.localStream.removeTrack(item);
        item.stop();
      });
      call.localStream.addTrack(cameraTrack);
      cameraStream = null;
      setLocalVideo();
      setCallStatus("Camera on.");
    } catch (error) {
      setCallStatus(`Could not access camera: ${error.message}`);
      showNotice(`Could not access camera: ${error.message}`, true);
    } finally {
      cameraStream?.getTracks().forEach((item) => item.stop());
      if (activeCall === call) {
        call.cameraStarting = false;
        updateCallControls();
      }
    }
    return;
  }
  track.enabled = !track.enabled;
  if (kind === "video") setLocalVideo();
  updateCallControls();
}

async function setProfileAvatarMode(enabled) {
  const call = activeCall;
  if (!call || call.mode !== "video" || !call.peer || !call.callId) {
    throw new Error("Profile avatar mode is available after a video call connects.");
  }
  if (enabled === call.profileAvatarEnabled) return;
  if (enabled && !currentUser.avatar) {
    throw new Error("Add a profile picture in Profile settings to use this mode.");
  }
  if (enabled && call.screenStream) await toggleScreenShare();
  if (enabled && !call.profileAvatarStream) await createProfileAvatarStream(call);

  const sender = getVideoSender(call);
  const cameraTrack = call.localStream.getVideoTracks().find((track) => track.readyState === "live") || null;
  const nextTrack = enabled ? call.profileAvatarStream?.getVideoTracks()[0] : cameraTrack;
  if (!sender || (enabled && !nextTrack)) throw new Error("The video connection is not ready to switch modes.");

  const previousTrack = sender.track;
  await sender.replaceTrack(nextTrack);
  try {
    await socketRequest("call:avatar-mode", { callId: call.callId, enabled });
  } catch (error) {
    await sender.replaceTrack(previousTrack);
    throw error;
  }

  call.profileAvatarEnabled = enabled;
  setLocalVideo();
  updateCallControls();
  setCallStatus(enabled
    ? "Your profile picture is being shared as a labeled static avatar. Your camera is not sent."
    : "Live camera video is back on.");
}

async function toggleScreenShare() {
  if (!activeCall || activeCall.mode !== "video") {
    setCallStatus("Screen sharing is available during video calls.");
    return;
  }
  if (activeCall.screenStream) {
    const cameraTrack = activeCall.localStream.getVideoTracks().find((track) => track.readyState === "live") || null;
    const sender = getVideoSender(activeCall);
    if (sender) await sender.replaceTrack(cameraTrack);
    activeCall.screenStream.getTracks().forEach((track) => track.stop());
    activeCall.screenStream = null;
    screenShareVideo.srcObject = null;
    screenShareTile.hidden = true;
    updateCallControls();
    setCallStatus("Screen sharing stopped.");
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    setCallStatus("Screen sharing is not available in this browser.");
    return;
  }
  try {
    if (activeCall.profileAvatarEnabled) await setProfileAvatarMode(false);
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const track = stream.getVideoTracks()[0];
    const sender = getVideoSender(activeCall);
    if (!track || !sender) {
      stream.getTracks().forEach((item) => item.stop());
      throw new Error("The video connection is not ready to share your screen.");
    }
    await sender.replaceTrack(track);
    activeCall.screenStream = stream;
    screenShareVideo.srcObject = stream;
    screenShareTile.hidden = false;
    track.addEventListener("ended", () => {
      if (activeCall?.screenStream === stream) toggleScreenShare();
    }, { once: true });
    updateCallControls();
    setCallStatus("Your screen is being shared.");
  } catch (error) {
    setCallStatus(error.message || "Screen sharing was cancelled.");
  }
}

function applyCameraFilter() {
  const filter = cameraEffectsCheckbox.checked ? cameraFilterSelect.value : "none";
  localVideo.classList.remove("filter-warm", "filter-mono", "filter-soft");
  if (filter !== "none") localVideo.classList.add(`filter-${filter}`);
}

function connectSocket() {
  if (typeof window.io !== "function") {
    showNotice("Socket.IO could not load. Refresh the page after starting the server.", true);
    return;
  }
  socket = window.io({ withCredentials: true, transports: ["polling"] });
  socket.on("connect", () => showNotice("Connected. Messages are live and saved to your account."));
  socket.on("connect_error", (error) => showNotice(error.message, true));
  socket.on("message:new", (message) => {
    const conversation = conversations.find((item) => item.id === message.conversationId);
    if (!conversation) {
      refreshConversations().catch((error) => showNotice(error.message, true));
      return;
    }
    if (!conversation.messages.some((item) => item.id === message.id)) conversation.messages.push(message);
    if (activeConversation?.id === conversation.id) {
      activeConversation = conversation;
      renderMessages();
      if (message.senderId !== currentUser.id) {
        api(`/api/conversations/${encodeURIComponent(conversation.id)}/read`, "POST", {})
          .catch((error) => showNotice(error.message, true));
      }
    }
    refreshConversations().catch((error) => showNotice(error.message, true));
  });
  socket.on("conversations:changed", () => refreshConversations().catch((error) => showNotice(error.message, true)));
  socket.on("contacts:changed", () => refreshConversations().catch((error) => showNotice(error.message, true)));
  socket.on("statuses:changed", () => refreshStatuses().catch((error) => showNotice(error.message, true)));
  socket.on("call:incoming", (call) => {
    if (activeCall) {
      socketRequest("call:reject", { callId: call.callId }).catch(() => {});
      return;
    }
    activeCall = {
      role: "callee",
      mode: call.mode,
      callId: call.callId,
      conversationId: call.conversationId,
      person: call.caller,
      peer: null,
      localStream: null,
      remoteStream: null,
      screenStream: null,
      profileAvatarStream: null,
      profileAvatarTimer: null,
      profileAvatarEnabled: false,
      cameraStarting: false,
      pendingCandidates: [],
      iceServers: []
    };
    incomingCallTitle.textContent = call.caller.name;
    incomingCallMode.textContent = call.mode === "video" ? "Incoming video call" : "Incoming voice call";
    callRemoteName.textContent = call.caller.name;
    renderAvatar(callRemoteAvatar, call.caller.name, call.caller.avatar);
    remoteProfileAvatarBadge.hidden = true;
    incomingCallDialog.showModal();
  });
  socket.on("call:accepted", () => handleCallAccepted());
  socket.on("call:accepted-elsewhere", ({ callId }) => {
    if (activeCall?.callId === callId && activeCall.role === "callee" && !activeCall.peer) cleanupCall();
  });
  socket.on("call:avatar-mode", ({ callId, enabled }) => {
    if (activeCall?.callId !== callId || typeof enabled !== "boolean") return;
    remoteProfileAvatarBadge.hidden = !enabled;
    remoteProfileAvatarBadge.textContent = `${activeCall.person.name} · profile avatar · static`;
    setCallStatus(enabled
      ? `${activeCall.person.name} is sharing a labeled static profile avatar.`
      : `${activeCall.person.name} switched back to live camera video.`);
  });
  socket.on("call:signal", (signal) => handleCallSignal(signal));
  socket.on("call:ended", ({ reason }) => {
    const messages = {
      rejected: "The call was declined.",
      "no-answer": "There was no answer.",
      disconnected: "The other person disconnected.",
      ended: "Call ended."
    };
    if (activeCall) showNotice(messages[reason] || "Call ended.");
    cleanupCall();
  });
  socket.on("disconnect", () => {
    if (activeCall) {
      showNotice("Live connection lost. The call ended.", true);
      cleanupCall();
    }
  });
}

document.querySelector("#open-settings").addEventListener("click", openSettings);
document.querySelector("#close-settings").addEventListener("click", closeSettings);
document.querySelector("#start-voice-call").addEventListener("click", () => beginCall("voice"));
document.querySelector("#start-video-call").addEventListener("click", () => beginCall("video"));
document.querySelector("#toggle-microphone").addEventListener("click", () => toggleTrack("audio"));
document.querySelector("#toggle-camera").addEventListener("click", () => toggleTrack("video"));
document.querySelector("#toggle-profile-avatar").addEventListener("click", async () => {
  try {
    await setProfileAvatarMode(!activeCall?.profileAvatarEnabled);
  } catch (error) {
    setCallStatus(error.message);
    showNotice(error.message, true);
  }
});
document.querySelector("#share-screen").addEventListener("click", toggleScreenShare);
document.querySelector("#close-call").addEventListener("click", () => endCall());
document.querySelector("#end-call").addEventListener("click", () => endCall());
document.querySelector("#accept-incoming-call").addEventListener("click", acceptIncomingCall);
document.querySelector("#reject-incoming-call").addEventListener("click", rejectIncomingCall);
callDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  endCall();
});
incomingCallDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  rejectIncomingCall();
});
cameraEffectsCheckbox.addEventListener("change", () => {
  cameraFilterLabel.hidden = !cameraEffectsCheckbox.checked;
  applyCameraFilter();
});
cameraFilterSelect.addEventListener("change", applyCameraFilter);
document.querySelectorAll("[data-call-reaction]").forEach((button) => {
  button.addEventListener("click", () => {
    callReactionFeedback.textContent = `You reacted ${button.dataset.callReaction}`;
  });
});
document.querySelector("#close-picture-viewer").addEventListener("click", () => pictureViewer.close());
bindPictureViewer(settingsAvatar, () => ({ name: currentUser.name, picture: currentUser.avatar }));
bindPictureViewer(activeAvatar, () => ({
  name: activeConversation?.name || currentUser.name,
  picture: activeConversation?.avatar || null
}));
bindPictureViewer(statusViewAvatar, () => ({
  name: viewedStatus?.name || currentUser.name,
  picture: viewedStatus?.avatar || null
}));
document.querySelectorAll(".settings-item").forEach((item) => {
  if (item.dataset.setting === "logout") item.addEventListener("click", logout);
});
settingsSearch.addEventListener("input", filterSettings);
document.querySelector("#open-notifications").addEventListener("click", () => window.location.assign("/notifications"));
document.querySelector("#dismiss-notifications").addEventListener("click", () => {
  notificationPromptDismissed = true;
  notificationBanner.hidden = true;
});
document.querySelector("#share-thought").addEventListener("click", openStatusComposer);
document.querySelector("#add-status").addEventListener("click", openStatusComposer);
document.querySelectorAll("[data-close-status]").forEach((button) => button.addEventListener("click", () => statusDialog.close()));
document.querySelectorAll("[data-close-viewer]").forEach((button) => button.addEventListener("click", () => statusViewer.close()));
statusForm.addEventListener("submit", submitStatus);

document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (settingsView.hidden) chatSearch.focus();
    else settingsSearch.focus();
  }
  if (event.key === "Escape" && !settingsView.hidden && !statusDialog.open && !statusViewer.open) closeSettings();
  if (event.key === "Enter" && event.target === messageInput && currentSettings["enter-to-send"] === false) {
    event.preventDefault();
  }
});

document.querySelectorAll(".filter-chip").forEach((button) => {
  button.addEventListener("click", () => {
    activeFilter = button.dataset.filter;
    document.querySelectorAll(".filter-chip").forEach((chip) => {
      const isActive = chip === button;
      chip.classList.toggle("is-active", isActive);
      chip.setAttribute("aria-pressed", String(isActive));
    });
    renderChats();
  });
});
document.querySelector("#toggle-favorite").addEventListener("click", async () => {
  if (!activeConversation) return;
  const favorite = !activeConversation.favorite;
  try {
    await api(`/api/conversations/${encodeURIComponent(activeConversation.id)}/favorite`, "PUT", { favorite });
    activeConversation.favorite = favorite;
    document.querySelector("#toggle-favorite").setAttribute("aria-pressed", String(favorite));
    document.querySelector("#toggle-favorite").querySelector("span:last-child").textContent = favorite ? "Favorited" : "Favorite";
    renderChats();
  } catch (error) {
    showNotice(error.message, true);
  }
});
chatSearch.addEventListener("input", renderChats);
document.querySelector("#back-to-chats").addEventListener("click", () => document.body.classList.remove("show-chat"));
messageForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const body = messageInput.value.trim();
  if (!body || !activeConversation) return;
  const submit = messageForm.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const { message } = await api(`/api/conversations/${encodeURIComponent(activeConversation.id)}/messages`, "POST", { body });
    if (!activeConversation.messages.some((item) => item.id === message.id)) activeConversation.messages.push(message);
    messageInput.value = "";
    renderChats();
    renderMessages();
    showNotice("Message sent and saved.");
    messageInput.focus();
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

async function initialize() {
  try {
    const [{ user }, { settings }, { conversations: rows }, { statuses: statusRows }] = await Promise.all([
      api("/api/auth/me"),
      api("/api/settings"),
      api("/api/conversations"),
      api("/api/statuses")
    ]);
    currentSettings = settings;
    currentUser = user;
    conversations.push(...rows.map(normalizeConversation));
    statuses = statusRows.map(mapStatus);
    updateProfileDisplay(user);
    const wallpaper = settings.wallpaper;
    if (wallpaper && wallpaper !== "default") document.querySelector(".conversation").dataset.wallpaper = wallpaper;
    document.querySelector("#toggle-favorite").disabled = false;
    connectSocket();
    renderStatuses();
    renderChats();
    const parameters = new URLSearchParams(window.location.search);
    const requestedChat = parameters.get("chat");
    const initial = conversations.find((conversation) => conversation.id === requestedChat) || conversations[0];
    if (initial) await selectConversation(initial.id, false);
    else {
      activeName.textContent = "No conversations yet";
      activePresence.textContent = "Start a new chat to connect with someone.";
      showNotice("Use + to find and add a registered Luma account.");
      messageInput.disabled = true;
      messageForm.querySelector('[type="submit"]').disabled = true;
    }
    if (parameters.get("settings") === "1") openSettings();
    if (parameters.get("status") === "1") openStatusComposer();
  } catch (error) {
    showNotice(error.message, true);
  }
}

initialize();
