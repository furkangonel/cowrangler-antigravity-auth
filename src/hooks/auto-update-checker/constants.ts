import * as path from "node:path";
import * as os from "node:os";

export const PACKAGE_NAME = "cowrangler-antigravity-auth";
export const NPM_REGISTRY_URL = `https://registry.npmjs.org/-/package/${PACKAGE_NAME}/dist-tags`;
export const NPM_FETCH_TIMEOUT = 5000;

function getCacheDir(): string {
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA ?? os.homedir(), "cowrangler");
  }
  return path.join(os.homedir(), ".cache", "cowrangler");
}

export const CACHE_DIR = getCacheDir();
export const INSTALLED_PACKAGE_JSON = path.join(
  CACHE_DIR,
  "node_modules",
  PACKAGE_NAME,
  "package.json"
);

function getUserConfigDir(): string {
  if (process.platform === "win32") {
    return process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");
  }
  return process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
}

export const USER_CONFIG_DIR = getUserConfigDir();
export const USER_COWRANGLER_CONFIG = path.join(USER_CONFIG_DIR, "cowrangler", "cowrangler.json");
export const USER_COWRANGLER_CONFIG_JSONC = path.join(USER_CONFIG_DIR, "cowrangler", "cowrangler.jsonc");
