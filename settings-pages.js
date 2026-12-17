const pageFeedback = document.querySelector("#page-feedback");
const pictureFeedback = document.querySelector("#picture-feedback");
const profileNameElements = [...document.querySelectorAll("[data-profile-name]")];
const profileAvatarElements = [...document.querySelectorAll("[data-profile-avatar]")];
let currentUser = null;
let profilePicture = null;
let currentSettings = {};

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
  if (!response.ok) throw new Error(result.error || "The server could not complete that request.");
  return result;
}

function initialsFor(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "LF";
}

function showFeedback(message, target = pageFeedback) {
  if (!target) {
    target = document.querySelector("#settings-request-status");
    if (!target) {
      target = document.createElement("p");
      target.id = "settings-request-status";
      target.className = "settings-feedback";
      target.setAttribute("role", "status");
      document.querySelector(".settings-page-main")?.append(target);
    }
  }
  if (target) target.textContent = message;
}

function renderProfileAvatar(element, name, picture = profilePicture) {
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

function updateProfilePreview(user) {
  currentUser = user;
  profilePicture = user.avatar || null;
  profileNameElements.forEach((element) => {
    element.textContent = user.name;
  });
  profileAvatarElements.forEach((element) => {
    renderProfileAvatar(element, user.name);
  });
}

function reportError(error, target = pageFeedback) {
  showFeedback(error instanceof Error ? error.message : "The request failed.", target);
}

async function prepareProfilePicture(file) {
  const imageUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = imageUrl;
    try {
      await image.decode();
    } catch {
      throw new Error("This image could not be opened. Choose another picture.");
    }

    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Your browser could not prepare this picture.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

async function saveProfilePicture(avatar, target) {
  const name = document.querySelector("#profile-name").value.trim();
  const about = document.querySelector("#profile-about").value.trim();
  const result = await api("/api/profile", "PUT", {
    name: name || currentUser.name,
    about: about || currentUser.about,
    avatar
  });
  updateProfilePreview(result.user);
  showFeedback(avatar ? "Profile picture saved to your account." : "Profile picture removed.", target);
}

function initializePreferences(settings) {
  currentSettings = settings;
  document.querySelectorAll("[data-preference]").forEach((control) => {
    const key = control.dataset.preference;
    const defaultValue = control.dataset.default;
    const value = Object.prototype.hasOwnProperty.call(settings, key)
      ? settings[key]
      : control.type === "checkbox"
        ? defaultValue === "true"
        : defaultValue;
    if (control.type === "checkbox") control.checked = value === true;
    else control.value = String(value);
    let savedValue = value;

    control.addEventListener("change", async () => {
      const nextValue = control.type === "checkbox" ? control.checked : control.value;
      try {
        await api(`/api/settings/${encodeURIComponent(key)}`, "PUT", { value: nextValue });
        currentSettings[key] = nextValue;
        savedValue = nextValue;
        if (pageFeedback) showFeedback("Preference saved to your account.");
      } catch (error) {
        if (control.type === "checkbox") control.checked = savedValue === true;
        else control.value = String(savedValue);
        reportError(error);
      }
    });
  });

  const enterShortcut = document.querySelector("[data-enter-shortcut]");
  if (enterShortcut) enterShortcut.textContent = settings["enter-to-send"] === false ? "Send button" : "Enter";
}

async function initializeProfilePage() {
  const nameInput = document.querySelector("#profile-name");
  const aboutInput = document.querySelector("#profile-about");
  const pictureInput = document.querySelector("#profile-picture");
  const removePictureButton = document.querySelector("#remove-profile-picture");
  if (!nameInput || !aboutInput) return;

  nameInput.value = currentUser.name;
  aboutInput.value = currentUser.about || "";
  nameInput.addEventListener("input", () => nameInput.setCustomValidity(""));

  document.querySelector("#profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.setCustomValidity("Enter a name to save your profile.");
      nameInput.reportValidity();
      return;
    }
    nameInput.setCustomValidity("");
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const result = await api("/api/profile", "PUT", {
        name,
        about: aboutInput.value.trim(),
        avatar: profilePicture
      });
      updateProfilePreview(result.user);
      nameInput.value = result.user.name;
      aboutInput.value = result.user.about;
      showFeedback("Profile saved to your account.");
    } catch (error) {
      reportError(error);
    } finally {
      submit.disabled = false;
    }
  });

  pictureInput.addEventListener("change", async () => {
    const file = pictureInput.files[0];
    showFeedback("", pictureFeedback);
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
      showFeedback("Choose a JPG, PNG, WebP or GIF image.", pictureFeedback);
      pictureInput.value = "";
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showFeedback("Choose an image smaller than 10 MB.", pictureFeedback);
      pictureInput.value = "";
      return;
    }

    showFeedback("Preparing your picture...", pictureFeedback);
    try {
      const avatar = await prepareProfilePicture(file);
      await saveProfilePicture(avatar, pictureFeedback);
    } catch (error) {
      reportError(error, pictureFeedback);
      pictureInput.value = "";
    }
  });

  removePictureButton.addEventListener("click", async () => {
    removePictureButton.disabled = true;
    try {
      await saveProfilePicture(null, pictureFeedback);
      pictureInput.value = "";
    } catch (error) {
      reportError(error, pictureFeedback);
    } finally {
      removePictureButton.disabled = false;
    }
  });
}

async function initialize() {
  try {
    const [{ user }, { settings }] = await Promise.all([
      api("/api/auth/me"),
      api("/api/settings")
    ]);
    updateProfilePreview(user);
    initializePreferences(settings);
    await initializeProfilePage();
  } catch (error) {
    if (window.location.pathname !== "/getstart") reportError(error);
  }
}

document.querySelector("#feedback-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = form.elements.namedItem("feedback").value.trim();
  if (!message) {
    showFeedback("Write a note first.");
    return;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api("/api/feedback", "POST", { body: message });
    form.reset();
    showFeedback("Thank you. Your feedback was saved on this server.");
  } catch (error) {
    reportError(error);
  } finally {
    submit.disabled = false;
  }
});

document.querySelector("#return-dashboard")?.addEventListener("click", () => {
  window.location.assign("/dahbord");
});

initialize();
