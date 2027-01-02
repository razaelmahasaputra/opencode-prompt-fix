# prompt.ai-grammar-fix

An OpenCode TUI plugin. While you are typing a prompt draft, press `Ctrl+Alt+G` (or run `/prompt`) and it asks your configured model — OpenCode's built-in models or an external OpenAI-compatible provider — to fix the grammar, spelling, and clarity of that draft. The revised text goes back into the prompt box, so you can read it and edit it before you send anything. `Ctrl+Alt+G` also opens a 2-second action window: press `F`/`R`/`T`/`H`/`Y` for the fix, revised, technical, humanized, or typo style, `S` for usage stats, or `M` for provider, model, masked API key, and company info — or wait and the grammar fix runs. Keys you type while the window is open pass through to your draft.

The plugin never submits a prompt and never sends your draft as a chat message.

## Demo

![Demo](demo.gif)

> ⭐ If you like this plugin, please [star the repo](https://github.com/razaelmahasaputra/opencode-prompt-fix) — it helps others discover it.

## Requirements

- OpenCode 2.x with the TUI
- **Optional**: API key for an OpenAI-compatible provider (Groq by default)
  - Not needed if you enable OpenCode built-in models (the installer enables them by default)
- Bun for development and running the tests locally

## Install

### Quick install (recommended)

Run the universal installer. It clones the plugin, installs dependencies, registers the keybinding, adds environment placeholders to your shell startup file, and registers the plugin's `options` in `~/.config/opencode/opencode.json` (`useOpencodeBuiltin: true`, `model: "big-pickle"`). An existing entry is left untouched, and the installer warns if a legacy plugin config file is still present.

```sh
curl -fsSL https://raw.githubusercontent.com/razaelmahasaputra/opencode-prompt-fix/main/install.sh | bash
```

Then run `source ~/.bashrc` (or your shell's startup file) and type `/reload` in OpenCode. The `YOUR_API_KEY_HERE` placeholder only needs a real key if you later disable OpenCode built-in models. To change the model or other options, edit the plugin entry in `~/.config/opencode/opencode.json` (see [Configure](#configure)).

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

To enable OpenCode built-in models with default options, add the `plugins` entry shown in [Configure](#configure) (the installer does this for you). Without an entry or API keys, the plugin falls back to the external API path and reports that `PROMPT_FIX_API_KEYS` is missing.

The plugin id is `prompt.ai-grammar-fix`. The key binding is `Ctrl+Alt+G`, which opens a 2-second action window: `F` fix, `R` revised, `T` technical, `H` humanized, `Y` typo, `S` stats, `M` model info; wait and the plain grammar fix runs.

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

Restart OpenCode. For a scoped or versioned package, use `"prompt.ai-grammar-fix@1.0.0"` in the same list. Plugin options are read from `opencode.json` (see [Configure](#configure)).

The plugin runs from TypeScript sources, so there is no build step.

## Configure

Plugin options live in OpenCode's global config file:

- `~/.config/opencode/opencode.json`, or `~/.config/opencode/opencode.jsonc`
- `$XDG_CONFIG_HOME/opencode/opencode.json(c)` when `XDG_CONFIG_HOME` is set

Add (or update) a `plugins` array entry whose `package` matches this plugin:

```json
{
  "plugins": [
    {
      "package": "./plugins/prompt-ai-grammar-fix",
      "options": {
        "useOpencodeBuiltin": true,
        "model": "big-pickle"
      }
    }
  ]
}
```

- `package`: `"./plugins/prompt-ai-grammar-fix"` for the installer layout (relative paths resolve from the config file's directory), or `"prompt.ai-grammar-fix"` (optionally with `@version`) for the npm package.
- `options`:
  - `useOpencodeBuiltin` (boolean): use OpenCode's built-in generation API. The installer sets this to `true`.
  - `model` (string): model id. Built-in mode defaults to OpenCode's default model when omitted; external mode defaults to `PROMPT_FIX_MODEL` or `openai/gpt-oss-20b`.
  - `temperature` (number): sampling temperature. The external API path defaults to `0.5`; built-in mode passes it through for forward compatibility when OpenCode supports it.
  - `debug` (boolean): show loaded options, model info, and extra write-failure detail in toasts.

The file is re-read on every run, so option edits apply immediately without `/reload`. The plugin accepts JSONC features (comments, trailing commas, BOM). Options from this file override options OpenCode passes via `context.options` (for example from `cli.json`); if no matching entry exists, the plugin falls back to `context.options`.

The legacy standalone config files (`~/.config/opencode/prompt.ai-grammar-fix.json` and `prompt-ai-grammar-fix.json`) are no longer read. The installer warns if one is still present; move its settings into `opencode.json`.

The plugin can work in two modes:

### 1. OpenCode built-in models (default, no API key needed)

Set `useOpencodeBuiltin: true` in the plugin options. The plugin will use OpenCode's stateless generation API with any model available in your OpenCode instance (Go/Zen free models, or any provider you've configured like NVIDIA, Anthropic, OpenAI, Google, etc.).

If `context.client.experimental.generate.text` is unavailable in your OpenCode version, the plugin shows an error asking you to upgrade OpenCode or unset `useOpencodeBuiltin`.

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

If no key is configured and `useOpencodeBuiltin` is false, the plugin shows a toast telling you to add `PROMPT_FIX_API_KEYS` or enable `useOpencodeBuiltin`, and leaves your draft untouched.

## Privacy and data

The plugin sends your prompt draft to the configured AI provider for revision. 

- **OpenCode built-in mode (default)**: the draft goes to OpenCode's local generation API using your chosen model. Data handling depends on the model provider (e.g., OpenCode Zen models run on OpenCode's infrastructure; NVIDIA/Anthropic/OpenAI models use their respective APIs via your OpenCode config).
- **External API mode**: the draft goes to the configured OpenAI-compatible endpoint (Groq by default, or any you set).
- **Session context**: to keep revisions coherent, recent messages from the current session may accompany the draft — up to 5 of your messages (500 characters each) and 5 assistant replies (code snippets included, up to 800 characters each), for every style, not just `technical`.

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
2. Press `Ctrl+Alt+G`, or run one of the slash commands:
   - `/prompt` or `/prompt:fix` — fix grammar, spelling, and clarity
   - `/prompt:revised` — rewrite for clarity and structure
   - `/prompt:technical` — rewrite as a technical prompt
   - `/prompt:humanized` — make the wording read naturally
   - `/prompt:typo` — fix only typos and obvious spelling mistakes
3. Read the result in the box. Press Enter to send it yourself.

If the draft is empty, the plugin says so and does nothing. If it contains a paste or attachment marker, the plugin refuses to rewrite it, so an attachment cannot be silently replaced.

After you press `Ctrl+Alt+G`, the plugin shows a hint and opens a 2-second action window. Press `S` (or run "Show stats" from the command palette) to open a modal with the plugin's own grammar-fix usage for today: how many times you prompted, how many times the AI fixed your grammar, and how many tokens were used. Press `M` (or run "Show model info" from the command palette) to open a modal with the resolved provider ID, model ID, masked API key, and company ID; press `C` while that modal is open to copy the full API key to the clipboard. Press `F`/`R`/`T`/`H`/`Y` to run the fix, revised, technical, humanized, or typo style right away. If you keep typing, your characters pass through to the draft untouched — the window stops claiming keys once you've typed something — and if you wait longer, the grammar fix runs instead. Options are re-read from config each time, so the modals reflect the latest settings.

## Errors and diagnostics

Every failure is logged to the OpenCode console/log with a `[prompt-fix]` prefix (including stack traces and full error details), while the TUI shows a short message explaining what happened and what to do next:

- Missing prompt box, empty draft, or paste/attachment markers.
- Unreadable or invalid `opencode.json` — a warning names the file and the plugin continues with default options.
- Session history unavailable (for the `technical` style) — a warning explains the revision continues without it.
- Built-in generation API missing — asks you to upgrade OpenCode or unset `useOpencodeBuiltin`.
- Missing API keys, rejected keys, rate limits, connection/timeout failures, provider 5xx errors, and wrong model names — shown as plain-language hints instead of raw status dumps.
- A result with missing, duplicated, or moved protected text — the original draft is kept and the message says so.
- Failure to write the result back — the warning tells you to check your draft; with `debug: true` the toast includes the technical reason, and the log always records expected/actual previews.

## What happens under the hood

Before the draft reaches the model, the plugin masks rigid spans: whole `<skill>`, `<file>`, and `<agent>` elements (content included), slash commands, `@file` and `@agent` mentions, URLs, and code. The model sees placeholders instead. After the reply, the plugin puts the original tokens back.

This keeps chips and mentions intact. Rewriting the whole text buffer would remove the editor's internal marks, which is what makes a skill chip look like plain text and stops the skill badge from appearing when you send the prompt.

The plugin also refuses the result if a protected token is missing, duplicated, or reordered. An unclosed skill, file, or agent tag in the draft is rejected before the request is sent. If the draft changes while the model is responding, the result is discarded.

## Develop

```sh
bun install   # also installs the Husky pre-commit hook via the "prepare" script
bun test
bun run typecheck
```

- `src/core.ts`: logic without OpenCode dependencies, including token masking, restoration, guards, `opencode.json(c)` parsing, friendly error mapping, and the textarea write path.
- `src/tui.ts`: the OpenCode TUI plugin, keybindings, slash commands, config loading, logging, toasts, and the stats/model-info modals.
- `src/core.test.ts`: unit tests with a mocked fetch, config parsing, error-message mapping, and textarea write tests.
- `.husky/pre-commit`: runs `bun test && bun run typecheck` before every commit. Run `bunx husky` once if hooks are not active after cloning.

Run the tests before changing the masking rules. The tests cover whole-element masking, fail-closed rejection, duplicate and reordered placeholders, config extraction, friendly error messages, and that a revision never calls the full-buffer write path.

## Troubleshooting

- **"Couldn't find the prompt box"**: focus the prompt itself, not a dialog or the command palette, then try again.
- **Warning about `opencode.json`**: the named file is unreadable or invalid JSON. Check its path and syntax (comments, trailing commas, and a BOM are accepted); the plugin continues with default options.
- **Warning about a legacy config file**: move the old `prompt.ai-grammar-fix.json` settings into the plugin's `options` in `opencode.json`.
- **API or model error toast**: the toast explains the likely cause — rejected key (check `PROMPT_FIX_API_KEYS` and model access), rate limit, network/`PROMPT_FIX_BASE_URL` problem, provider 5xx, or wrong model name. Full details are in the OpenCode log under `[prompt-fix]`; set `debug: true` for extra toast detail.
- **OpenCode built-in model error**: check that the `model` in the plugin's `options` in `~/.config/opencode/opencode.json` matches a model available in your OpenCode instance. Run `/model list` in OpenCode to see available models. If OpenCode reports that built-in generation is unavailable, upgrade OpenCode or disable `useOpencodeBuiltin`.
- **The binding does nothing**: confirm the command id in `cli.json` is `prompt.ai-grammar-fix` (or `prompt.ai-grammar-fix.stats` for the stats popup, `prompt.ai-grammar-fix.model` for the model info popup), and that the JSON is valid. The action window is a key sequence: press `Ctrl+Alt+G`, release, then press `F`, `R`, `T`, `H`, `Y`, `S`, or `M` within the 2-second delay. If you wait longer, the grammar fix runs instead.
- **The result is rejected for missing or changed protected text**: the draft contained a span the plugin could not map or the model altered it. The original draft stays intact; try again.
- **"Couldn't put the revised text back"**: check your draft before retrying. The OpenCode log contains the expected and actual previews; enable `debug: true` to show the reason in the toast.

## Uninstall

Remove the plugin folder, the plugin entry in `~/.config/opencode/opencode.json`, and any custom keybinding, then restart OpenCode (or run `/reload`):

```sh
rm -rf ~/.config/opencode/plugins/prompt-ai-grammar-fix
```

## License

Licensed under [Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)](https://creativecommons.org/licenses/by-nc/4.0/).

- Personal and recreational use is allowed, provided you give credit to the author.
- Recreational use without credit is not permitted.
- Commercial use is not permitted.
