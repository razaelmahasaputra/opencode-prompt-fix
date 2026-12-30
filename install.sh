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
step 5.5 "$TOTAL" "Creating plugin config for OpenCode built-in models"
PLUGIN_CONFIG_DIR="$HOME/.config/opencode"
PLUGIN_CONFIG_FILE="$PLUGIN_CONFIG_DIR/prompt-ai-grammar-fix.json"
mkdir -p "$PLUGIN_CONFIG_DIR"
if [ ! -f "$PLUGIN_CONFIG_FILE" ]; then
  cat > "$PLUGIN_CONFIG_FILE" <<'EOF'
{
  "useOpencodeBuiltin": true,
  "model": "big-pickle"
}
EOF
  ok "Plugin config created: $PLUGIN_CONFIG_FILE"
else
  warn "Plugin config already exists at $PLUGIN_CONFIG_FILE; left untouched."
fi

# ---------- finish ----------
step 7 "$TOTAL" "Finishing up"
box "Almost done"
printf "  ${BOLD}1.${RESET} Open ${YELLOW}%s${RESET} and replace ${YELLOW}YOUR_API_KEY_HERE${RESET} with your real key (only needed if you disable useOpencodeBuiltin).\n" "$RC_FILE"
printf "  ${BOLD}2.${RESET} Run: ${CYAN}source %s${RESET}\n" "$RC_FILE"
printf "  ${BOLD}3.${RESET} In OpenCode TUI, run: ${CYAN}/reload${RESET}\n"
printf "  ${BOLD}4.${RESET} Type a draft, press ${CYAN}Ctrl+Alt+G${RESET}, review, then Enter.\n"
printf "\n  ${DIM}Uses OpenCode built-in models by default (no API key needed). Edit %s to change model or disable.${RESET}\n\n" "$PLUGIN_CONFIG_FILE"
ok "Installed to $PLUGIN_DIR"
printf "\n${GREEN}${BOLD}Done.${RESET}\n"
