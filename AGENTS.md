# AGENTS.md — opencode-prompt-fix

Context for AI agents working on this repository.

## Project overview

- **Name:** `prompt.ai-grammar-fix` (npm package name)
- **Repo:** https://github.com/razaelmahasaputra/opencode-prompt-fix
- **Type:** OpenCode TUI plugin (TypeScript, no build step)
- **Purpose:** Tidies up grammar, spelling, and clarity of the prompt draft currently being typed, without sending it. Preserves rigid tokens (skill/file/agent elements, slash commands, @mentions, URLs, code).
- **Plugin id:** `prompt.ai-grammar-fix`
- **Keybinding:** `Ctrl+Alt+G`
- **Slash commands:** `/prompt` (default fix), `/prompt:fix`, `/prompt:revised`, `/prompt:technical`, `/prompt:humanized`, `/prompt:typo`
- **Runtime deps:** `@opencode/plugin ^2.6.7`, `openai ^7.82.1`
- **Dev deps:** `@types/node`, `typescript`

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
bun test              # must pass (currently 22 tests)
./node_modules/.bin/tsc --noEmit   # must be clean
```

- Never commit code that fails tests or typecheck.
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
- Bump the version in `package.json` before publishing; commit and push.
- Tag releases on GitHub: `git tag v<version> && git push --tags`.
- Current version: `0.0.7`.

## Environment variables

- `PROMPT_FIX_API_KEYS` — comma-separated OpenAI-compatible API keys (required).
- `PROMPT_FIX_BASE_URL` — base URL (default `https://api.groq.com/openai/v1`).
- `PROMPT_FIX_MODEL` — model id (default `openai/gpt-oss-20b`).
- Never commit real keys; use placeholder `YOUR_API_KEY_HERE` in scripts.

## Install / sync

- Universal installer: `bash install.sh` or `curl ... | bash`.
- Runtime deps installed with `--production` / `--omit=dev`.
- After edits, sync to `~/.config/opencode/plugins/prompt-ai-grammar-fix/` and run `bun install`.
- No license file yet.

## Git workflow

- Branch: `main`. Push to `origin main`.
- Commit messages: short, imperative, English.
- Do not force-push without confirmation.

## Important invariants

- `revise()` is the only network path; uses OpenAI SDK with key rotation.
- `writeRevisedText` is the only write path in `tui.ts`.
- Protected tokens (skill/file/agent elements, slash commands, @mentions, URLs, code) must never be altered by the LLM; they are masked to placeholders and restored with strict checks.
- Plugin never submits a prompt or sends the draft as a chat message.
