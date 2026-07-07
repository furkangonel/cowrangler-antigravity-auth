# Cowrangler Antigravity Auth Plugin

This is the Google Antigravity OAuth login and LLM request interceptor plugin for **Cowrangler**. It enables seamless authentication and request routing for Antigravity, allowing you to use your Google credentials to access premium models.

## Features

- **Google OAuth Integration**: Provides an automated, seamless OAuth flow for authenticating with Google Antigravity.
- **Custom Callback Page**: A beautifully styled "Connection Successful" loopback HTML page that perfectly matches the Cowrangler design language.
- **LLM Request Interception**: Authenticates and intercepts requests on behalf of Cowrangler.
- **Dual Quota System**: Intelligently balances load and manages token lifecycles to maintain connection stability.

## Architecture

This plugin runs a local HTTP server during the authentication phase to listen for the OAuth callback from Google. Upon a successful redirect, it captures the authentication tokens and serves a local asset-backed HTML success page. 

It also functions as a request interceptor for LLM calls, injecting the necessary Google/Antigravity headers, managing session states, and handling rate limits.

## Installation and Integration

This plugin is designed to be used internally within the Cowrangler ecosystem. 

1. Ensure the plugin is available locally or installed in your `cowrangler` project:
   ```bash
   # Build the plugin
   cd cowrangler-antigravity-auth
   npm install
   npm run build
   ```

2. To integrate it into **Cowrangler**, simply add the built plugin to your Cowrangler configuration file (typically `cowrangler.json` or `config.json` inside your user directory, e.g., `~/.config/cowrangler/cowrangler.json`):
   ```json
   {
     "plugins": [
       "/absolute/path/to/cowrangler-antigravity-auth"
     ]
   }
   ```
   *Note: If the plugin is published or linked as an npm package, you can refer to it by its package name instead of the absolute path.*
   
   **Alternatively (Cowrangler Desktop):**
   You can easily add this plugin via the graphical interface by navigating to **Customize > Plugins** in the Cowrangler Desktop app and adding the path or package name.

3. Once added, authenticate by running the auth command in Cowrangler:
   ```bash
   cowrangler auth login
   ```
   This will start the OAuth flow and open a browser window to authenticate with your Google account. Upon success, you'll see the Cowrangler branded "Connection Successful" page.

4. You can now run Cowrangler using Antigravity models:
   ```bash
   cowrangler run "Your prompt here" --model=google/antigravity-gemini-3-pro
   ```


## License

MIT License. See [LICENSE](LICENSE) for details.

