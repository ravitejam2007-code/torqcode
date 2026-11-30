# Torqcode (`0.4.0`)

Torqcode is a Tauri v2 desktop code editor built with React, TypeScript, Vite, Monaco Editor, xterm.js, and Rust.

## Milestones & Features on This Branch

- **v0.1**: Desktop project foundation, workspace folder browsing, Monaco file editing, dirty-state tracking, and workspace state persistence.
- **v0.2**: Split editor groups, file create/rename/delete, project-wide search, integrated ConPTY terminal, external file-change handling, settings/project overrides, and theme switching.
- **v0.3 (AI Foundation)**: Provider abstraction, secure OS credential storage, configurable OpenAI / OpenAI-compatible chat providers (BYOK), and an integrated multi-turn AI Chat panel.
- **Simplified Fixed Workbench (`schemaVersion: 3`)**: Consistent, uncluttered layout replacing panel docking, floating windows, custom layout managers, and presets while preserving `workspace-state.json` compatibility and v1/v2 migration.
- **Developer Preview Features (v0.5 in progress)**: Git status, diff viewer, confirmation-gated stage/unstage/commit, explicit AI diff review, AI edit preview before apply, persistent AI task history (`ai-task-history.json`), and conflict-checked undo.

## Fixed Workbench Layout

- **Left Sidebar (Fixed `260px`)**: Houses **Explorer**, **Search**, and **Git** tabs in place without movable or floating sidebars.
- **Center Editor**: Single or side-by-side split Monaco editor groups (`Ctrl+\`) with an adjustable split-editor ratio divider.
- **Bottom Terminal (Fixed `220px` when open)**: Integrated ConPTY terminal toggled cleanly in place without tearing down the active layout.
- **Right AI Chat (Fixed `340px` when open)**: Integrated BYOK AI assistant toggled cleanly in place, with explicit active-file attachment, user-approved Git diff review, preview-before-apply edits, conflict-checked undo, and task history inspection.
- **Compatible State Persistence**: Workspace state persists under `schemaVersion: 3` in `<app_data_dir>/workspace-state.json`, retaining backward-compatible deserialization and automatic migration from older v1/v2 saved state without deleting existing user files.

## AI Provider Configuration

Torqcode supports:

1. **OpenAI** (`openai`): Uses OpenAI's Chat Completions endpoint (`https://api.openai.com/v1/chat/completions`) and stores credentials separately in OS credential storage.
2. **OpenAI-Compatible** (`openai-compatible`): Configurable provider option for any OpenAI-compatible `/chat/completions` endpoint with custom **Provider Display Name**, **API Base URL**, **API Key**, and **Model ID**, plus optional verified presets (**OpenRouter**, **Groq**, **DeepSeek**, **Together AI**, **Google Gemini**, **Mistral AI**).

### Non-Secret Provider Settings

Configure non-secret settings in **Settings -> AI Provider** (also accessible from the **Configure** button in the AI Chat panel or `Ctrl+,`):

- **Provider**: `OpenAI` or `OpenAI-Compatible`
- **Provider Preset (optional, OpenAI-Compatible)**: `Custom Endpoint` or a verified compatible preset (`OpenRouter`, `Groq`, `DeepSeek`, `Together AI`, `Google Gemini`, `Mistral AI`)
- **Provider Display Name (OpenAI-Compatible)**: User-facing label shown in the AI Chat panel and diff review header
- **API Base URL**: Base endpoint URL (`https://` or `http://`, valid hostname, no whitespace, no query/fragment, and no embedded credentials)
- **Model ID**: Target model identifier enabled for your account (for example `gpt-4o-mini`)
- **Temperature (optional)**: Sampling temperature between `0.0` and `2.0`
- **System Prompt (optional)**: Instructions prepended to active conversations

You must supply your own valid API key and a Model ID accessible on your provider account; Torqcode does not provide keys or guarantee free model access. Non-secret configuration is stored atomically in `<app_data_dir>/ai-config.json` with strict schema and token validation that rejects secret fields.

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

## Known Limitations

- **Fixed Workbench Geometry**: Panels stay in their fixed workbench regions (Left Sidebar tabs for Explorer/Search/Git, Center Split Editor with ratio divider, Bottom Terminal toggle, Right AI Chat toggle) rather than supporting free docking, floating windows, reordering, or custom presets.
- **Active session conversation only**: Conversation history stays in memory while the app is open (including when toggling AI Chat open or hidden) and clears when restarting the app or clicking **Clear**; applied/reviewed AI tasks are logged separately in task history without secrets.
- **Non-streaming responses**: Chat completions arrive as complete responses rather than token-by-token SSE streaming.
- **Explicit user approval required**: Proposed AI file edits are previewed as diffs before writing, terminal commands never auto-run from AI output, and Git stage/unstage/commit actions require explicit user confirmation.
- **OpenAI & OpenAI-Compatible Chat Completions**: `OpenAI` (`openai`) and configurable `OpenAI-Compatible` (`openai-compatible`) adapters use Chat Completions (`POST /chat/completions`) (`MockAIProvider` exists only in automated tests).
