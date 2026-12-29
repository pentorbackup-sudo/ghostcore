const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Keep test preferences separate from the installed application.
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "ghost-appearance-test-")));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 900, show: false });
  const run = script => win.webContents.executeJavaScript(script);
  const openSettings = () => run(`(() => {
    document.documentElement.classList.add("desktop");
    document.querySelector("#login").style.display="none";
    document.querySelector("#app").classList.add("active");
    go("settings");
    document.querySelector('[data-settings-section="appearance"]').click();
  })()`);
  try {
    await win.loadFile(path.join(__dirname, "..", "app", "index.html"));
    await openSettings();
    assert.equal(await run(`document.querySelector('[data-appearance-value="violet"]').getAttribute("aria-pressed")`), "true");
    await run(`document.querySelector('[data-appearance-value="ocean"]').click();
      document.querySelector('[data-appearance-value="grid"]').click();
      document.querySelector('[data-appearance-value="compact"]').click();
      document.querySelector('[data-appearance-value="reduced"]').click();`);
    const applied = await run(`({accent:document.documentElement.style.getPropertyValue("--user-accent"),
      background:document.documentElement.dataset.appearanceBackground,
      density:document.documentElement.dataset.appearanceDensity,
      motion:document.documentElement.dataset.appearanceMotion,
      stored:JSON.parse(localStorage.getItem("ghostcore.appearance.v1"))})`);
    assert.equal(applied.accent, "#438ee8");
    assert.equal(applied.background, "grid");
    assert.equal(applied.density, "compact");
    assert.equal(applied.motion, "reduced");
    assert.equal(applied.stored.palette, "ocean");
    await run(`(() => {const input=document.querySelector("[data-appearance-color]");
      input.value="#cc5588"; input.dispatchEvent(new Event("input",{bubbles:true}));})()`);
    assert.equal(await run(`document.documentElement.style.getPropertyValue("--user-accent")`), "#cc5588");
    const loaded = new Promise(resolve => win.webContents.once("did-finish-load", resolve));
    win.webContents.reload();
    await loaded;
    await openSettings();
    assert.equal(await run(`document.documentElement.style.getPropertyValue("--user-accent")`), "#cc5588");
    await run(`document.querySelector("[data-appearance-reset]").click()`);
    assert.equal(await run(`document.documentElement.style.getPropertyValue("--user-accent")`), "#9068f5");
    assert.equal(await run(`document.documentElement.dataset.appearanceBackground`), "glow");
    await run(`document.querySelector('[data-settings-section="general"]').click()`);
    assert.equal(await run(`Boolean(document.querySelector("#social-privacy-form"))`), true);
    await run(`document.querySelector('[data-settings-section="appearance"]').click()`);
    await new Promise(resolve => setTimeout(resolve, 200));
    fs.writeFileSync(path.join(os.tmpdir(), "ghost-appearance-settings.png"), (await win.webContents.capturePage()).toPNG());
    console.log("Darstellung, Speicherung, Neustart und Zurücksetzen geprüft.");
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
