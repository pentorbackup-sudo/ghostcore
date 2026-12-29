// Local appearance preferences. No account or network access is required.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) {
    root.GhostAppearance = api;
    api.initialize(root);
  }
})(typeof window === "undefined" ? null : window, function () {
  const storageKey = "ghostcore.appearance.v1";
  const palettes = {
    violet: { label: "Violett", color: "#9068f5" },
    ocean: { label: "Ozean", color: "#438ee8" },
    mint: { label: "Mint", color: "#24a88b" },
    amber: { label: "Bernstein", color: "#d89435" },
  };
  const defaults = Object.freeze({
    palette: "violet", customColor: "#9068f5", background: "glow",
    density: "comfortable", motion: "standard",
  });
  let host = null;
  let preferences = { ...defaults };

  function normalize(value) {
    const input = value && typeof value === "object" ? value : {};
    return {
      palette: Object.hasOwn(palettes, input.palette) || input.palette === "custom" ? input.palette : defaults.palette,
      customColor: typeof input.customColor === "string" && /^#[0-9a-f]{6}$/i.test(input.customColor)
        ? input.customColor.toLowerCase() : defaults.customColor,
      background: ["plain", "glow", "grid"].includes(input.background) ? input.background : defaults.background,
      density: ["comfortable", "compact"].includes(input.density) ? input.density : defaults.density,
      motion: ["standard", "reduced"].includes(input.motion) ? input.motion : defaults.motion,
    };
  }

  function luminance(hex) {
    const channels = hex.slice(1).match(/../g).map(part => {
      const n = parseInt(part, 16) / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }

  function buttonColors(hex) {
    // Darken bright accents when necessary to keep white button text readable.
    const rgb = hex.slice(1).match(/../g).map(part => parseInt(part, 16));
    let color = hex;
    for (let factor = 1; (1.05 / (luminance(color) + 0.05)) < 4.5 && factor > 0.2; factor -= 0.02) {
      color = "#" + rgb.map(channel => Math.round(channel * factor).toString(16).padStart(2, "0")).join("");
    }
    return color;
  }

  function apply() {
    if (!host) return;
    const html = host.document.documentElement;
    const color = preferences.palette === "custom" ? preferences.customColor : palettes[preferences.palette].color;
    html.style.setProperty("--user-accent", color);
    html.style.setProperty("--user-button", buttonColors(color));
    html.dataset.appearanceBackground = preferences.background;
    html.dataset.appearanceDensity = preferences.density;
    html.dataset.appearanceMotion = preferences.motion;
  }

  function initialize(windowObject) {
    host = windowObject;
    try { preferences = normalize(JSON.parse(host.localStorage.getItem(storageKey))); }
    catch { preferences = { ...defaults }; }
    apply();
  }

  function update(patch) {
    preferences = normalize({ ...preferences, ...patch });
    apply();
    try { host?.localStorage.setItem(storageKey, JSON.stringify(preferences)); } catch {}
  }

  function choice(key, value, title, description, icon) {
    return `<button type="button" class="appearance-choice" data-appearance-key="${key}" data-appearance-value="${value}" aria-pressed="${preferences[key] === value}">
      <span class="appearance-choice-icon"><i data-lucide="${icon}"></i></span>
      <span><b>${title}</b><small>${description}</small></span><span class="appearance-selected" aria-hidden="true"></span>
    </button>`;
  }

  function render() {
    const swatches = Object.entries(palettes).map(([id, palette]) =>
      `<button type="button" class="appearance-swatch" data-appearance-key="palette" data-appearance-value="${id}" aria-pressed="${preferences.palette === id}">
        <span class="appearance-color" style="--swatch:${palette.color}"></span><b>${palette.label}</b>
      </button>`).join("");
    return `<div class="appearance-layout" id="appearance-settings">
      <div class="appearance-main">
        <section class="card appearance-panel">
          <div class="appearance-heading"><span class="appearance-section-icon"><i data-lucide="palette"></i></span><div><h3>Akzentfarbe</h3><p>Wähle die Farbe für aktive Elemente und Schaltflächen.</p></div></div>
          <div class="appearance-swatches">${swatches}
            <label class="appearance-custom"><span class="appearance-color custom-color" style="--swatch:${preferences.customColor}"><input type="color" aria-label="Eigene Akzentfarbe" data-appearance-color value="${preferences.customColor}"></span><b>Eigene Farbe</b></label>
          </div>
        </section>
        <section class="card appearance-panel">
          <div class="appearance-heading"><span class="appearance-section-icon"><i data-lucide="image"></i></span><div><h3>Hintergrund</h3><p>Lege fest, wie die Arbeitsfläche aussieht.</p></div></div>
          <div class="appearance-choices">
            ${choice("background","plain","Schlicht","Einfarbige Fläche","square")}
            ${choice("background","glow","Sanftes Licht","Dezenter Farbverlauf","sun")}
            ${choice("background","grid","Raster","Feines Punktraster","grid-3x3")}
          </div>
        </section>
        <section class="card appearance-panel">
          <div class="appearance-heading"><span class="appearance-section-icon"><i data-lucide="sliders-horizontal"></i></span><div><h3>Oberfläche</h3><p>Passe Abstände und Bewegung an.</p></div></div>
          <div class="appearance-choices">
            ${choice("density","comfortable","Großzügig","Mehr Abstand","rows-3")}
            ${choice("density","compact","Kompakt","Mehr Inhalt pro Ansicht","list")}
          </div>
          <div class="appearance-choices appearance-motion">
            ${choice("motion","standard","Übergänge","Normale Bewegung","move")}
            ${choice("motion","reduced","Wenig Bewegung","Animationen reduzieren","pause")}
          </div>
        </section>
      </div>
      <aside class="card appearance-preview-panel">
        <div class="appearance-heading"><span class="appearance-section-icon"><i data-lucide="panel-top"></i></span><div><h3>Live-Vorschau</h3><p>Änderungen werden sofort übernommen.</p></div></div>
        <div class="appearance-preview" aria-hidden="true">
          <div class="preview-title"><span></span><span></span><span></span></div>
          <div class="preview-body"><div class="preview-sidebar"><i></i><i></i><i></i></div>
            <div class="preview-content"><div class="preview-heading"></div><div class="preview-line"></div>
              <div class="preview-cards"><span></span><span></span></div><div class="preview-button"></div>
            </div>
          </div>
        </div>
        <button type="button" class="btn btn-ghost" data-appearance-reset><i data-lucide="rotate-ccw"></i>Standard wiederherstellen</button>
        <p class="appearance-storage-note"><i data-lucide="monitor"></i>Auf diesem Gerät gespeichert</p>
      </aside>
    </div>`;
  }

  function syncControls(container) {
    container.querySelectorAll("[data-appearance-key]").forEach(button => {
      button.setAttribute("aria-pressed", String(preferences[button.dataset.appearanceKey] === button.dataset.appearanceValue));
    });
    const color = container.querySelector("[data-appearance-color]");
    if (color) {
      color.value = preferences.customColor;
      color.parentElement.style.setProperty("--swatch", preferences.customColor);
      color.closest("label").classList.toggle("selected", preferences.palette === "custom");
    }
  }

  function bind(container) {
    if (!container) return;
    syncControls(container);
    container.addEventListener("click", event => {
      const choiceButton = event.target.closest("[data-appearance-key]");
      if (choiceButton) update({ [choiceButton.dataset.appearanceKey]: choiceButton.dataset.appearanceValue });
      else if (event.target.closest("[data-appearance-reset]")) update(defaults);
      else return;
      syncControls(container);
    });
    container.querySelector("[data-appearance-color]")?.addEventListener("input", event => {
      update({ palette: "custom", customColor: event.currentTarget.value });
      syncControls(container);
    });
  }

  return { initialize, normalize, buttonColors, render, bind };
});
