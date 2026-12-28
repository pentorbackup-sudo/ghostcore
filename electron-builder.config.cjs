const repository = process.env.GITHUB_REPOSITORY || "";
const [owner, repo] = repository.split("/");

module.exports = {
  appId: "com.ghostcore.app",
  productName: "Ghost Core",
  files: ["main.js", "game-library.js", "gpu-service.js", "game-mode-service.js", "playtime-service.js", "game-dna-service.js", "tweak-service.js", "tweak-catalog.js", "driver-service.js", "maintenance-service.js", "network-service.js", "windows-management-service.js", "social-service.js", "preload.js", "supabase-config.json", "app/**/*"],
  win: { target: ["portable", "nsis"], icon: "build/icon.ico" },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: false,
    createStartMenuShortcut: true,
    include: "build/installer.nsh",
    artifactName: "Ghost-Core-Setup-${version}.${ext}",
    installerIcon: "build/icon.ico",
    uninstallerIcon: "build/icon.ico",
    installerHeaderIcon: "build/icon.ico",
  },
  directories: { output: "dist" },
  ...(owner && repo ? {
    publish: [{ provider: "github", owner, repo, releaseType: "release" }],
  } : {}),
};
