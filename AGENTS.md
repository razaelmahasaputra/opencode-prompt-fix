# AGENTS.md — opencode-prompt-fix

Context for AI agents working on this repository.

## Project overview

- **Name:** `prompt.ai-grammar-fix` (npm package name)
- **Repo:** https://github.com/razaelmahasaputra/opencode-prompt-fix
- **Type:** OpenCode TUI plugin (TypeScript, no build step)
- **Purpose:** Tidies up grammar, spelling, and clarity of the prompt draft currently being typed, without sending it. Preserves rigid tokens (skill/file/agent elements, slash commands, @mentions, URLs, code).
- **Plugin id:** `prompt.ai-grammar-fix`
- **Keybindings:** `Ctrl+Alt+G` opens a 2s action window: `F` fix, `R` revised, `T` technical, `H` humanized, `Y` typo, `S` stats modal, `M` model info modal (with `C` copy action); waiting runs the plain grammar fix. The window ignores keys while you type (buffer snapshot + 250ms reaction guard in `FOLLOWUP_MIN_DELAY_MS`).
- **Slash commands:** `/prompt` (default fix), `/prompt:fix`, `/prompt:revised`, `/prompt:technical`, `/prompt:humanized`, `/prompt:typo`
- **Runtime deps:** `@opencode/plugin ^2.6.7`, `openai ^7.82.1`
- **Dev deps:** `@types/node`, `@types/bun`, `@opentui/core` (types only, for matching real key events), `typescript`, `husky`

## Directory layout

```
src/
  core.ts        # Logic without OpenCode deps: masking, restore, revise, textarea write path
  core.test.ts   # Unit tests (bun test)
  tui.ts         # OpenCode TUI plugin: keymap, slash commands, toasts
install.sh       # Universal installer (bash, TUI-style output)
package.json
tsconfig.json
README.md
AGENTS.md
```

## Language rules

- All code, comments, UI strings, toasts, and documentation must be in **English**.
- Do not introduce Indonesian or other languages into source, comments, or user-facing messages.

## Code quality checks (run before every commit)

```sh
bun test              # must pass (currently 72 tests)
./node_modules/.bin/tsc --noEmit   # must be clean
```

- Never commit code that fails tests or typecheck.
- A Husky pre-commit hook (`.husky/pre-commit`) runs both `bun test` and `bun run typecheck`; install hooks with `bun install` (the `prepare` script runs `husky`).
- Prefer surgical edits over rewrites; keep changes minimal and focused.
- Preserve editor atomic marks: use `writeRevisedText` (segment-based) instead of `setText`/`replaceText` for writes.
- Keep token masking fail-closed: reject missing/duplicated/reordered placeholders and unclosed tags.

## Versioning (Semantic Versioning)

Format: `MAJOR.MINOR.PATCH` in `package.json` `"version"`.

- **PATCH** (0.0.x): bug fixes, small tweaks, no API change.
- **MINOR** (0.x.0): new features, backward compatible.
- **MAJOR** (x.0.0): breaking changes. Use `1.0.0` only when stable/production-ready.
- While `0.x.x`, the API is considered unstable.
- Every `npm publish` requires a unique, higher version than the registry.
- Bump the version in `package.json` before publishing; commit, push, and always create a Git tag: `git tag v<version> && git push --tags`.
- Current version: `0.2.0`.

## Configuration

- Plugin options live in OpenCode's default `~/.config/opencode/opencode.json` (or `.jsonc`) as a `plugins` array entry: `{ "package": "./plugins/prompt-ai-grammar-fix", "options": { ... } }`.
- Recognized `options`: `useOpencodeBuiltin`, `model`, `temperature`, `debug`.
- `src/core.ts` has `parseJsonc()` and `pluginOptionsFromConfig()`; `src/tui.ts` resolves `XDG_CONFIG_HOME`/`~/.config` and reads the file on each run.

## Environment variables

- `PROMPT_FIX_API_KEYS` — comma-separated OpenAI-compatible API keys (required for the external API path).
- `PROMPT_FIX_BASE_URL` — base URL (default `https://api.groq.com/openai/v1`).
- `PROMPT_FIX_MODEL` — model id (default `openai/gpt-oss-20b`).
- Never commit real keys; use placeholder `YOUR_API_KEY_HERE` in scripts.

## Applying changes without restarting Termux

The live plugin runs from `~/.config/opencode/plugins/prompt-ai-grammar-fix/` (OpenCode v2 loads it in place; there is no package cache). The repo `/data/data/com.termux/files/home/opencode-prompt-fix` is the dev/test copy and is kept in sync with the live plugin by copying source/docs over.

- **Config changes apply instantly** — no reload/restart needed. The plugin re-reads the matching `plugins` entry `options` from `~/.config/opencode/opencode.json` (or `opencode.jsonc`, honoring `XDG_CONFIG_HOME`) on every run (`run()` in `src/tui.ts` calls `loadPluginOptions()` fresh), so just press `Ctrl+Alt+G` again. When no entry exists, it falls back to the options OpenCode passes via `context.options` (e.g. from `cli.json`). The legacy `~/.config/opencode/prompt.ai-grammar-fix.json` files are no longer read.
- **Code changes** apply with the built-in `/reload` (OpenCode v2 hot-reloads the plugin directory with cache-busted imports; v1 needs a full restart). If `/reload` does not pick up a change (older versions or the Bun sibling-module cache), use `/restart` (restarts the TUI, not Termux) or quit and reopen Termux as a last resort.
- After changing code in the repo, copy `src/*.ts`, `package.json`, `tsconfig.json`, `README.md`, `AGENTS.md`, `install.sh`, `LICENSE`, `demo.gif`, `.gitignore` into the plugin dir (leave its `node_modules`/`bun.lock` untouched) and `/reload`. Run `bun test` and `tsc --noEmit` in the repo first.
- Do NOT symlink the plugin dir to the repo: the repo's npm `node_modules` is missing `solid-js` that `@opencode/plugin/tui` needs at load, which breaks the plugin. The plugin dir must keep its bun-installed `node_modules`.

## Install / sync

- Universal installer: `bash install.sh` or `curl ... | bash`.
- Runtime deps installed with `--production` / `--omit=dev`.
- After edits, sync to `~/.config/opencode/plugins/prompt-ai-grammar-fix/` and run `bun install`.
- License: CC BY-NC 4.0 (LICENSE file present).

## Git workflow

- Branch: `main`. Push to `origin main`.
- Commit messages: short, imperative, English.
- Do not force-push without confirmation.

## Important invariants

- `revise()` is the only network path; uses OpenAI SDK with key rotation.
- Keyboard fixes write via `writeRevisedText` (surgical, preserves atomic marks); slash-command input and drafts with a stripped `/prompt` prefix use the full-buffer write, because surgical offsets only match when the draft is exactly the buffer.
- Built-in generation retries transient `ModelNotFoundError` (OpenCode loads each folder's model list asynchronously at startup, so the first call after boot can 404). Delays live in `MODEL_NOT_FOUND_RETRY_DELAYS_MS` in `core.ts`.
- Protected tokens (skill/file/agent elements, slash commands, @mentions, URLs, code) must never be altered by the LLM; they are masked to placeholders and restored with strict checks.
- Plugin never submits a prompt or sends the draft as a chat message.

## Tool calling rules

**Use native harness tool calling for all operations.** Do not simulate, fake, or hallucinate tool calls. Every action that reads, writes, searches, or executes code must go through the provided tool functions.

### Available tool functions

**File operations:**
- `read` — read file or directory contents
- `write` — create or overwrite a file
- `edit` — find and replace exact text in a file
- `glob` — search file paths with glob patterns
- `grep` — search file contents with regex or literal text

**Execution:**
- `shell` — run shell commands (bash)
- `execute` — run JavaScript in Code Mode for scripting tool calls and HTTP requests

**Interaction:**
- `question` — ask the user questions with structured options
- `skill` — load a specialized skill's instructions
- `subagent` — spawn a child agent for background work

**Web:**
- `webfetch` — fetch content from HTTP/HTTPS URLs
- `websearch` — search the web for current information

**Render:**
- `render_validate_blueprint` — validate a Render Blueprint file

### MCP server tools (call via `execute` with `tools["namespace"]`)

**cloudflare-api** — Cloudflare resources (Workers, D1, R2, KV, DNS, etc.)
**context7** — Library documentation lookup (use before writing code that uses any library)
**getdesign** — Design systems and templates
**github** — GitHub platform (issues, PRs, repos, etc.)
**motion** — Motion animation library docs and examples
**opencode** — OpenCode self-management (sessions, worktrees, models)
**render** — Render deployment and infrastructure
**supabase** — Supabase database and auth
**vercel** — Vercel deployments and observability

### Rules

1. **Always use the appropriate tool** for the task. Do not guess file contents, directory structures, or command output — read them.
2. **Call tools directly** via the harness. Never write pseudo-code or simulated tool calls in your response.
3. **For library/framework questions, use Context7 first** (`tools["context7"]`). Your training data may be outdated.
4. **Run independent tool calls in parallel** when possible — they execute simultaneously.
5. **Verify before committing** — run `bun test` and `tsc --noEmit` after changes.
6. **Never hallucinate** — if you don't know something, use a tool to find out.
