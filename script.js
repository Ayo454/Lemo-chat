const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector(".primary-nav");

menuToggle?.addEventListener("click", () => {
  const isExpanded = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", String(!isExpanded));
  menuToggle.setAttribute("aria-label", isExpanded ? "Open menu" : "Close menu");
  primaryNav?.classList.toggle("is-open", !isExpanded);
});

primaryNav?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    menuToggle?.setAttribute("aria-expanded", "false");
    menuToggle?.setAttribute("aria-label", "Open menu");
    primaryNav.classList.remove("is-open");
  });
});

const revealItems = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.12 });
  revealItems.forEach((item) => revealObserver.observe(item));
} else {
  revealItems.forEach((item) => item.classList.add("is-visible"));
}

const phoneScene = document.querySelector("[data-tilt]");
const heroArt = document.querySelector(".hero-art");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const motionToggle = document.querySelector(".motion-toggle");

motionToggle?.addEventListener("click", () => {
  const isPlaying = heroArt?.classList.toggle("motion-opt-in") ?? false;
  document.body.classList.toggle("motion-opt-in", isPlaying);
  const label = isPlaying ? "Pause motion" : "Play motion";
  motionToggle.setAttribute("aria-pressed", String(isPlaying));
  motionToggle.setAttribute("aria-label", label);
  motionToggle.querySelector("span").textContent = isPlaying ? "Ⅱ" : "▶";
  motionToggle.lastChild.textContent = ` ${label}`;
});

if (phoneScene && heroArt) {
  const resetPhoneTilt = () => {
    phoneScene.style.removeProperty("--pointer-yaw");
    phoneScene.style.removeProperty("--pointer-pitch");
    heroArt.classList.remove("is-touching");
  };

  heroArt.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch") heroArt.classList.add("is-touching");
  });
  heroArt.addEventListener("pointermove", (event) => {
    const bounds = heroArt.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    phoneScene.style.setProperty("--pointer-yaw", `${x * 18}deg`);
    phoneScene.style.setProperty("--pointer-pitch", `${y * -12}deg`);
  });
  heroArt.addEventListener("pointerleave", resetPhoneTilt);
  window.addEventListener("pointerup", resetPhoneTilt);
  window.addEventListener("pointercancel", resetPhoneTilt);
}

const spaceTrack = document.querySelector(".space-track");
const spaceCards = spaceTrack?.querySelectorAll(".space-card") ?? [];
let spatialUpdateQueued = false;
const updateSpaceDepth = () => {
  spatialUpdateQueued = false;
  if (!spaceTrack) return;

  const center = spaceTrack.scrollLeft + spaceTrack.clientWidth / 2;
  const radius = Math.max(spaceTrack.clientWidth / 2, 1);
  spaceCards.forEach((card) => {
    const offset = Math.max(-1.2, Math.min(1.2, (card.offsetLeft + card.offsetWidth / 2 - center) / radius));
    const distance = Math.abs(offset);
    card.style.setProperty("--space-angle", `${-offset * 14}deg`);
    card.style.setProperty("--space-depth", `${-distance * 22}px`);
    card.style.setProperty("--space-scale", `${1 - distance * 0.035}`);
  });
};
const scheduleSpatialUpdate = () => {
  if (spatialUpdateQueued) return;
  spatialUpdateQueued = true;
  window.requestAnimationFrame(updateSpaceDepth);
};

spaceTrack?.addEventListener("scroll", scheduleSpatialUpdate, { passive: true });
window.addEventListener("resize", scheduleSpatialUpdate);
scheduleSpatialUpdate();

document.querySelectorAll(".carousel-button").forEach((button) => {
  button.addEventListener("click", () => {
    if (!spaceTrack) return;
    const direction = Number(button.dataset.direction);
    const card = spaceTrack.querySelector(".space-card");
    const gap = Number.parseFloat(getComputedStyle(spaceTrack).columnGap) || 0;
    spaceTrack.scrollBy({ left: direction * ((card?.getBoundingClientRect().width || 260) + gap), behavior: reducedMotion.matches ? "auto" : "smooth" });
  });
});

spaceTrack?.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const direction = event.key === "ArrowRight" ? 1 : -1;
  const card = spaceTrack.querySelector(".space-card");
  const gap = Number.parseFloat(getComputedStyle(spaceTrack).columnGap) || 0;
  spaceTrack.scrollBy({ left: direction * ((card?.getBoundingClientRect().width || 260) + gap), behavior: reducedMotion.matches ? "auto" : "smooth" });
});
