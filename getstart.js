const authShell = document.querySelector(".auth-shell");
const modeTabs = [...document.querySelectorAll("[data-mode]")];
const accountForms = [...document.querySelectorAll("[data-form]")];
const formTabs = document.querySelector(".form-tabs");
const formStatus = document.querySelector(".form-status");
const verificationEmail = document.querySelector("#verification-email");
const verificationForm = document.querySelector("#verification-panel");
const verificationCode = document.querySelector("#verification-code");
const requestedNextPage = new URLSearchParams(window.location.search).get("next");
const adminLoginMode = ["/admin", "/admin/login"].includes(window.location.pathname) || requestedNextPage === "/admin";
let pendingEmail = "";
let introTimer;

function postAuthDestination(user) {
  return adminLoginMode && user?.role === "admin" ? "/admin" : "/dahbord";
}

function setMode(mode) {
  modeTabs.forEach((tab) => {
    const isSelected = tab.dataset.mode === mode;
    tab.setAttribute("aria-selected", String(isSelected));
    tab.tabIndex = isSelected ? 0 : -1;
  });

  accountForms.forEach((form) => {
    form.hidden = form.dataset.form !== mode;
  });

  if (formTabs) formTabs.hidden = mode === "verify" || adminLoginMode;
  if (formStatus) {
    formStatus.textContent = "";
    formStatus.classList.remove("is-success");
  }
}

function showForm(mode = "register", focusInput = false) {
  if (!authShell) return;
  window.clearTimeout(introTimer);
  authShell.dataset.view = "form";
  setMode(mode);
  if (focusInput) {
    document.querySelector(`[data-form="${mode}"] input`)?.focus({ preventScroll: true });
  }
}

function showVerification(email, message = "Enter the code from your email to finish setting up your account.") {
  pendingEmail = email;
  sessionStorage.setItem("luma.pendingEmail", email);
  window.clearTimeout(introTimer);
  authShell.dataset.view = "form";
  setMode("verify");
  verificationEmail.textContent = email;
  if (formStatus) formStatus.textContent = message;
  verificationCode.value = "";
  verificationCode.focus({ preventScroll: true });
}

if (adminLoginMode) {
  const registerTab = modeTabs.find((tab) => tab.dataset.mode === "register");
  if (registerTab) registerTab.hidden = true;
  document.title = "Administrator sign in — Luma";
  document.querySelector(".form-card .form-eyebrow").textContent = "PRIVATE ADMIN ACCESS";
  document.querySelector("#form-title").textContent = "Administrator sign in";
  document.querySelector('#login-panel [type="submit"]').firstChild.textContent = "Administrator sign in ";
}

function startIntro() {
  if (!authShell) return;
  window.clearTimeout(introTimer);
  authShell.dataset.view = "welcome";
  introTimer = window.setTimeout(() => showForm(), 10000);
}

document.querySelector("[data-skip-intro]")?.addEventListener("click", () => showForm("register", true));

document.querySelector("[data-back]")?.addEventListener("click", () => {
  startIntro();
  document.querySelector("[data-skip-intro]")?.focus({ preventScroll: true });
});

modeTabs.forEach((tab, index) => {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const nextTab = modeTabs[(index + direction + modeTabs.length) % modeTabs.length];
    setMode(nextTab.dataset.mode);
    nextTab.focus();
  });
});

document.querySelectorAll(".password-toggle").forEach((button) => {
  button.addEventListener("click", () => {
    const password = document.getElementById(button.getAttribute("aria-controls"));
    if (!password) return;
    const isVisible = password.type === "text";
    password.type = isVisible ? "password" : "text";
    button.setAttribute("aria-pressed", String(!isVisible));
    button.setAttribute("aria-label", isVisible ? "Show password" : "Hide password");
    button.textContent = isVisible ? "Show" : "Hide";
  });
});

accountForms.filter((form) => form.dataset.form !== "verify").forEach((form) => {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submitButton = form.querySelector('[type="submit"]');
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());
    const endpoint = adminLoginMode
      ? "/api/admin/login"
      : form.dataset.form === "register" ? "/api/auth/register" : "/api/auth/login";
    submitButton.disabled = true;
    if (formStatus) formStatus.textContent = "Connecting to your Luma account...";

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (result.verificationRequired && result.email) {
        showVerification(result.email, result.error || undefined);
        return;
      }
      if (!response.ok) throw new Error(result.error || "Account request failed.");
      if (form.dataset.form === "register" && result.verificationRequired) {
        showVerification(result.email);
        return;
      }
      if (adminLoginMode && result.user?.role !== "admin") {
        if (formStatus) formStatus.textContent = "Administrator access is required.";
        return;
      }
      sessionStorage.removeItem("luma.pendingEmail");
      window.location.assign(postAuthDestination(result.user));
    } catch (error) {
      if (formStatus) {
        formStatus.textContent = error instanceof Error
          ? error.message
          : "Could not connect to the Luma server. If running locally, start it with npm start and try again.";
      }
    } finally {
      submitButton.disabled = false;
    }
  });
});

verificationForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = verificationForm.querySelector('[type="submit"]');
  submitButton.disabled = true;
  if (formStatus) formStatus.textContent = "Checking your code...";
  try {
    const email = pendingEmail || sessionStorage.getItem("luma.pendingEmail") || "";
    const response = await fetch("/api/auth/verification/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email, code: verificationCode.value.trim() })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not verify this email.");
    pendingEmail = "";
    sessionStorage.removeItem("luma.pendingEmail");
    if (result.welcomeEmailSent === false) {
      if (formStatus) {
        formStatus.classList.add("is-success");
        formStatus.textContent = "Your email is verified, but we could not send the welcome email. Opening your account...";
      }
      window.setTimeout(() => window.location.assign(postAuthDestination(result.user)), 1400);
      return;
    }
    window.location.assign(postAuthDestination(result.user));
  } catch (error) {
    if (formStatus) formStatus.textContent = error instanceof Error ? error.message : "Could not verify this email.";
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#resend-verification-code")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const email = pendingEmail || sessionStorage.getItem("luma.pendingEmail") || "";
  button.disabled = true;
  if (formStatus) formStatus.textContent = "Sending a new code...";
  try {
    const response = await fetch("/api/auth/verification/resend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ email })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not resend the code.");
    if (formStatus) formStatus.textContent = result.message;
  } catch (error) {
    if (formStatus) formStatus.textContent = error instanceof Error ? error.message : "Could not resend the code.";
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#change-verification-email")?.addEventListener("click", () => {
  const previousEmail = pendingEmail;
  pendingEmail = "";
  sessionStorage.removeItem("luma.pendingEmail");
  showForm("register", false);
  document.querySelector("#register-email").value = previousEmail;
});

const savedEmail = sessionStorage.getItem("luma.pendingEmail");
if (adminLoginMode) showForm("login");
else if (savedEmail) showVerification(savedEmail, "Enter the 6-digit code we sent to continue.");
else startIntro();
window.populateCountrySelect(document.querySelector("#register-country"))
  .catch((error) => { if (formStatus) formStatus.textContent = error.message; });
