const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "ghostcore-scan-ui-")));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1440, height: 900 });
  const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "..");
  try {
    await win.loadFile(path.join(root, "app", "index.html"));
    if (process.env.SCAN_UI_SCREENSHOT) win.showInactive();
    const result = await win.webContents.executeJavaScript(`(async () => {
      const check = (condition, message) => { if (!condition) throw Error(message); };
      document.querySelector("#splash").style.display = "none";
      document.querySelector("#login").style.display = "none";
      document.querySelector("#app").classList.add("active");
      document.body.classList.remove("booting");
      systemScan.status = "complete";
      systemScan.result = {
        scannedAt: new Date().toISOString(), issues: [], recommendations: [],
        system: {
          cpuName: "Example CPU", cpuCores: 8, cpuThreads: 16, gpus: ["Example GPU"],
          memory: { totalBytes: 34359738368, freeBytes: 17179869184 },
          drives: [{ name: "C:", sizeBytes: 1000000000000, freeBytes: 400000000000 }],
          osName: "Windows", osVersion: "11", osBuild: "Example", startupCount: 8,
          pendingReboot: false, network: { adapter: "Ethernet" }
        }
      };
      go("check");
      check(document.querySelectorAll(".scan-summary-tile").length === 4, "Übersicht fehlt");
      check(document.querySelector(".scan-studio[data-scan-state=complete]"), "Abschlussstatus fehlt");
      document.querySelector('[data-scan-section="hardware"]').click();
      check(document.querySelector("#scan-detail-hardware"), "Hardware-Details fehlen");
      systemScan.status = "scanning"; systemScan.progress = 21; systemScan.progressLabel = "Beispiel";
      refreshCurrentScanPage();
      const studio = document.querySelector(".scan-studio");
      systemScan.progress = 67; systemScan.progressLabel = "Weitere Daten";
      refreshCurrentScanPage();
      check(studio === document.querySelector(".scan-studio"), "Fortschritt baut die Seite neu auf");
      check(studio.querySelector("[data-scan-percent]").textContent === "67%", "Fortschritt stimmt nicht");
      systemScan.status = "complete"; systemScan.progress = 100;
      refreshCurrentScanPage();
      document.querySelector("#content").scrollTop = 0;
      await new Promise(resolve => setTimeout(resolve, 300));
      return "Scan-Ansicht und Fortschrittsanzeige bestanden (Beispieldaten).";
    })()`);
    if (process.env.SCAN_UI_SCREENSHOT) {
      fs.writeFileSync(process.env.SCAN_UI_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
    }
    console.log(result);
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
