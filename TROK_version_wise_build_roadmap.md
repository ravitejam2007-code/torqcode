# TROK --- Version-Wise Product Build Roadmap

## AI Code Editor with BYOK and a Fixed, Focused Workbench

**Document purpose:** A practical, staged plan for designing, building,
testing, and releasing TROK.\
**Product direction:** A developer-focused AI coding environment where
users bring their own model/API keys inside a clean, predictable fixed
workbench.

> This is a proposed roadmap, not a commitment to dates. Version scope
> should be adjusted based on team size, technical validation, and user
> feedback.

------------------------------------------------------------------------

## 1. Product vision

TROK is an AI code editor/workspace that gives developers control
over: 1. **AI provider and model choice** --- BYOK, provider switching,
and model-specific configuration. 2. **Predictable workbench layout** ---
fixed left sidebar tabs (`Explorer`, `Search`, `Git`), center
split-capable editor with adjustable split divider, collapsible bottom
terminal, and collapsible right AI Chat panel. 3. **Focused defaults** ---
in-place terminal and AI chat toggles without panel-docking, floating
window, or preset clutter. 4. **Project context** --- deliberate control
over which files, folders, symbols, diffs, and terminal output are
supplied to AI. 5. **Transparency** --- visible usage estimates, request
history, and clear provider errors.

### Initial target users

-   Developers who already have API keys or use local models.
-   Developers who want to choose providers/models rather than be locked
    into one subscription.
-   Developers who prefer a clean, predictable workspace for coding,
    reviewing diffs, debugging, and learning.

### Product principles

-   Never imply that a provider's API is free or unlimited; provider
    pricing, quotas, and terms apply.
-   Keep API keys local and protect them using the operating system's
    secure credential store where available.
-   Make AI context visible and user-controllable.
-   Treat provider integrations as replaceable modules.
-   Prefer reliable core editor behavior over a large feature count.
-   Do not promise full compatibility with all VS Code extensions unless
    it has been verified.

------------------------------------------------------------------------

## 2. Recommended technical direction

Choose the editor foundation early; this decision affects the entire
roadmap.

### Option A --- Monaco-based editor

Best when TROK needs a highly custom UI and the team is willing to build
more IDE capabilities.

Suggested components: - Desktop shell: **Tauri** for a smaller native
shell, or Electron if ecosystem needs justify it. - UI: React +
TypeScript. - Editor: Monaco. - Workbench layout: fixed left sidebar tabs
(`Explorer`, `Search`, `Git`), center split-capable editor, bottom
terminal toggle, and right AI Chat toggle. - State: lightweight reducer/store
conventions. - AI provider layer: an internal
provider/router interface; optionally use an SDK behind that
interface. - Local models: Ollama integration as a later provider
adapter. - Language intelligence: LSP client integration. - Debugging:
DAP integration, staged after the editor foundation. - Search: ripgrep
or equivalent. - Project index/metadata: SQLite where persistence is
needed. - Terminal: xterm.js plus a platform-appropriate process/PTY
layer. - Syntax/tree analysis: Tree-sitter where it provides measurable
value. - Token estimates: provider/model-aware token counting or
estimates; do not assume one tokenizer works for every model. -
Credentials: OS keychain/credential store; avoid plain-text API keys in
settings files.

### Option B --- Code-OSS-based foundation

Best when broad IDE capabilities and an extension-oriented foundation
matter more than full UI freedom. Validate licensing, branding,
extension marketplace access, and distribution requirements before
committing.

### Decision gate

Build a short technical spike before selecting the foundation: - Open,
edit, save, and reopen files. - Restore workspace state cleanly. - Run a
terminal command. - Connect one remote AI provider using a user-supplied
key. - Confirm packaging and credential storage work on the first target
OS.

Document the decision and known limitations before starting the full
MVP.

------------------------------------------------------------------------

## 3. Version roadmap at a glance

  -----------------------------------------------------------------------
  Version                 Release goal            Main outcome
  ----------------------- ----------------------- -----------------------
  0.1                     Technical prototype     Prove editor, layout,
                                                  file access, and one AI
                                                  provider

  0.2                     Core editor alpha       Reliable project/file
                                                  workflow and basic
                                                  terminal/search

  0.3                     BYOK AI alpha           Provider adapters,
                                                  chat, code actions, and
                                                  context controls

  0.4                     Fixed workbench &       Consistent panel layout,
                          state reliability       split editor ratio, and
                                                  schemaVersion 3 state
                                                  persistence/migration

  0.5                     Developer preview       Git integration,
                                                  history, error
                                                  handling, and usability
                                                  polish

  0.9                     Release candidate       Security, performance,
                                                  packaging,
                                                  accessibility, and
                                                  regression hardening

  1.0                     Public launch           Stable core editor,
                                                  BYOK, predictable
                                                  workbench, and
                                                  documented support

  1.x                     Iterative expansion     Local models, advanced
                                                  context, extensibility,
                                                  and collaboration
                                                  options
  -----------------------------------------------------------------------

------------------------------------------------------------------------

# 4. Detailed version plan

## Version 0.1 --- Technical prototype

### Objective

Validate the highest-risk technical decisions before building a broad
feature set.

### Scope

-   Desktop app shell and initial window.
-   Open a folder as a project.
-   File tree with open/close files.
-   Monaco editor with basic syntax highlighting.
-   File read/write and dirty-state indicator.
-   Fixed panel layout proof of concept.
-   Persist and restore workspace open files and active sidebar state.
-   One AI provider proof of concept using a user-entered API key.
-   Minimal settings screen.
-   Basic logs for diagnosing failures.

### Exclude

-   Multi-provider routing.
-   Complex layout builders or preset managers.
-   Extension marketplace.
-   Advanced Git UI.
-   Multi-agent workflows.
-   Cloud sync or account system.

### Acceptance criteria

-   User can open a project, edit a file, save it, close the app, and
    reopen it.
-   Layout restores correctly after restart.
-   A prompt can be sent to one provider and a response displayed.
-   Key is not written to plain-text application settings.
-   Provider failure is shown clearly without crashing the editor.

### Deliverable

A working internal prototype plus a short technical decision record
documenting editor foundation, shell, layout library, and credential
approach.

------------------------------------------------------------------------

## Version 0.2 --- Core editor alpha

### Objective

Make TROK usable for ordinary coding sessions before adding complex AI
behavior.

### Features

-   Project explorer with create, rename, delete, and
    reveal-in-file-system actions.
-   Tabs, split editor groups, close/reopen file, and dirty-state
    handling.
-   Basic global/project settings.
-   File watching for external changes.
-   Find in file and project-wide search.
-   Integrated terminal with configurable shell.
-   Keyboard shortcut system for core actions.
-   Recent projects.
-   Basic error reporting and crash-safe state restoration.
-   Initial light/dark themes.

### Engineering requirements

-   Handle unsaved changes safely.
-   Avoid blocking the UI during file operations and searches.
-   Add tests for file operations, settings persistence, and layout
    restoration.
-   Define supported OS targets and test packaging on each.

### Acceptance criteria

-   Common file operations work predictably.
-   External file changes are detected and resolved safely.
-   Search works on a representative medium-sized project.
-   Terminal can be opened, used, and closed without destabilizing the
    editor.
-   No critical data-loss bugs remain in the alpha test cycle.

------------------------------------------------------------------------

## Version 0.3 --- BYOK AI alpha

### Objective

Deliver the first coherent AI coding workflow with user control over
providers and context.

### Features

-   Provider abstraction with a consistent internal interface.
-   Initial remote provider adapters; start with one, then add only
    providers validated by demand.
-   Secure API-key entry, update, and removal.
-   Model selection per provider.
-   AI chat panel.
-   Send selected code, current file, or manually selected files as
    context.
-   Explain, summarize, generate, and edit-code actions.
-   Apply/reject proposed edits with a visible diff.
-   Request cancellation and clear loading/error states.
-   Basic conversation history stored locally.
-   Model/provider capability metadata, such as supported streaming or
    context size, where known.
-   Per-request usage/cost display when provider data is available;
    clearly label estimates.

### Context controls

-   Show the files or selections included in a request.
-   Let users remove context before sending.
-   Keep project-wide context opt-in.
-   Exclude common generated, binary, and ignored files by default where
    appropriate.
-   Do not silently upload the whole project.

### Acceptance criteria

-   User can configure a key and select a supported model.
-   User can see what context is being sent.
-   Generated edits are reviewable before application.
-   Provider errors, rate limits, and invalid keys produce actionable
    messages.
-   Secrets are redacted from logs.
-   Usage figures are labeled as provider-reported or estimated, not
    guaranteed exact.

------------------------------------------------------------------------

## Version 0.4 --- Fixed workbench & state reliability

### Objective

Provide a clean, predictable workbench layout with resilient state
persistence and migration, eliminating panel-docking and preset clutter.

### Features

-   Fixed Left Sidebar (`Explorer`, `Search`, and `Git` tabs).
-   Center Editor with single or side-by-side split groups and an
    adjustable split-editor ratio divider.
-   Bottom `Terminal` panel with an in-place open/close toggle.
-   Right `AI Chat` panel with an in-place open/close toggle.
-   Restore last workspace, open tabs, active sidebar tab, split ratio,
    and toggle state on launch.
-   Backward-compatible `workspace-state.json` deserialization and v1/v2
    to v3 schema migration without deleting existing user files.
-   Simplified out (removed from scope): panel docking/undocking,
    floating panel windows, reordering, outer panel resizing, layout
    reset actions, and custom layout/workflow presets.

### Acceptance criteria

-   Open tabs, active sidebar state, and split-editor ratios survive
    restart cleanly.
-   Existing saved workspace and legacy preset files do not prevent
    startup or get destructively overwritten.
-   Missing providers or keys do not prevent the workspace from opening.

------------------------------------------------------------------------

## Version 0.5 --- Developer preview

### Objective

Test TROK end-to-end with developers and resolve the largest workflow
gaps.

### Features

-   Git status and diff view.
-   Basic stage/unstage and commit workflow, if reliable within the
    chosen foundation.
-   AI-assisted code review of selected diffs.
-   Request/task history with prompt, model, context summary, and
    applied changes.
-   Undo/revert support for AI-applied edits, with safeguards.
-   Improved project search and navigation.
-   Better keyboard navigation and shortcut discoverability.
-   Onboarding checklist and sample project.
-   Diagnostics page for provider configuration and app environment.
-   Optional local model adapter, initially through Ollama, if demand
    and platform support justify it.

### Safety and trust

-   Require review before destructive or broad edits.
-   Clearly distinguish AI-generated changes from existing code.
-   Keep a recoverable path for applied edits.
-   Never run terminal commands automatically without explicit user
    approval.

### Acceptance criteria

-   A small external developer cohort can complete real coding tasks.
-   Critical bugs and data-loss issues are resolved before expanding
    features.
-   Feedback is collected on setup friction, context control, workbench
    reliability, and provider errors.

------------------------------------------------------------------------

## Version 0.9 --- Release candidate

### Objective

Stabilize the product and verify that its core promises hold across
supported environments.

### Workstreams

**Reliability** - Crash recovery and workspace-state validation. -
Robust handling of provider timeouts, rate limits, and network
interruptions. - Regression tests for file operations, workspace-state
persistence, AI edits, and settings.

**Security** - Audit credential storage and secret redaction. - Review
permissions and filesystem access. - Ensure logs and diagnostic exports
do not expose keys or sensitive code by default. - Document data flows:
what stays local and what is sent to providers.

**Performance** - Measure startup time, project load, search, editor
responsiveness, and memory usage. - Profile large files and
representative projects. - Keep indexing and AI preparation off the UI
thread.

**Accessibility and usability** - Keyboard-only navigation for core
workflows. - Clear focus states and readable contrast. - Screen-reader
review of important controls where feasible. - Error messages that
explain next steps.

**Distribution** - Signed installers where applicable. - Update
mechanism and rollback strategy. - Versioned settings and migration
tests. - Privacy policy, terms, support page, and release notes.

### Acceptance criteria

-   No known critical or high-severity defects.
-   Supported OS installation and update paths are tested.
-   Data handling and provider limitations are documented.
-   Release candidate feedback does not reveal a core architectural
    blocker.

------------------------------------------------------------------------

## Version 1.0 --- Public launch

### Launch scope

-   Reliable project/file editing.
-   Predictable fixed workbench with split-editor support and
    workspace-state persistence.
-   BYOK for the supported providers listed in official documentation.
-   AI chat and controlled code-edit actions.
-   Visible and editable request context.
-   Basic usage transparency.
-   Clean default panels (Explorer, Search, Git, Terminal, AI Chat)
    without workspace configuration clutter.
-   Search, terminal, and baseline Git workflow.
-   Secure credential handling.
-   Installation, onboarding, documentation, and support process.

### Explicitly document

-   Supported operating systems.
-   Supported providers and model capabilities.
-   Provider billing, quotas, and terms remain the user's
    responsibility.
-   Features not yet supported.
-   Known limitations versus full IDE/extension ecosystems.
-   How local data, credentials, logs, and AI requests are handled.

### Launch metrics

Track: - Successful first project open. - Successful first provider
connection. - Time to first useful AI response. - Consistent workbench
navigation and shortcut adoption. - AI edit acceptance/rejection. -
Crash-free sessions. -
Retention and qualitative feedback. - Provider-specific failure rates.

Do not optimize solely for AI request volume; prioritize successful
developer outcomes and trust.

------------------------------------------------------------------------

# 5. Post-launch versions

## Version 1.1 --- Provider and model flexibility

-   Add providers based on user demand and technical feasibility.
-   Provider/model capability comparison.
-   Optional per-task model preferences.
-   Explicit fallback rules with user-configurable consent.
-   Model-specific token/cost estimation improvements.
-   Clear behavior when a provider is unavailable.

## Version 1.2 --- Context and project intelligence

-   Project-aware indexing with user-visible scope.
-   Symbol-aware context retrieval using language tooling or syntax
    trees.
-   Context compression only when validated against quality tests.
-   Exclude/allow rules and per-project context policy.
-   Index reset and privacy controls.
-   Benchmark context relevance and latency before claiming savings.

## Version 1.3 --- Custom AI actions

-   User-defined prompts/actions.
-   Saved prompt actions and keyboard shortcuts.
-   Reusable prompt templates with variables.
-   Import/export actions.
-   Permission boundaries for file edits and terminal operations.

## Version 1.4 --- Local and offline workflows

-   Improve Ollama/local model support.
-   Local model discovery and connection diagnostics.
-   Clearly display model capability and resource requirements.
-   Offline editing and local project search.
-   Do not imply all AI features work offline unless they actually do.

## Version 1.5 --- Extensibility

-   Plugin/action API, if demand justifies the maintenance cost.
-   Documented extension boundaries and permissions.
-   Compatibility/version policy.
-   Sandboxed execution where feasible.
-   Curated integrations before an open marketplace.

## Later / research

-   Advanced agentic task execution with checkpoints and explicit
    permissions.
-   Multi-step plans with reviewable diffs.
-   Optional cloud sync for non-secret settings.
-   Collaboration features.
-   Deeper debugging and language-tooling support.

These should not delay the stable core product.

------------------------------------------------------------------------

# 6. Core architecture boundaries

Keep these modules separate so features can evolve independently:

1.  **Desktop shell** --- windowing, OS integration, updates, filesystem
    permissions.
2.  **Editor/workbench** --- editor groups, tabs, fixed sidebar tabs,
    and split-ratio state.
3.  **Project services** --- filesystem, file watching, search, project
    settings.
4.  **Language services** --- LSP and syntax/tree integrations.
5.  **Terminal/debug services** --- PTY and DAP integrations.
6.  **AI gateway** --- provider adapters, model metadata, request
    cancellation, streaming, errors.
7.  **Context builder** --- gathers only user-approved context and
    records what was included.
8.  **Edit engine** --- parses proposed edits, displays diffs,
    applies/reverts safely.
9.  **Context & safety guardrails** --- path exclusions, redaction rules,
    and confirmation gates; never store secrets.
10. **Persistence** --- settings, history, project metadata, and
    migrations.
11. **Security layer** --- credential storage, redaction, permissions,
    and diagnostics.

### Suggested provider interface responsibilities

-   Identify provider and model.
-   Validate configuration without exposing secrets.
-   Send request and stream response where supported.
-   Cancel request.
-   Normalize errors and usage metadata.
-   Declare capabilities and limitations.

Keep provider-specific behavior behind adapters. Avoid coupling the UI
directly to one provider SDK.

------------------------------------------------------------------------

# 7. Data and security rules

-   Store API keys in the OS credential store where supported.
-   Never commit keys to source control or include them in settings or
    diagnostic exports.
-   Redact secrets from logs, crash reports, and diagnostic bundles.
-   Make outbound AI context visible before sending.
-   Keep project indexing local by default unless a feature clearly
    requires remote processing.
-   Ask before running commands, applying broad edits, or performing
    destructive operations.
-   Make history retention and deletion understandable.
-   Version settings and workspace-state schemas; include migrations and
    recovery behavior.
-   Document which information is sent to each provider.

------------------------------------------------------------------------

# 8. Testing strategy

### Automated tests

-   Unit tests: settings, context exclusions, provider normalization,
    context selection.
-   Integration tests: file open/save, workspace-state restore, credential
    retrieval, provider mocks.
-   UI tests: core onboarding, fixed workbench toggles, AI request and
    diff review.
-   Security tests: secret redaction, path containment, diagnostic export.
-   Migration tests: old settings and workspace states load safely in
    newer versions.

### Manual test matrix

Test every supported OS for: - Install, update, uninstall. -
Open/edit/save/reopen project. - Restore workspace state. - Configure/remove
key. - Handle invalid key, quota/rate limit, timeout, and offline
state. - Apply/reject/revert AI edit. - Large project and large file
behavior. - Keyboard-only core workflow.

### Release gates

-   No known critical data-loss or credential exposure defects.
-   Core workflows pass on each supported OS.
-   Upgrade and downgrade/recovery behavior is documented.
-   Release notes list limitations and breaking changes.

------------------------------------------------------------------------

# 9. Team and execution guidance

For a small team, prioritize in this order: 1. Technical spike and
editor foundation. 2. Reliable file editing and workspace persistence.
3. One complete BYOK AI workflow. 4. Git workflow, AI edit preview/undo,
and task history. 5. User testing and hardening. 6. Additional providers
and advanced intelligence.

Avoid parallelizing too many foundational systems before the editor
foundation is proven. A practical first milestone is a thin vertical
slice: **open project → edit/save file → configure one key → ask AI with
selected context → review/apply diff → save and restore workspace state**.

------------------------------------------------------------------------

# 10. Decisions to make before implementation

-   Monaco-based custom editor or Code-OSS-based IDE foundation?
-   Tauri or Electron, based on target OS and native integration
    requirements?
-   Which OS is first-class at launch?
-   Which one AI provider is first in the prototype?
-   Which workspace settings should persist per workspace vs. stay
    default?
-   Which Git capabilities are required for launch?
-   What local data is retained, for how long, and how can users delete
    it?
-   What is the supported extension strategy, if any?

Record decisions with rationale, alternatives considered, and revisit
triggers.

------------------------------------------------------------------------

## Definition of a successful 1.0

TROK 1.0 is successful when a developer can install it, open a real
project, configure their own supported AI provider, control the context
sent to that provider, review AI changes safely, rely on a clean and
predictable workspace, and use the editor reliably without losing work.

**Build the dependable editor and trust model first. Add breadth only
after the core workflow is proven.**
