import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../..");

const sharedResult = spawnSync("pnpm", ["--filter", "@musound/shared", "build"], {
  cwd: repoRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});

if (sharedResult.error) {
  console.error(sharedResult.error);
  process.exit(1);
}

if ((sharedResult.status ?? 1) !== 0) {
  process.exit(sharedResult.status ?? 1);
}

const result = spawnSync("pnpm", ["--filter", "@musound/web", "build"], {
  cwd: repoRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    TAURI_BUILD: "1",
  },
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}

process.exit(result.status ?? 1);
