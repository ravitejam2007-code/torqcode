# Torqcode (`0.3.0`)

Torqcode is a Tauri v2 desktop code editor built with React, TypeScript, Vite, Monaco Editor, xterm.js, and Rust.

## Milestones Implemented

- **v0.1**: Desktop project foundation, workspace folder browsing, Monaco file editing, dirty-state tracking, and workspace state persistence.
- **v0.2**: Split editor groups, file create/rename/delete, project-wide search, integrated ConPTY terminal, external file-change handling, settings/project overrides, and theme switching.
- **v0.3 (AI Foundation)**: Provider abstraction, secure OS credential storage, OpenAI-compatible chat provider, and an integrated multi-turn AI Chat panel.

## AI Provider Configuration (v0.3)

Torqcode currently supports the **OpenAI-Compatible** Chat Completions provider (`POST /chat/completions`), allowing connection to OpenAI or any compatible gateway/local endpoint (for example, OpenAI, OpenRouter, Groq, or a local server exposing `/v1/chat/completions`).

### Non-Secret Provider Settings

Configure non-secret settings in **Settings -> AI Provider** (also accessible from the **Configure** button in the AI Chat panel or `Ctrl+,`):

- **Provider**: `OpenAI-Compatible`
- **API Base URL**: Base endpoint URL (defaults to `https://api.openai.com/v1`; must use `https://` or `http://` with a valid hostname and no embedded URL credentials)
- **Model ID**: Target model identifier (for example `gpt-4o-mini`)
- **Temperature (optional)**: Sampling temperature between `0.0` and `2.0`
- **System Prompt (optional)**: Instructions prepended to active conversations

Non-secret configuration is stored atomically in `<app_data_dir>/ai-config.json` with strict schema validation that rejects secret fields.

### Configuring, Replacing, or Removing Your API Key

1. Open **Settings -> AI Provider** (`Ctrl+,` -> **AI Provider**, or click **Configure** in the AI Chat panel).
2. Enter your key in the password-masked **API Key** field and click **Save Key** (or **Replace Key** to overwrite an existing key).
3. To delete stored credentials at any time, click **Remove Key**.

#### Credential Security Model

- API keys are stored exclusively in the operating system's secure credential storage via `keyring` (`Windows Credential Manager` on Windows, `Keychain` on macOS, `Secret Service` on Linux).
- API keys are never written to source code, Git-tracked files, `localStorage`, `settings.json`, `ai-config.json`, or diagnostic logs.
- Once saved, raw API keys are never returned to the WebView frontend; all HTTP API calls are executed from the Rust backend over native TLS (`reqwest` + `native-tls`) so CSP remains locked to `default-src 'self'`.
- Error messages and logs are scrubbed to redact bearer tokens, key prefixes, and exact credential strings.

## Running the Application

### Prerequisites

- Node.js (v20+ recommended) and npm
- Rust toolchain (`cargo` and `rustc`)
- Tauri v2 Windows prerequisites (WebView2 Runtime + MSVC Build Tools)

### Commands

```bash
# Install frontend dependencies
npm install

# Run full desktop app in development mode (Vite + Tauri)
npm run tauri dev

# Build production desktop app
npm run tauri build

# Run only the Vite web dev server (UI preview without Tauri backend)
npm run dev
```

To open the AI Chat panel inside the running app, click **AI Chat** in the top bar, click **AI: Off / On** in the status bar, or press `Ctrl+Shift+A`.

## Running Automated Verification

All checks run offline using local unit tests and mock providers/servers (no real API key or external network requests required):

```bash
# Verify version synchronization across package, Tauri, and Cargo manifests/lockfiles
npm run check:version

# TypeScript type checking
npx tsc --noEmit

# Frontend Vitest suite (AI provider abstraction, validation, credential IPC bridge, UI, shortcuts, store)
npm test

# Frontend production bundle
npm run build

# Rust backend unit & mock HTTP tests (credentials, AI config/transport, fs, search, watcher, terminal, settings)
cargo test --manifest-path src-tauri/Cargo.toml
```

## Known Limitations (v0.3 AI Foundation)

- **Active session conversation only**: Conversation history stays in memory while the app is open (including when toggling the AI Chat panel open/closed) and clears when restarting the app or clicking **Clear**.
- **Non-streaming responses**: Chat completions arrive as complete responses rather than token-by-token SSE streaming.
- **No autonomous editing or execution**: The v0.3 AI foundation provides conversational responses and code block copying only; autonomous file editing, diff apply, workspace indexing, and terminal command execution are out of scope for this milestone.
- **Single real provider adapter in UI**: Only `OpenAI-Compatible` is exposed in the user UI (`MockAIProvider` is available inside automated tests alongside the extensible `AIProviderRegistry`).
