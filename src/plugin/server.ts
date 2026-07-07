import { createServer } from "node:http";
import { readFileSync, existsSync, createReadStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { ANTIGRAVITY_REDIRECT_URI } from "../constants";

interface OAuthListenerOptions {
  /**
   * How long to wait for the OAuth redirect before timing out (in milliseconds).
   */
  timeoutMs?: number;
}

export interface OAuthListener {
  /**
   * Resolves with the callback URL once Google redirects back to the local server.
   */
  waitForCallback(): Promise<URL>;
  /**
   * Cleanly stop listening for callbacks.
   */
  close(): Promise<void>;
}

const redirectUri = new URL(ANTIGRAVITY_REDIRECT_URI);
const callbackPath = redirectUri.pathname || "/";

/**
 * Detect if running in OrbStack Docker with --network host mode.
 * OrbStack's host networking only forwards ports bound to 127.0.0.1 to macOS.
 */
function isOrbStackDockerHost(): boolean {
  // Check if we're in Docker
  if (!existsSync("/.dockerenv")) {
    return false;
  }

  // Check for OrbStack-specific indicators
  // OrbStack sets specific environment variables or has identifiable characteristics
  try {
    // OrbStack containers often have /run/.containerenv or specific mount patterns
    // Also check if /proc/version contains orbstack
    if (existsSync("/proc/version")) {
      const version = readFileSync("/proc/version", "utf8").toLowerCase();
      if (version.includes("orbstack")) {
        return true;
      }
    }

    // Check hostname pattern (OrbStack uses specific patterns)
    const hostname = process.env.HOSTNAME || "";
    if (
      hostname.startsWith("orbstack-") ||
      hostname.endsWith(".orb") ||
      hostname === "orbstack"
    ) {
      return true;
    }

    // Check for OrbStack's network host mode by looking at resolv.conf
    // OrbStack with --network host has specific DNS configuration
    if (existsSync("/etc/resolv.conf")) {
      const resolv = readFileSync("/etc/resolv.conf", "utf8");
      if (resolv.includes("orb.local") || resolv.includes("orbstack")) {
        return true;
      }
    }

    // Fallback: Check if running on macOS/Darwin host via Docker
    // This is a heuristic - if in Docker on Linux but /proc/version shows darwin-like patterns
    if (process.platform === "linux" && existsSync("/.dockerenv")) {
      // Most OrbStack containers will have been caught above
      // For safety, also check common OrbStack mount patterns
      if (existsSync("/run/host-services")) {
        return true;
      }
    }
  } catch {
    // Ignore errors, fall through to default
  }

  return false;
}

/**
 * Detect WSL (Windows Subsystem for Linux) environment.
 */
function isWSL(): boolean {
  if (process.platform !== "linux") return false;
  try {
    const release = readFileSync("/proc/version", "utf8").toLowerCase();
    return release.includes("microsoft") || release.includes("wsl");
  } catch {
    return false;
  }
}

/**
 * Detect remote/SSH environment where localhost may not be accessible from browser.
 */
function isRemoteEnvironment(): boolean {
  if (
    process.env.SSH_CLIENT ||
    process.env.SSH_TTY ||
    process.env.SSH_CONNECTION
  ) {
    return true;
  }
  if (process.env.REMOTE_CONTAINERS || process.env.CODESPACES) {
    return true;
  }
  return false;
}

/**
 * Determine the best bind address for the OAuth callback server.
 *
 * Priority:
 * 1. COWRANGLER_ANTIGRAVITY_OAUTH_BIND environment variable (user override)
 * 2. OrbStack Docker with --network host: 127.0.0.1 (required for port forwarding)
 * 3. WSL/SSH/Remote: 0.0.0.0 (needed for cross-network access)
 * 4. Default: 127.0.0.1 (most secure for local development)
 */
function getBindAddress(): string {
  // Allow user override via environment variable
  const envBind = process.env.COWRANGLER_ANTIGRAVITY_OAUTH_BIND;
  if (envBind) {
    return envBind;
  }

  // OrbStack Docker needs 127.0.0.1 for --network host port forwarding
  if (isOrbStackDockerHost()) {
    return "127.0.0.1";
  }

  // WSL and remote environments need 0.0.0.0 to be reachable
  if (isWSL() || isRemoteEnvironment()) {
    return "0.0.0.0";
  }

  // Default to 127.0.0.1 for security (local-only access)
  return "127.0.0.1";
}

/**
 * Starts a lightweight HTTP server that listens for the Antigravity OAuth redirect
 * and resolves with the captured callback URL.
 */
export async function startOAuthListener({
  timeoutMs = 5 * 60 * 1000,
}: OAuthListenerOptions = {}): Promise<OAuthListener> {
  const port = redirectUri.port
    ? Number.parseInt(redirectUri.port, 10)
    : redirectUri.protocol === "https:"
      ? 443
      : 80;
  const origin = `${redirectUri.protocol}//${redirectUri.host}`;

  let settled = false;
  let resolveCallback: (url: URL) => void;
  let rejectCallback: (error: Error) => void;
  let timeoutHandle: NodeJS.Timeout;
  const callbackPromise = new Promise<URL>((resolve, reject) => {
    resolveCallback = (url: URL) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      resolve(url);
    };
    rejectCallback = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timeoutHandle) clearTimeout(timeoutHandle);
      reject(error);
    };
  });

  const ASSETS_DIR = (() => {
    const __dirname = dirname(fileURLToPath(import.meta.url));
    const candidates = [
      join(__dirname, "assets"),
      join(__dirname, "../assets"),
      join(__dirname, "../../assets"),
      join(process.cwd(), "assets"),
    ];
    for (const c of candidates) {
      if (existsSync(join(c, "icon.png"))) return c;
    }
    return candidates[0];
  })();

  let faviconDataUri = "";
  try {
    const buf = readFileSync(join(ASSETS_DIR, "favicon.ico"));
    faviconDataUri = `data:image/x-icon;base64,${buf.toString("base64")}`;
  } catch {}

  const faviconTag = faviconDataUri
    ? `<link rel="icon" type="image/x-icon" href="${faviconDataUri}">`
    : `<link rel="icon" type="image/x-icon" href="/favicon.ico">`;

  const successResponse = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Cowrangler — Connection Successful</title>
${faviconTag}
<style>
  :root {
    --bg: #0B0B0C;
    --card: #161618;
    --card-border: rgba(255,255,255,0.06);
    --text: #F5F4EE;
    --muted: #9A9A96;
    --accent: #E4A672;
    --success: #10B981;
  }
  * { box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background:
      radial-gradient(900px 500px at 50% -10%, rgba(228,166,114,0.10), transparent 60%),
      radial-gradient(700px 500px at 50% 120%, rgba(16,185,129,0.06), transparent 60%),
      var(--bg);
    color: var(--text);
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    margin: 0;
    -webkit-font-smoothing: antialiased;
  }
  .container {
    position: relative;
    text-align: center;
    background: linear-gradient(180deg, rgba(255,255,255,0.02), rgba(255,255,255,0)) , var(--card);
    padding: 44px 40px 40px;
    border-radius: 22px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.45), 0 2px 0 rgba(255,255,255,0.03) inset;
    border: 1px solid var(--card-border);
    max-width: 380px;
    width: calc(100% - 40px);
    animation: rise 480ms cubic-bezier(0.16, 1, 0.3, 1) both;
  }
  .brand-mark {
    position: relative;
    width: 84px;
    height: 84px;
    margin: 0 auto 22px;
  }
  .brand-mark img {
    width: 84px;
    height: 84px;
    border-radius: 22%;
    box-shadow: 0 8px 24px rgba(0,0,0,0.55);
    display: block;
  }
  .check {
    position: absolute;
    right: -6px;
    bottom: -6px;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: var(--success);
    border: 3px solid var(--card);
    display: flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 4px 12px rgba(16,185,129,0.4);
    animation: pop 420ms cubic-bezier(0.16, 1, 0.3, 1) 260ms both;
  }
  .check svg { width: 16px; height: 16px; }
  .check path {
    stroke-dasharray: 20;
    stroke-dashoffset: 20;
    animation: draw 320ms ease-out 460ms forwards;
  }
  .wordmark {
    font-size: 12px;
    letter-spacing: 0.18em;
    text-transform: uppercase;
    color: var(--accent);
    margin: 0 0 10px;
    font-weight: 600;
  }
  h1 { font-size: 22px; margin: 0 0 10px; font-weight: 650; letter-spacing: -0.01em; }
  p { color: var(--muted); font-size: 14.5px; margin: 0; line-height: 1.55; }
  .hint { margin-top: 22px; font-size: 12.5px; color: rgba(154,154,150,0.7); }
  @keyframes rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
  @keyframes pop  { from { opacity: 0; transform: scale(0.4); } to { opacity: 1; transform: scale(1); } }
  @keyframes draw { to { stroke-dashoffset: 0; } }
  @media (prefers-reduced-motion: reduce) {
    .container, .check, .check path { animation: none; }
    .check path { stroke-dashoffset: 0; }
  }
</style>
</head>
<body>
  <div class="container">
    <div class="brand-mark">
      <img src="/icon.png" alt="Cowrangler" />
      <span class="check" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M5 12.5l4.2 4.2L19 7" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </span>
    </div>
    <p class="wordmark">Cowrangler</p>
    <h1>Connection Successful</h1>
    <p>You can securely close this browser tab and return to Cowrangler.</p>
    <p class="hint">This tab will close automatically…</p>
  </div>
  <script>
    setTimeout(function () { try { window.close(); } catch (e) {} }, 2500);
  </script>
</body>
</html>`;

  timeoutHandle = setTimeout(() => {
    rejectCallback(new Error("Timed out waiting for OAuth callback"));
  }, timeoutMs);
  timeoutHandle.unref?.();

  const server = createServer((request, response) => {
    if (!request.url) {
      response.writeHead(400, { "Content-Type": "text/plain" });
      response.end("Invalid request");
      return;
    }

    const url = new URL(request.url, origin);

    if (url.pathname === "/icon.png" || url.pathname === "/favicon.ico") {
      const isIcon = url.pathname === "/icon.png";
      const filePath = join(ASSETS_DIR, isIcon ? "icon.png" : "favicon.ico");
      if (existsSync(filePath)) {
        response.writeHead(200, {
          "Content-Type": isIcon ? "image/png" : "image/x-icon",
          "Cache-Control": "public, max-age=3600"
        });
        createReadStream(filePath).pipe(response);
      } else {
        response.writeHead(404).end();
      }
      return;
    }

    if (url.pathname !== callbackPath) {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found");
      return;
    }

    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(successResponse);

    resolveCallback(url);

    setImmediate(() => {
      server.close();
    });
  });

  const bindAddress = getBindAddress();

  await new Promise<void>((resolve, reject) => {
    const handleError = (error: NodeJS.ErrnoException) => {
      server.off("error", handleError);
      if (error.code === "EADDRINUSE") {
        reject(
          new Error(
            `Port ${port} is already in use. ` +
              `Another process is occupying this port. ` +
              `Please terminate the process or try again later.`,
          ),
        );
        return;
      }
      reject(error);
    };
    server.once("error", handleError);
    server.listen(port, bindAddress, () => {
      server.off("error", handleError);
      resolve();
    });
  });

  server.on("error", (error) => {
    rejectCallback(error instanceof Error ? error : new Error(String(error)));
  });

  return {
    waitForCallback: () => callbackPromise,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (
            error &&
            (error as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
          ) {
            reject(error);
            return;
          }
          if (!settled) {
            rejectCallback(new Error("OAuth listener closed before callback"));
          }
          resolve();
        });
      }),
  };
}
