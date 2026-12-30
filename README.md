# prompt.ai-grammar-fix

An OpenCode TUI plugin. While you are typing a prompt draft, press a key and it asks Groq to fix the grammar, spelling, and clarity of that draft. The revised text goes back into the prompt box, so you can read it and edit it before you send anything.

The plugin never submits a prompt and never sends your draft as a chat message.

## Requirements

- OpenCode 2.x with the TUI
- A Groq API key
- Bun or Node for running the tests locally

## Install

### Option A: local plugin folder (no registry)

OpenCode loads plugins from your global config directory. Copy this folder there:

```sh
git clone https://github.com/razaelmahasaputra/opencode-prompt-fix
cp -r opencode-prompt-fix ~/.config/opencode/plugins/prompt-ai-grammar-fix
```

Restart OpenCode, or run `/reload` in the TUI.

The plugin id is `prompt.ai-grammar-fix`. The key binding is `Ctrl+Alt+G`.

### Option B: npm package

```sh
bun install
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

Set your Groq key in the environment that launches OpenCode. Add it to `~/.bashrc` (or your shell's startup file) and restart OpenCode:

```sh
export GROQ_API_KEY="gsk_your_key_here"
```

Optional model override:

```sh
export GROQ_MODEL="openai/gpt-oss-20b"
```

If the key is missing, the plugin shows an error and leaves your draft untouched.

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

- `core.ts`: logic without OpenCode dependencies, including token masking, restoration, guards, and the textarea write path.
- `tui.ts`: the OpenCode TUI plugin, keybinding, and toasts.
- `core.test.ts`: unit tests with a mocked fetch.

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
