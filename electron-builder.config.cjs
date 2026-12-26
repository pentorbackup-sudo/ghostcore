const repository = process.env.GITHUB_REPOSITORY || "";
const [owner, repo] = repository.split("/");

module.exports = {
  appId: "com.ghostcore.app",
  productName: "Ghost Core",
  files: ["main.js", "game-library.js", "game-mode-service.js", "social-service.js", "preload.js", "supabase-config.json", "app/**/*"],
  win: { target: ["portable", "nsis"], icon: "build/icon.ico" },
  nsis: {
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
