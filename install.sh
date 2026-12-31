#!/usr/bin/env bash
# Universal installer for the OpenCode TUI plugin: prompt.ai-grammar-fix
# Usage:
#   bash install.sh
#   curl -fsSL https://raw.githubusercontent.com/razaelmahasaputra/opencode-prompt-fix/main/install.sh | bash

set -euo pipefail

REPO_URL="https://github.com/razaelmahasaputra/opencode-prompt-fix.git"
PLUGIN_NAME="prompt-ai-grammar-fix"
PLUGIN_DIR="${OPENCODE_PLUGIN_DIR:-$HOME/.config/opencode/plugins/$PLUGIN_NAME}"
CLI_JSON="${OPENCODE_CLI_JSON:-$HOME/.config/opencode/cli.json}"

# ---------- tty styling ----------
if [ -t 1 ] && command -v tput >/dev/null 2>&1; then
  BOLD="$(tput bold)"; DIM="$(tput dim)"; RESET="$(tput sgr0)"
  GREEN="$(tput setaf 2)"; YELLOW="$(tput setaf 3)"; RED="$(tput setaf 1)"; CYAN="$(tput setaf 6)"; MAGENTA="$(tput setaf 5)"
else
  BOLD=""; DIM=""; RESET=""; GREEN=""; YELLOW=""; RED=""; CYAN=""; MAGENTA=""
fi

box() {
  local title="$1"
  printf "\n${CYAN}╭──────────────────────────────────────────────────────────────╮${RESET}\n"
  printf "${CYAN}│${RESET} ${BOLD}%-60s${RESET} ${CYAN}│${RESET}\n" "$title"
  printf "${CYAN}╰──────────────────────────────────────────────────────────────╯${RESET}\n"
}

step() {
  printf "\n${MAGENTA}[%s/%s]${RESET} ${BOLD}%s${RESET}\n" "$1" "$2" "$3"
}

ok()   { printf "  ${GREEN}✔${RESET} %s\n" "$*"; }
warn() { printf "  ${YELLOW}!${RESET} %s\n" "$*"; }
fail() { printf "  ${RED}✖${RESET} %s\n" "$*" >&2; }

TOTAL=7
box "opencode-prompt-fix :: installer"

# ---------- dependency checks ----------
step 1 "$TOTAL" "Checking dependencies"
missing=0
for dep in git; do
  if ! command -v "$dep" >/dev/null 2>&1; then fail "Missing: $dep"; missing=1; fi
done
if ! command -v bun >/dev/null 2>&1 && ! command -v npm >/dev/null 2>&1; then
  fail "Need bun or npm to install dependencies"; missing=1
fi
if [ "$missing" -eq 1 ]; then
  fail "Install the missing tools, then re-run this script."
  exit 1
fi
ok "git available"
if command -v bun >/dev/null 2>&1; then ok "bun available"; else ok "npm available (bun not found)"; fi

# ---------- clone / update ----------
step 2 "$TOTAL" "Cloning plugin into $PLUGIN_DIR"
if [ -d "$PLUGIN_DIR/.git" ]; then
  warn "Existing install found; backing it up to ${PLUGIN_DIR}.backup"
  rm -rf "${PLUGIN_DIR}.backup"
  mv "$PLUGIN_DIR" "${PLUGIN_DIR}.backup"
fi
mkdir -p "$(dirname "$PLUGIN_DIR")"
git clone --depth 1 "$REPO_URL" "$PLUGIN_DIR" >/dev/null 2>&1
ok "Cloned $REPO_URL"

# ---------- install deps ----------
step 3 "$TOTAL" "Installing OpenAI SDK dependency"
cd "$PLUGIN_DIR"
if command -v bun >/dev/null 2>&1; then
  bun install --production --no-audit --no-fund >/dev/null 2>&1
else
  npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1
fi
ok "Dependencies installed"

# ---------- keybinding ----------
step 4 "$TOTAL" "Registering keybinding in cli.json"
mkdir -p "$(dirname "$CLI_JSON")"
[ -f "$CLI_JSON" ] || printf '{\n  "$schema": "https://opencode.ai/v2/cli.json"\n}\n' > "$CLI_JSON"

if command -v bun >/dev/null 2>&1; then
  CLI_JSON="$CLI_JSON" bun -e '
    const fs = require("fs");
    const p = process.env.CLI_JSON;
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    data.keybinds = data.keybinds || {};
    data.keybinds["prompt.ai-grammar-fix"] = "ctrl+alt+g";
    fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
  '
elif command -v node >/dev/null 2>&1; then
  CLI_JSON="$CLI_JSON" node -e '
    const fs = require("fs");
    const p = process.env.CLI_JSON;
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    data.keybinds = data.keybinds || {};
    data.keybinds["prompt.ai-grammar-fix"] = "ctrl+alt+g";
    fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
  '
else
  warn "No JS runtime to edit cli.json; add the keybind manually (see README)."
fi
if [ -f "$CLI_JSON" ]; then ok "Keybinding set: ctrl+alt+g"; fi

# ---------- env placeholders ----------
step 5 "$TOTAL" "Adding environment placeholders to shell startup file"
RC_FILE="$HOME/.bashrc"
if [ -n "${ZSH_VERSION:-}" ] || [ "$(basename "${SHELL:-}")" = "zsh" ]; then
  RC_FILE="$HOME/.zshrc"
fi
MARKER="# >>> opencode-prompt-fix env >>>"
if ! grep -q "$MARKER" "$RC_FILE" 2>/dev/null; then
  cat >> "$RC_FILE" <<'EOF'

# >>> opencode-prompt-fix env >>>
# Replace the placeholder below with your real Groq/OpenAI-compatible key.
export PROMPT_FIX_API_KEYS="YOUR_API_KEY_HERE"
export PROMPT_FIX_BASE_URL="https://api.groq.com/openai/v1"
export PROMPT_FIX_MODEL="openai/gpt-oss-20b"
# <<< opencode-prompt-fix env <<<
EOF
  ok "Placeholders added to $RC_FILE"
else
  warn "Env block already present in $RC_FILE; left untouched."
fi

# ---------- plugin config (OpenCode built-in models) ----------
step 5.5 "$TOTAL" "Registering plugin options in opencode.json"
OPENCODE_CONFIG_DIR="${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode}"
OPENCODE_JSON="${OPENCODE_JSON:-$OPENCODE_CONFIG_DIR/opencode.json}"
mkdir -p "$(dirname "$OPENCODE_JSON")"
[ -f "$OPENCODE_JSON" ] || printf '{\n  "$schema": "https://opencode.ai/config.json"\n}\n' > "$OPENCODE_JSON"

PLUGIN_CONFIG_JS='
  const fs = require("fs");
  const path = require("path");
  const p = process.env.OPENCODE_JSON;
  const dir = path.dirname(p);
  let config;
  try {
    config = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch (e) {
    process.stdout.write("parse-error");
    process.exit(0);
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) config = {};
  const rel = path.relative(dir, process.env.PLUGIN_DIR).split(path.sep).join("/");
  const target = path.isAbsolute(rel) || rel.startsWith("..") ? process.env.PLUGIN_DIR : "./" + rel;
  const plugins = Array.isArray(config.plugins) ? config.plugins : (config.plugins = []);
  const name = "prompt.ai-grammar-fix";
  const isOurs = (pkg) => {
    if (typeof pkg !== "string") return false;
    const clean = pkg.replace(/\\/g, "/").replace(/\/+$/, "");
    const base = clean.slice(clean.lastIndexOf("/") + 1);
    return pkg === target || pkg === name || pkg.startsWith(name + "@") || base === "prompt-ai-grammar-fix" || base === name;
  };
  const index = plugins.findIndex((entry) => typeof entry === "string" ? isOurs(entry) : entry && typeof entry === "object" && isOurs(entry.package));
  if (index === -1) {
    plugins.push({ package: target, options: { useOpencodeBuiltin: true, model: "big-pickle" } });
  } else if (typeof plugins[index] === "string") {
    plugins[index] = { package: plugins[index], options: { useOpencodeBuiltin: true, model: "big-pickle" } };
  } else if (!plugins[index].options || typeof plugins[index].options !== "object" || Array.isArray(plugins[index].options)) {
    plugins[index].options = { useOpencodeBuiltin: true, model: "big-pickle" };
  } else {
    process.stdout.write("exists");
    process.exit(0);
  }
  fs.writeFileSync(p, JSON.stringify(config, null, 2) + "\n");
  process.stdout.write("updated");
'

CONFIG_RESULT=""
if command -v bun >/dev/null 2>&1; then
  CONFIG_RESULT="$(OPENCODE_JSON="$OPENCODE_JSON" PLUGIN_DIR="$PLUGIN_DIR" bun -e "$PLUGIN_CONFIG_JS" 2>/dev/null || true)"
elif command -v node >/dev/null 2>&1; then
  CONFIG_RESULT="$(OPENCODE_JSON="$OPENCODE_JSON" PLUGIN_DIR="$PLUGIN_DIR" node -e "$PLUGIN_CONFIG_JS" 2>/dev/null || true)"
else
  warn "No JS runtime to edit opencode.json; add the plugin entry manually (see README)."
fi
case "$CONFIG_RESULT" in
  updated) ok "Plugin entry added to: $OPENCODE_JSON" ;;
  exists) warn "Plugin entry already present in $OPENCODE_JSON; left options untouched." ;;
  parse-error) warn "Could not parse $OPENCODE_JSON; add the plugins entry manually (see README)." ;;
esac
if [ -f "$OPENCODE_CONFIG_DIR/prompt.ai-grammar-fix.json" ] || [ -f "$OPENCODE_CONFIG_DIR/prompt-ai-grammar-fix.json" ]; then
  warn "Legacy plugin config file found in $OPENCODE_CONFIG_DIR; it is no longer read (move options to $OPENCODE_JSON)."
fi

# ---------- finish ----------
step 7 "$TOTAL" "Finishing up"
box "Almost done"
printf "  ${BOLD}1.${RESET} Open ${YELLOW}%s${RESET} and replace ${YELLOW}YOUR_API_KEY_HERE${RESET} with your real key (only needed if you disable useOpencodeBuiltin).\n" "$RC_FILE"
printf "  ${BOLD}2.${RESET} Run: ${CYAN}source %s${RESET}\n" "$RC_FILE"
printf "  ${BOLD}3.${RESET} In OpenCode TUI, run: ${CYAN}/reload${RESET}\n"
printf "  ${BOLD}4.${RESET} Type a draft, press ${CYAN}Ctrl+Alt+G${RESET}, review, then Enter.\n"
printf "\n  ${DIM}Uses OpenCode built-in models by default (no API key needed). Edit %s to change options or disable.${RESET}\n\n" "$OPENCODE_JSON"
ok "Installed to $PLUGIN_DIR"
printf "\n${GREEN}${BOLD}Done.${RESET}\n"
