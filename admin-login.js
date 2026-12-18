(() => {
  const form = document.querySelector("#admin-login-form");
  const notice = document.querySelector("#login-notice");
  const button = form.querySelector('[type="submit"]');

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    notice.textContent = "";
    try {
      const response = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form).entries()))
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Sign in failed (${response.status}).`);
      window.location.replace("/admin");
    } catch (error) {
      notice.textContent = error instanceof Error ? error.message : "Could not connect to the admin service.";
    } finally {
      button.disabled = false;
    }
  });
})();
