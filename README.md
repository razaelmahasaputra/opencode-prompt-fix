# prompt.ai-grammar-fix

An OpenCode TUI plugin. While you are typing a prompt draft, press a key and it asks Groq to fix the grammar, spelling, and clarity of that draft. The revised text goes back into the prompt box, so you can read it and edit it before you send anything.

The plugin never submits a prompt and never sends your draft as a chat message.

## Demo

![Demo](demo.gif)

> ⭐ If you like this plugin, please [star the repo](https://github.com/razaelmahasaputra/opencode-prompt-fix) — it helps others discover it.

## Requirements

- OpenCode 2.x with the TUI
- **Optional**: API key for an OpenAI-compatible provider (Groq by default)
  - Not needed if you enable OpenCode built-in models (default since v0.0.10)
- Bun or Node for running the tests locally

## Install

### Quick install (recommended)

Run the universal installer. It clones the plugin, installs dependencies, registers the keybinding, and adds environment placeholders to your shell startup file:

```sh
curl -fsSL https://raw.githubusercontent.com/razaelmahasaputra/opencode-prompt-fix/main/install.sh | bash
```

Then open your shell startup file (usually `~/.bashrc`), replace `YOUR_API_KEY_HERE` with your real key, run `source ~/.bashrc`, and type `/reload` in OpenCode.

### Option A: local plugin folder (no registry)

OpenCode loads plugins from your global config directory. Copy this folder there:

```sh
git clone https://github.com/razaelmahasaputra/opencode-prompt-fix prompt-ai-grammar-fix
cp -r prompt-ai-grammar-fix ~/.config/opencode/plugins/
cd ~/.config/opencode/plugins/prompt-ai-grammar-fix
bun install --production
# or: npm install --omit=dev
```

Restart OpenCode, or run `/reload` in the TUI. The plugin depends on the `openai` package; the local copy needs its own `node_modules`, which the `bun install` above provides. Published installs get it automatically.

The plugin id is `prompt.ai-grammar-fix`. The key binding is `Ctrl+Alt+G`.

### Option B: npm package

```sh
bun install --production
npm publish
```

Then add the package to `~/.config/opencode/cli.json` (this plugin is TUI-only):

```json
{
  "plugins": ["prompt.ai-grammar-fix"]
}
```

Restart OpenCode. For a scoped or versioned package, use `"prompt.ai-grammar-fix@1.0.0"` in the same list.

The plugin runs from TypeScript sources, so there is no build step.

## Configure

The plugin can work in two modes:

### 1. OpenCode built-in models (default, no API key needed)

Set `useOpencodeBuiltin: true` in the plugin config. The plugin will use OpenCode's stateless generation API with any model available in your OpenCode instance (Go/Zen free models, or any provider you've configured like NVIDIA, Anthropic, OpenAI, Google, etc.).

Create `~/.config/opencode/prompt-ai-grammar-fix.json`:

```json
{
  "useOpencodeBuiltin": true,
  "model": "big-pickle"
}
```

**Model options** (any model known to your OpenCode):
- OpenCode Zen (free): `"big-pickle"`, `"nemotron-3.5-lightning-free"`, `"mimo-v2.6-flash-free"`
- NVIDIA: `"nvidia/nemotron-3-ultra"`
- Anthropic: `"anthropic/claude-opus-4"`, `"anthropic/claude-sonnet-4"`
- OpenAI: `"openai/gpt-4o"`, `"openai/o1-pro"`
- Google: `"google/gemini-2.5-pro"`
- GitHub Copilot: `"githubCopilot/gpt-4o"`

### 2. External OpenAI-compatible API (Groq by default)

If you prefer to use an external provider directly, set `useOpencodeBuiltin: false` (or omit it) and configure environment variables in your shell startup file (`~/.bashrc` or `~/.zshrc`):

```sh
export PROMPT_FIX_API_KEYS="gsk_first_key,gsk_second_key"
export PROMPT_FIX_BASE_URL="https://api.groq.com/openai/v1"
export PROMPT_FIX_MODEL="openai/gpt-oss-20b"
```

Separate multiple keys with commas; the plugin tries them in order and moves to the next one on auth, quota, rate limit, timeout, or server errors. A request-level error (malformed model, invalid parameter) stops immediately instead of trying every key.

If no key is configured and `useOpencodeBuiltin` is false, the plugin shows an error and leaves your draft untouched.

## Privacy and data

The plugin sends your prompt draft to the configured AI provider for revision. 

- **OpenCode built-in mode (default)**: the draft goes to OpenCode's local generation API using your chosen model. Data handling depends on the model provider (e.g., OpenCode Zen models run on OpenCode's infrastructure; NVIDIA/Anthropic/OpenAI models use their respective APIs via your OpenCode config).
- **External API mode**: the draft goes to the configured OpenAI-compatible endpoint (Groq by default, or any you set).

**Do not include sensitive information** (secrets, credentials, personal data, proprietary code, or anything you would not paste into a chat with that provider) in a prompt you run through this plugin. Review the provider's data retention and privacy policy before using it on confidential material.

Change the key binding in `~/.config/opencode/cli.json`:

```json
{
  "keybinds": {
    "prompt.ai-grammar-fix": "ctrl+g"
  }
}
```

Check the JSON after editing. The TUI picks up `cli.json` changes without a restart; if a binding seems stale, run `/reload`.

## Use

1. Type or paste a draft in the prompt box.
2. Press `Ctrl+Alt+G`.
3. Read the result in the box. Press Enter to send it yourself.

If the draft is empty, the plugin says so and does nothing. If it contains a paste or attachment marker, the plugin refuses to rewrite it, so an attachment cannot be silently replaced.

## What happens under the hood

Before the draft reaches Groq, the plugin masks rigid spans: whole `<skill>`, `<file>`, and `<agent>` elements (content included), slash commands, `@file` and `@agent` mentions, URLs, and code. Groq sees placeholders instead. After the reply, the plugin puts the original tokens back.

This keeps chips and mentions intact. Rewriting the whole text buffer would remove the editor's internal marks, which is what makes a skill chip look like plain text and stops the skill badge from appearing when you send the prompt.

The plugin also refuses the result if a protected token is missing, duplicated, or reordered. An unclosed skill, file, or agent tag in the draft is rejected before the request is sent. If the draft changes while Groq is responding, the result is discarded.

## Develop

```sh
bun install
bun test
bun run typecheck
```

- `src/core.ts`: logic without OpenCode dependencies, including token masking, restoration, guards, and the textarea write path.
- `src/tui.ts`: the OpenCode TUI plugin, keybinding, and toasts.
- `src/core.test.ts`: unit tests with a mocked fetch.

Run the tests before changing the masking rules. The tests cover whole-element masking, fail-closed rejection, duplicate and reordered placeholders, and that a revision never calls the full-buffer write path.

## Troubleshooting

- **"Couldn't find the prompt box"**: focus the prompt itself, not a dialog or the command palette, then try again.
- **A Groq error appears**: the message includes the HTTP status and model. Check the key, its quota, and that the model exists on your Groq account.
- **OpenCode built-in model error**: check that the model name in `~/.config/opencode/prompt-ai-grammar-fix.json` matches a model available in your OpenCode instance. Run `/model list` in OpenCode to see available models.
- **The binding does nothing**: confirm the command id in `cli.json` is `prompt.ai-grammar-fix`, and that the JSON is valid.
- **The result is rejected for missing tokens**: the draft contained a span the plugin could not map. The original draft stays intact, so nothing is lost.

## Uninstall

Remove the plugin folder and the keybinding, then restart OpenCode:

```sh
rm -rf ~/.config/opencode/plugins/prompt-ai-grammar-fix
```

## License

Licensed under [Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/).

- Personal and recreational use is allowed, provided you give credit to the author.
- Recreational use without credit is not permitted.
- Commercial use is not permitted.
