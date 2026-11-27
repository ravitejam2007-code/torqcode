# Torqcode (`0.4.0`)

Torqcode is a Tauri v2 desktop code editor built with React, TypeScript, Vite, Monaco Editor, xterm.js, and Rust.

## Milestones Implemented

- **v0.1**: Desktop project foundation, workspace folder browsing, Monaco file editing, dirty-state tracking, and workspace state persistence.
- **v0.2**: Split editor groups, file create/rename/delete, project-wide search, integrated ConPTY terminal, external file-change handling, settings/project overrides, and theme switching.
- **v0.3 (AI Foundation)**: Provider abstraction, secure OS credential storage, OpenAI-compatible chat provider, and an integrated multi-turn AI Chat panel.
- **v0.4 (Custom Workspace Alpha)**: Dockable/floating/reorderable workbench panels, versioned `schemaVersion: 3` layout persistence with safe default reset, starter and custom workflow presets, and secret-safe `torqcode.preset.v1` JSON import/export.

## Custom Workspace Layouts & Workflow Presets (v0.4)

- **Flexible Panel Docking**: Move supported panels (`Explorer`, `Search`, `AI Chat`, `Terminal`) across `left`, `right`, and `bottom` docks, reorder panels within docks, undock into draggable/resizable in-app floating panels, hide panels, or restore them cleanly without losing live terminal or search state.
- **Versioned Persistence & Recovery**: Workspace layouts persist under `schemaVersion: 3` in `<app_data_dir>/workspace-state.json` with automatic migration from legacy v1/v2 state and deterministic clamping/fallback if corrupt panel docks or bounds are encountered. Use **Reset Default Layout** to recover the baseline layout at any time.
- **Workflow Presets (`Ctrl+Alt+P`)**: Open **Workspace Layouts & Workflow Presets** from the top bar, status bar, or `Ctrl+Alt+P`. Includes read-only starter presets (**Focused Coding**, **Code Review**, **Debugging**, **Learning**) plus custom preset save, rename, duplicate, update, and delete persisted in `<app_data_dir>/workspace-presets.json`.
- **Reversible Preset Switching**: Applying a preset preserves all open files and unsaved dirty edits (safely merging split-group tabs if a preset uses single-group layout) and allows one-click **Revert Previous Preset**.
- **Sanitized Import / Export (`torqcode.preset.v1`)**: Exported preset bundles exclude API keys and secrets. Imported JSON is bounded to 256 KB and rejects forbidden secret/credential keys, bearer or prefixed secret tokens, prototype pollution keys, malformed schemas, and unsafe `terminalShell` overrides. Incompatible tools or missing providers generate non-blocking warnings without auto-routing AI requests.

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

## Known Limitations (v0.4 Custom Workspace Alpha)

- **Unavailable future-milestone panels omitted safely**: Git source control (`git`), standalone diff (`diff`), and DAP debugging (`debug`) panels are not yet implemented; presets referencing them (such as `Code Review` and `Debugging`) omit those tools cleanly and display compatibility warnings.
- **In-app floating panels**: Undocked panels float within the Torqcode desktop window rather than spawning detached OS windows across monitors.
- **Active session conversation only**: Conversation history stays in memory while the app is open (including when toggling/moving the AI Chat panel) and clears when restarting the app or clicking **Clear**.
- **Non-streaming responses**: Chat completions arrive as complete responses rather than token-by-token SSE streaming.
- **No autonomous editing or execution**: Autonomous multi-file editing, patch apply, workspace indexing, and autonomous terminal execution are out of scope for v0.4.
- **Single real provider adapter in UI**: Only `OpenAI-Compatible` is exposed in the user UI (`MockAIProvider` exists in automated tests); explicit preset fallback policies require manual confirmation and never auto-route requests.
