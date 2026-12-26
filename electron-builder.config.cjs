const repository = process.env.GITHUB_REPOSITORY || "";
const [owner, repo] = repository.split("/");

module.exports = {
  appId: "com.ghostcore.app",
  productName: "Ghost Core",
  files: ["main.js", "game-library.js", "preload.js", "supabase-config.json", "app/**/*"],
  win: { target: ["portable", "nsis"] },
  nsis: { artifactName: "Ghost-Core-Setup-${version}.${ext}" },
  directories: { output: "dist" },
  ...(owner && repo ? {
    publish: [{ provider: "github", owner, repo, releaseType: "release" }],
  } : {}),
};
