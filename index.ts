import { GoogleOAuthPlugin } from "./src/plugin.js";
import { authorizeAntigravity, exchangeAntigravity } from "./src/antigravity/oauth.js";

export async function setup(ctx: any) {
  // 1. Register custom models in Cowrangler
  const models = [
    { id: "google/antigravity-gemini-3.5-flash", name: "Gemini 3.5 Flash (Antigravity)", thinking: true, vision: true },
    { id: "google/antigravity-gemini-3.1-pro", name: "Gemini 3.1 Pro (Antigravity)", thinking: true, vision: true },
    { id: "google/antigravity-claude-sonnet-4-6-thinking", name: "Claude Sonnet 4.6 Thinking (Antigravity)", thinking: true, vision: true },
    { id: "google/antigravity-claude-opus-4-6-thinking", name: "Claude Opus 4.6 Thinking (Antigravity)", thinking: true, vision: true },
    { id: "google/antigravity-gpt-oss-120b-medium", name: "GPT-OSS 120B Medium (Antigravity)", thinking: false, vision: false },
  ];

  for (const m of models) {
    ctx.registerModel(m.id, {
      contextWindow: 1_000_000,
      maxOutputTokens: 128_000,
      inputPricePerMToken: 0,
      outputPricePerMToken: 0,
      supportsThinking: m.thinking,
      supportsVision: m.vision,
      supportsCaching: true,
      nativeToolCalling: true,
      provider: "google",
      displayName: m.name,
    });
  }

  // 2. Mock context client required by original setup method
  const client: any = {
    tui: {
      showToast: async (opts: any) => {
        console.log(`[Antigravity Auth] Toast:`, opts.body?.message);
      }
    },
    session: {
      prompt: async () => {}
    }
  };

  const directory = ctx.pluginDir;

  // Host-managed full-auth store. The upstream plugin's account storage only
  // persists the refresh token; but its `auth.loader` (cowrangler contract)
  // expects getAuth() to return the LIVE auth incl. a valid access token +
  // expiry. We persist the full exchange result here so getAuth can return it,
  // and the loader's own refresh logic handles expiry from the refresh token.
  const hostAuthPath = async (): Promise<string> => {
    const nodePath = await import("node:path");
    const { getStoragePath } = await import("./src/plugin/storage.js");
    return nodePath.join(nodePath.dirname(getStoragePath()), "antigravity-host-auth.json");
  };
  const writeHostAuth = async (auth: { access?: string; refresh: string; expires?: number }) => {
    const fs = await import("node:fs");
    const p = await hostAuthPath();
    fs.writeFileSync(p, JSON.stringify(auth), { encoding: "utf-8", mode: 0o600 });
  };
  const readHostAuth = async (): Promise<{ access?: string; refresh: string; expires?: number } | null> => {
    try {
      const fs = await import("node:fs");
      const p = await hostAuthPath();
      if (!fs.existsSync(p)) return null;
      return JSON.parse(fs.readFileSync(p, "utf-8"));
    } catch {
      return null;
    }
  };

  // 3. Initialize the original GoogleOAuthPlugin
  const pluginRes = await GoogleOAuthPlugin({ client, directory });

  // 4. Register a user-triggerable Sign-in action.
  // This is the missing surface: without stored accounts the interceptor below
  // throws "No Antigravity accounts configured". This action runs the full
  // OAuth flow (browser consent -> code -> token exchange -> persist accounts).
  ctx.registerAction({
    id: "login",
    title: "Sign in with Google (Antigravity)",
    description: "Authorize a Google account to use Antigravity Gemini/Claude models.",
    icon: "LogIn",
    run: async ({ openUrl, log }: any) => {
      const { startOAuthListener } = await import("./src/plugin/server.js");
      const { saveAccounts } = await import("./src/plugin/storage.js");
      log("Starting Google Antigravity sign-in…");
      const listener = await startOAuthListener();
      try {
        const authz = await authorizeAntigravity("");
        log("Opening browser for Google consent…");
        await openUrl(authz.url);
        const cbUrl = await listener.waitForCallback();
        const code = cbUrl.searchParams.get("code");
        const state = cbUrl.searchParams.get("state");
        if (!code || !state) {
          return { ok: false, message: "No authorization code returned from Google." };
        }
        const result = await exchangeAntigravity(code, state);
        if (result.type !== "success") {
          return { ok: false, message: (result as any).error || "Token exchange failed." };
        }
        await saveAccounts({
          version: 4,
          accounts: [
            {
              email: result.email,
              refreshToken: result.refresh,
              projectId: result.projectId,
              addedAt: Date.now(),
              lastUsed: Date.now(),
            },
          ],
          activeIndex: 0,
        });
        // Persist the FULL auth (incl. live access token + expiry) for getAuth.
        await writeHostAuth({
          access: result.access,
          refresh: `${result.refresh}|${result.projectId || ""}`,
          expires: result.expires,
        });
        const who = result.email ? ` as ${result.email}` : "";
        log(`Signed in${who}.`);
        return { ok: true, message: `Signed in${who}. Antigravity models are ready.` };
      } finally {
        await listener.close().catch(() => {});
      }
    },
  });

  // 5. Register the custom provider request/fetch interceptor
  ctx.registerProviderInterceptor("google", {
    apiKey: "dummy-oauth",
    // Readiness probe: the host uses this to lock Antigravity models in the
    // model picker until a Google account has been authorized.
    status: async () => {
      try {
        const { loadAccounts } = await import("./src/plugin/storage.js");
        const accountsData = await loadAccounts();
        const ready = !!(accountsData && accountsData.accounts.length > 0);
        return { ready, reason: ready ? undefined : "Sign-in required", actionId: "login" };
      } catch {
        return { ready: false, reason: "Sign-in required", actionId: "login" };
      }
    },
    fetch: pluginRes.auth.loader
      ? async (input: any, init?: any) => {
          // Wrap loader fetch call. Prefer the host-managed full auth (has a
          // live access token + expiry); fall back to the refresh-only account
          // store. The loader refreshes from the refresh token when expired.
          const getAuth = async () => {
            const hostAuth = await readHostAuth();
            if (hostAuth && hostAuth.refresh) {
              return {
                type: "oauth",
                refresh: hostAuth.refresh,
                access: hostAuth.access,
                expires: hostAuth.expires,
              };
            }
            const { loadAccounts } = await import("./src/plugin/storage.js");
            const accountsData = await loadAccounts();
            if (accountsData && accountsData.accounts.length > 0) {
              const active = accountsData.accounts[accountsData.activeIndex ?? 0];
              return {
                type: "oauth",
                refresh: `${active.refreshToken}|${active.projectId || ""}`,
                access: (active as any).accessToken,
                expires: (active as any).expiresAt,
              };
            }
            throw new Error("No Antigravity accounts configured. Please run login setup.");
          };
          
          const loaderResult: any = await pluginRes.auth.loader(getAuth, { models: {} });
          if (loaderResult && typeof loaderResult.fetch === "function") {
            return loaderResult.fetch(input, init);
          }
          return fetch(input, init);
        }
      : undefined,
  });

  console.log("[Antigravity Auth] Plugin successfully initialized and registered under 'google' provider.");
}

export {
  AntigravityCLIOAuthPlugin,
  GoogleOAuthPlugin,
} from "./src/plugin.js";

export {
  authorizeAntigravity,
  exchangeAntigravity,
} from "./src/antigravity/oauth.js";
