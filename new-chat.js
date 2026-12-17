const contactSearch = document.querySelector("#contact-search");
const contactList = document.querySelector("#contact-list");
const contactCount = document.querySelector("#contact-count");
const emptyContacts = document.querySelector("#empty-contacts");
const createDialog = document.querySelector("#create-dialog");
const createForm = document.querySelector("#create-form");
const createTitle = document.querySelector("#create-title");
const createDescription = document.querySelector("#create-description");
const entryName = document.querySelector("#entry-name");
const entryNameLabel = document.querySelector("#entry-name-label");
const entryPhone = document.querySelector("#entry-phone");
const phoneField = document.querySelector("#phone-field");
const memberPicker = document.querySelector("#member-picker");
const memberOptions = document.querySelector("#member-options");
const createError = document.querySelector("#create-error");
const createSubmit = document.querySelector("#create-submit");
let contacts = [];
let searchResults = [];
let createType = "contact";
let searchTimer = null;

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
    throw new Error("Please log in to continue.");
  }
  if (!response.ok) throw new Error(result.error || "The server could not complete that request.");
  return result;
}

function initialsFor(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "LF";
}

function showError(message) {
  if (createDialog.open) {
    createError.textContent = message;
  } else {
    emptyContacts.hidden = false;
    emptyContacts.textContent = message;
  }
}

function renderPerson(person, isContact) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "contact-row";
  row.setAttribute("aria-label", isContact ? `Open chat with ${person.name}` : `Add ${person.name} as a contact`);
  const avatar = document.createElement("span");
  avatar.className = "contact-avatar";
  if (person.avatar) {
    avatar.classList.add("has-profile-image");
    const image = document.createElement("img");
    image.src = person.avatar;
    image.alt = "";
    avatar.append(image);
  } else {
    avatar.textContent = initialsFor(person.name);
  }
  const copy = document.createElement("span");
  copy.className = "contact-copy";
  const name = document.createElement("strong");
  name.textContent = person.name;
  const detail = document.createElement("small");
  detail.textContent = isContact ? (person.about || "Contact") : "Registered Luma account";
  copy.append(name, detail);
  const arrow = document.createElement("span");
  arrow.className = "row-arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "›";
  row.append(avatar, copy, arrow);
  row.addEventListener("click", async () => {
    try {
      let conversationId = person.conversation_id;
      if (!isContact) {
        row.disabled = true;
        ({ conversationId } = await api("/api/contacts", "POST", { userId: person.id }));
      }
      window.location.assign(`/dahbord?chat=${encodeURIComponent(conversationId)}`);
    } catch (error) {
      row.disabled = false;
      showError(error.message);
    }
  });
  return row;
}

function renderContacts() {
  const query = contactSearch.value.trim().toLocaleLowerCase();
  const knownIds = new Set(contacts.map((contact) => contact.id));
  const visibleContacts = contacts.filter((contact) =>
    `${contact.name} ${contact.about || ""}`.toLocaleLowerCase().includes(query)
  );
  const visibleResults = searchResults.filter((person) => !knownIds.has(person.id));
  contactList.replaceChildren();

  visibleContacts.forEach((contact) => contactList.append(renderPerson(contact, true)));
  visibleResults.forEach((person) => contactList.append(renderPerson(person, false)));
  contactCount.textContent = String(visibleContacts.length + visibleResults.length);
  emptyContacts.hidden = visibleContacts.length + visibleResults.length > 0;
  emptyContacts.textContent = query.length >= 2
    ? "No contacts or accounts match your search."
    : "No contacts yet. Search for a registered account to get started.";
}

async function searchPeople(query) {
  if (query.length < 2) {
    searchResults = [];
    renderContacts();
    return;
  }
  try {
    const result = await api(`/api/users/search?q=${encodeURIComponent(query)}`);
    if (contactSearch.value.trim() !== query) return;
    searchResults = result.users;
    renderContacts();
  } catch (error) {
    searchResults = [];
    renderContacts();
    showError(error.message);
  }
}

function openCreateDialog(type) {
  createType = type;
  createForm.reset();
  createError.textContent = "";
  const isContact = type === "contact";
  const title = type === "community" ? "New community" : type === "group" ? "New group" : "Find a contact";
  createTitle.textContent = title;
  entryNameLabel.textContent = isContact ? "Name, email or phone" : `${title} name`;
  entryName.placeholder = isContact ? "Search a registered account" : `Name your ${type}`;
  createDescription.textContent = isContact
    ? "Search for someone who already has a Luma account. They will be added to your contacts."
    : "Choose people from your contacts to create a shared conversation.";
  phoneField.hidden = true;
  memberPicker.hidden = isContact;
  createSubmit.textContent = isContact ? "Search accounts" : `Create ${type}`;
  memberOptions.replaceChildren();

  if (!isContact) {
    contacts.forEach((contact) => {
      const label = document.createElement("label");
      label.className = "member-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "members";
      checkbox.value = contact.id;
      const name = document.createElement("span");
      name.textContent = contact.name;
      label.append(checkbox, name);
      memberOptions.append(label);
    });
  }
  createDialog.showModal();
  entryName.focus();
}

document.querySelectorAll("[data-create-type]").forEach((button) => {
  button.addEventListener("click", () => openCreateDialog(button.dataset.createType));
});
document.querySelector("#close-create").addEventListener("click", () => createDialog.close());
contactSearch.addEventListener("input", () => {
  const query = contactSearch.value.trim();
  window.clearTimeout(searchTimer);
  searchResults = [];
  renderContacts();
  if (query.length < 2) {
    return;
  }
  searchTimer = window.setTimeout(() => searchPeople(query), 250);
});
entryName.addEventListener("input", () => entryName.setCustomValidity(""));
createForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = entryName.value.trim();
  if (!name) {
    entryName.setCustomValidity("Enter a name to continue.");
    entryName.reportValidity();
    return;
  }

  const previousLabel = createSubmit.textContent;
  createSubmit.disabled = true;
  createError.textContent = "";
  try {
    if (createType === "contact") {
      const { users } = await api(`/api/users/search?q=${encodeURIComponent(name)}`);
      if (users.length === 0) {
        createError.textContent = "No matching account found. Check the number and country code, or ask them to register.";
      } else if (users.length > 1) {
        memberOptions.replaceChildren(...users.map((user) => {
          return renderPerson(user, false);
        }));
        memberPicker.hidden = false;
        createError.textContent = "Choose the matching account below.";
      } else {
        const { conversationId } = await api("/api/contacts", "POST", { userId: users[0].id });
        window.location.assign(`/dahbord?chat=${encodeURIComponent(conversationId)}`);
      }
      return;
    }

    const memberIds = [...memberOptions.querySelectorAll('input[name="members"]:checked')]
      .map((checkbox) => checkbox.value);
    const { conversation } = await api("/api/conversations", "POST", { kind: createType, name, memberIds });
    window.location.assign(`/dahbord?chat=${encodeURIComponent(conversation.id)}`);
  } catch (error) {
    showError(error.message);
  } finally {
    createSubmit.disabled = false;
    createSubmit.textContent = previousLabel;
  }
});

async function initialize() {
  try {
    const [, { contacts: savedContacts }] = await Promise.all([
      api("/api/auth/me"),
      api("/api/contacts")
    ]);
    contacts = savedContacts;
    renderContacts();
  } catch (error) {
    showError(error.message);
    emptyContacts.hidden = false;
    emptyContacts.textContent = error.message;
  }
}

initialize();
