# prompt.ai-grammar-fix

An OpenCode TUI plugin. While you are typing a prompt draft, press a key and it asks Groq to fix the grammar, spelling, and clarity of that draft. The revised text goes back into the prompt box, so you can read it and edit it before you send anything.

The plugin never submits a prompt and never sends your draft as a chat message.

## Demo

![Demo](demo.gif)

## Requirements

- OpenCode 2.x with the TUI
- At least one API key for an OpenAI-compatible provider (Groq by default)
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

Set your API key(s) in the environment that launches OpenCode. Add them to `~/.bashrc` (or your shell's startup file) and restart OpenCode. Separate multiple keys with commas; the plugin tries them in order and moves to the next one when a key is rejected for auth, quota, rate limit, timeout, or server errors.

```sh
export PROMPT_FIX_API_KEYS="gsk_first_key,gsk_second_key"
```

The default base URL is Groq's OpenAI-compatible endpoint. To use another provider that speaks the OpenAI API, set its base URL:

```sh
export PROMPT_FIX_BASE_URL="https://api.example.com/v1"
```

Optional model override (defaults to `openai/gpt-oss-20b` on Groq):

```sh
export PROMPT_FIX_MODEL="openai/gpt-oss-20b"
```

If no key is configured, the plugin shows an error and leaves your draft untouched. A request-level error such as a malformed model or an invalid parameter stops immediately instead of trying every key; authentication and rate-limit failures do try the next key.

## Privacy and data

The plugin sends your prompt draft to the configured AI provider (Groq by default, or any OpenAI-compatible endpoint you set) for revision. Because the draft leaves your machine, **do not include sensitive information** (secrets, credentials, personal data, proprietary code, or anything you would not paste into a chat with that provider) in a prompt you run through this plugin. Review the provider's data retention and privacy policy before using it on confidential material.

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
- **A Groq error appears**: the message includes the HTTP status and model. Check the key, its quota, and that `GROQ_MODEL` exists on your Groq account.
- **The binding does nothing**: confirm the command id in `cli.json` is `prompt.ai-grammar-fix`, and that the JSON is valid.
- **The result is rejected for missing tokens**: the draft contained a span the plugin could not map. The original draft stays intact, so nothing is lost.

## Uninstall

Remove the plugin folder and the keybinding, then restart OpenCode:

```sh
rm -rf ~/.config/opencode/plugins/prompt-ai-grammar-fix
```

## License

No license file is included yet. Add one before publishing if you want the terms to be explicit.
