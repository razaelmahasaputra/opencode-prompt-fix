import { Plugin } from "@opencode/plugin/tui"
import type { ToastVariant, KeymapCommand } from "@opencode/plugin/tui/context"
import type { LocationRef } from "@opencode/client"
import { homedir } from "os"
import { join } from "path"
import { readFileSync, existsSync } from "fs"
import { spawnSync } from "node:child_process"
import {
  ATTACHMENT_RE,
  describeUserError,
  findPromptTextarea,
  formatModelInfo,
  formatPluginStatsDisplay,
  isPlainKey,
  missingTokens,
  PluginStats,
  resetStatsIfNewDay,
  todayDate,
  estimateTokens,
  MODEL_SHORTCUT_DELAY_MS,
  parseJsonc,
  pickProviderApiKey,
  pluginOptionsFromConfig,
  readTextareaText,
  resolveModelInfo,
  revise,
  shortcutActionForKey,
  type CredentialLike,
  type GenerateFn,
  writeRevisedText,
  writeTextareaText,
  type RendererLike,
  type PromptStyle,
  type ReviseOptions,
  type SelectedModelInfo,
  type ShortcutKeyEvent,
  type PluginOptions,
} from "./core.ts"

function opencodeConfigDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME?.trim()
  return xdg ? join(xdg, "opencode") : join(homedir(), ".config", "opencode")
}

interface LoadedPluginOptions {
  options?: PluginOptions
  error?: { path: string; error: unknown }
}

/** Read the plugin's entry options from OpenCode's global opencode.json(c). */
function loadPluginOptions(): LoadedPluginOptions {
  const dir = opencodeConfigDir()
  let firstError: { path: string; error: unknown } | undefined
  for (const name of ["opencode.json", "opencode.jsonc"]) {
    const p = join(dir, name)
    try {
      if (!existsSync(p)) continue
      const options = pluginOptionsFromConfig(parseJsonc(readFileSync(p, "utf8")))
      if (options) return { options }
    } catch (error) {
      if (!firstError) firstError = { path: p, error }
      console.error(`[prompt-fix] Failed to read plugin options from ${p}:`, error)
    }
  }
  return firstError ? { error: firstError } : {}
}

function preview(text: string, max = 160): string {
  return text.length > max ? `${text.slice(0, max)}...` : text
}

const STYLE_LABELS: Record<PromptStyle, string> = {
  fix: "Fix prompt grammar",
  revised: "Revise prompt for clarity",
  technical: "Make prompt technical",
  humanized: "Humanize prompt",
  typo: "Fix typos only",
}

/** Copy text to the system clipboard using the first available platform tool. */
function copyToClipboard(text: string): boolean {
  const candidates: Array<{ command: string; args: string[] }> = [
    { command: "termux-clipboard-set", args: [] },
    ...(process.platform === "darwin" ? [{ command: "pbcopy", args: [] }] : []),
    ...(process.platform === "win32" ? [{ command: "clip", args: [] }] : []),
    { command: "wl-copy", args: [] },
    { command: "xclip", args: ["-selection", "clipboard"] },
    { command: "xsel", args: ["--clipboard", "--input"] },
  ]
  for (const { command, args } of candidates) {
    try {
      const result = spawnSync(command, args, { input: text, encoding: "utf8", timeout: 2000 })
      if (!result.error && result.status === 0) return true
    } catch (error) {
      console.error(`[prompt-fix] Clipboard command ${command} failed:`, error)
    }
  }
  return false
}

/** Build a short session context summary for the technical prompt style. */
async function buildSessionContext(context: {
  location: LocationRef | undefined
  data: {
    session: {
      list(): { id: string; location: { directory: string }; title?: string; projectID: string }[]
      get(sessionID: string): { id: string; location: { directory: string }; title?: string; projectID: string } | undefined
      message: {
        list(sessionID: string): { id: string; type: string; text?: string; time: { created: number } }[]
      }
    }
  }
}): Promise<string> {
  if (!context.location) return ""

  const currentDir = context.location.directory
  const sessions = context.data.session.list()
  const currentSession = sessions.find((s) => s.location.directory === currentDir)
  if (!currentSession) return ""

  const messages = context.data.session.message.list(currentSession.id)

  // Last ~5 user messages (what they asked)
  const userMessages = messages
    .filter((m) => m.type === "user" && m.text)
    .slice(-5)
    .map((m) => m.text!.slice(0, 500))
    .reverse()

  // Last ~5 assistant replies; prefer short code snippets when present
  const assistantMessages = messages
    .filter((m) => m.type === "assistant" && m.text)
    .slice(-5)
    .map((m) => {
      const text = m.text!
      const codeBlock = text.match(/```[\s\S]*?```/)
      return codeBlock ? codeBlock[0].slice(0, 800) : text.slice(0, 500)
    })
    .reverse()

  if (userMessages.length === 0 && assistantMessages.length === 0) return ""

  const parts: string[] = []
  if (userMessages.length > 0) {
    parts.push(`Recent conversation in this session (${currentSession.title ?? currentSession.id}):\n${userMessages.map((t, i) => `${i + 1}. ${t}`).join("\n")}`)
  }
  if (assistantMessages.length > 0) {
    parts.push(`Previous AI replies with code snippets:\n${assistantMessages.map((t, i) => `${i + 1}. ${t}`).join("\n")}`)
  }

  return parts.join("\n\n")
}

export default Plugin.define({
  id: "prompt.ai-grammar-fix",
  setup(context) {
    let busy = false
    let pendingShortcutFix: ReturnType<typeof setTimeout> | undefined
    let activeCopySession: { apiKey?: string } | undefined
    const toast = (message: string, variant: ToastVariant = "info") =>
      context.ui.toast.show({ message, variant })

    let pluginStats: any = { date: todayDate(), prompts: 0, grammarFixes: 0, tokens: 0 }
    let setPluginStats: (mutation: (draft: PluginStats) => void) => Promise<void> = async () => {}
    try {
      const store = context.storage?.store?.("prompt-fix.stats", {
        initial: { date: todayDate(), prompts: 0, grammarFixes: 0, tokens: 0 },
      })
      if (store) {
        pluginStats = store[0]
        setPluginStats = store[1]
      }
    } catch (error) {
      console.error("[prompt-fix] Storage unavailable, stats will not persist:", error)
    }

    function cancelPendingShortcutFix() {
      if (pendingShortcutFix === undefined) return
      clearTimeout(pendingShortcutFix)
      pendingShortcutFix = undefined
    }

    async function recordPrompt() {
      await setPluginStats((draft) => {
        if (draft.date !== todayDate()) {
          draft.date = todayDate()
          draft.prompts = 0
          draft.grammarFixes = 0
          draft.tokens = 0
        }
        draft.prompts += 1
      })
    }

    async function recordGrammarFix(tokensAdded: number) {
      await setPluginStats((draft) => {
        if (draft.date !== todayDate()) {
          draft.date = todayDate()
          draft.prompts = 0
          draft.grammarFixes = 0
          draft.tokens = 0
        }
        draft.grammarFixes += 1
        draft.tokens += tokensAdded
      })
    }

    async function resolveModelInfoWithKey(options: PluginOptions, selected?: SelectedModelInfo) {
      const base = resolveModelInfo({ options, selected })
      let credentials: CredentialLike[] = []
      try {
        credentials = await context.client.credential.list()
      } catch (error) {
        console.error("[prompt-fix] Failed to read OpenCode credentials:", error)
      }
      const apiKey = pickProviderApiKey({ providerID: base.providerID, options, credentials })
      return resolveModelInfo({ options, selected, apiKey })
    }

    async function showModelInfoModal() {
      const loaded = loadEffectiveOptions()
      if (loaded.error)
        toast(
          `Couldn't read your OpenCode config at ${loaded.error.path}, so I'm showing options passed by the host. Check that the file is readable and contains valid JSON.`,
          "warning",
        )
      try {
        const info = await resolveModelInfoWithKey(loaded.options, context.ui.model.current())
        const modal = formatModelInfo(info)
        const session = { apiKey: info.apiKey }
        activeCopySession = session
        try {
          await context.ui.dialog.alert(modal)
        } finally {
          if (activeCopySession === session) activeCopySession = undefined
        }
      } catch (error) {
        console.error("[prompt-fix] Failed to show model info:", error)
        toast("Couldn't load model information. Check the OpenCode log for details.", "error")
      }
    }

    async function showStatsModal() {
      const current = pluginStats as PluginStats
      await context.ui.dialog.alert(formatPluginStatsDisplay(current))
    }

    // Options are re-read from disk on every run so config edits apply
    // immediately with no /reload or restart.
    function loadEffectiveOptions(): { options: PluginOptions; error?: { path: string; error: unknown } } {
      const loaded = loadPluginOptions()
      return {
        options: {
          ...(context.options as PluginOptions),
          ...(loaded.options ?? {}),
        },
        error: loaded.error,
      }
    }

    async function run(style: PromptStyle = "fix", input?: string) {
      if (busy) return
      busy = true
      try {
        const ta = findPromptTextarea(context.renderer as unknown as RendererLike)
        if (!ta) {
          console.error("[prompt-fix] Prompt textarea not found in the renderer tree.")
          return toast(
            "Couldn't find the prompt box. Focus the prompt first (not a dialog or the palette), then try again.",
            "error",
          )
        }

        const textareaBefore = readTextareaText(ta)
        // Strip any slash command prefix from the textarea content so only the draft remains.
        const draftFromTextarea = textareaBefore.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()

        // Slash commands pass their raw text after the command name as `input`.
        // OpenCode clears the textarea before dispatching, so `input` is the draft.
        const draft = input?.trim() || draftFromTextarea
        if (!draft.trim()) return toast("Your draft is empty, so there's nothing to tidy up yet.")
        try { await recordPrompt() } catch (error) { console.error("[prompt-fix] Failed to record prompt stat:", error) }
        if (ATTACHMENT_RE.test(draft)) {
          console.warn("[prompt-fix] Draft contains a paste/attachment marker; leaving it unchanged.")
          return toast(
            "Looks like there's a paste or attachment in there. I left your draft alone so nothing gets lost.",
            "error",
          )
        }

        // Re-read opencode.json on every run so config edits apply immediately
        // (no reload). File options override, with context.options as fallback.
        const loaded = loadEffectiveOptions()
        if (loaded.error)
          toast(
            `Couldn't read your OpenCode config at ${loaded.error.path}, so I'm using default options. Check that the file is readable and contains valid JSON.`,
            "warning",
          )
        const effectiveOptions = loaded.options

        const useBuiltin = effectiveOptions.useOpencodeBuiltin === true
        const optModel = effectiveOptions.model
        const debug = effectiveOptions.debug === true

        // Debug: show what options are actually loaded
        if (debug) {
          context.ui.toast.show({
            message: `[debug] options: ${JSON.stringify(effectiveOptions)}`,
            variant: "info",
          })
        }

        const modelInfo = useBuiltin
          ? `opencode/${optModel ?? "default"}`
          : `groq/${optModel ?? process.env.PROMPT_FIX_MODEL ?? "openai/gpt-oss-20b"}`
        toast(`Working on your prompt (${style})${debug ? ` via ${modelInfo} [debug]` : ""}...`)

        let generate: GenerateFn | undefined
        if (useBuiltin) {
          const gen = context.client.experimental.generate
          if (typeof gen?.text !== "function") {
            console.error(
              "[prompt-fix] OpenCode built-in generation is unavailable: context.client.experimental.generate.text is not a function.",
            )
            return toast(
              "OpenCode built-in models aren't available in this host version. Upgrade OpenCode or unset useOpencodeBuiltin.",
              "error",
            )
          }
          generate = async (prompt: string, model?: { providerID: string; id: string; variant?: string }, temperature?: number) => {
            // Note: OpenCode's experimental.generate.text does not yet accept temperature.
            // The parameter is passed through for forward compatibility when OpenCode adds support.
            const out = await gen.text({ prompt, model })
            return out.text
          }
        }

        let sessionContext = ""
        try {
          sessionContext = await buildSessionContext({
            location: context.location,
            data: context.data,
          })
        } catch (error) {
          console.error("[prompt-fix] Failed to build session context; continuing without it:", error)
          toast(
            "Couldn't read this session's history, so I'm revising your prompt without that context.",
            "warning",
          )
        }

        const result = await revise(draft, {
          generate,
          model: typeof optModel === "string" ? optModel : undefined,
          temperature: typeof effectiveOptions.temperature === "number" ? effectiveOptions.temperature : undefined,
          style,
          sessionContext,
        })

        const textareaAfter = readTextareaText(ta)
        const textareaDraft = textareaAfter.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()
        if (textareaDraft !== draftFromTextarea) {
          console.warn("[prompt-fix] Draft changed while revising; discarding result.")
          return toast("Your draft changed while I was working, so I tossed that result.", "warning")
        }

        const missing = missingTokens(draft, result)
        if (missing.length > 0) {
          console.error("[prompt-fix] Model reply is missing protected tokens:", missing)
          return toast(
            `The model's reply was missing some protected text (${missing.join(", ").slice(0, 120)}), so I kept your original draft. Please try again.`,
            "error",
          )
        }

        if (result === draft) return toast("Your prompt already reads fine, so I didn't change anything.", "info")
        // Slash-command input: textarea was cleared, replace it wholesale.
        // Keyboard shortcut: surgical write to preserve chips.
        const useSurgical = !input?.trim()
        let written = false
        let writeError = ""
        if (useSurgical) {
          written = writeRevisedText(ta, draft, result)
          if (!written) writeError = "surgical write (writeRevisedText) failed"
        } else {
          written = writeTextareaText(ta, result)
          if (!written) writeError = "full write (writeTextareaText) failed"
        }
        if (!written) {
          const actual = readTextareaText(ta)
          console.error(`[prompt-fix] Failed to write revised text (${writeError}).`, {
            expected: preview(result),
            actual: preview(actual),
          })
          return toast(
            `Couldn't put the revised text back in the prompt box${debug ? ` (${writeError})` : ""}. Check your draft before trying again.`,
            "error",
          )
        }
        try { await recordGrammarFix(estimateTokens(draft)) } catch (error) { console.error("[prompt-fix] Failed to record grammar stat:", error) }
        toast(`${debug ? `Done via ${modelInfo}. ` : "Done. "}Give it a read before you hit Enter.`, "success")
      } catch (error) {
        console.error("[prompt-fix] Failed to revise prompt:", error)
        toast(describeUserError(error), "error")
      } finally {
        busy = false
      }
    }

    const commands: KeymapCommand[] = ([
      ["fix", "fix"],
      ["revised", "revised"],
      ["technical", "technical"],
      ["humanized", "humanized"],
      ["typo", "typo"],
    ] as const).map(([name, style]) => ({
      id: `prompt.ai-grammar-fix.${style}`,
      title: `${STYLE_LABELS[style]}`,
      description: `Rewrites your current draft using the "${style}" style. Uses OpenCode built-in models when useOpencodeBuiltin is set, otherwise Groq via PROMPT_FIX_API_KEYS.`,
      bind: false as const,
      palette: true as const,
      slash: { name: `prompt:${name}`, arguments: true as const },
      run: (input?: string) => run(style, input),
    }))

    // The keymap fires the exact Ctrl+Alt+G binding as soon as it sees the
    // chord, so the plugin waits briefly for a follow-up key (S or M) itself
    // before running the grammar fix. Programmatic/slash/palette invocations
    // run immediately because they do not include a keyboard event.
    function scheduleShortcutFix() {
      cancelPendingShortcutFix()
      toast(
        `Press S for grammar stats, M for model info, or wait ${MODEL_SHORTCUT_DELAY_MS / 1000}s to fix your prompt.`,
        "info",
      )
      pendingShortcutFix = setTimeout(() => {
        pendingShortcutFix = undefined
        void run("fix")
      }, MODEL_SHORTCUT_DELAY_MS)
    }

    commands.unshift({
      id: "prompt.ai-grammar-fix",
      title: "Fix prompt grammar",
      description: "Tidies the grammar and spelling in your current draft without sending it. Uses OpenCode built-in models when useOpencodeBuiltin is set, otherwise Groq via PROMPT_FIX_API_KEYS.",
      bind: "ctrl+alt+g",
      palette: true,
      slash: { name: "prompt", arguments: true as const },
      run: (input?: string, event?: ShortcutKeyEvent) => {
        if (event && !input?.trim()) return scheduleShortcutFix()
        return run("fix", input)
      },
    })

    commands.push({
      id: "prompt.ai-grammar-fix.stats",
      title: "Show stats",
      description: "Shows OpenCode usage statistics in a modal popup.",
      bind: false as const,
      palette: true,
      run: () => showStatsModal(),
    })

    commands.push({
      id: "prompt.ai-grammar-fix.model",
      title: "Show model info",
      description: "Shows the provider, model, masked API key, and company in a modal popup. Press C to copy the API key.",
      bind: false as const,
      palette: true,
      run: () => showModelInfoModal(),
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 50,
      commands,
      bindings: ["prompt.ai-grammar-fix", "prompt.ai-grammar-fix.stats", "prompt.ai-grammar-fix.model"],
    }))

    const keyInput = (
      context.renderer as unknown as {
        keyInput?: {
          prependListener?: (event: string, listener: (event: ShortcutKeyEvent) => void) => void
          off?: (event: string, listener: (event: ShortcutKeyEvent) => void) => void
        }
      }
    ).keyInput
    const onShortcutKeyPress = (event: ShortcutKeyEvent) => {
      if (pendingShortcutFix !== undefined) {
        const action = shortcutActionForKey(event)
        if (!action) return
        cancelPendingShortcutFix()
        event.preventDefault?.()
        event.stopPropagation?.()
        if (action === "stats") void showStatsModal()
        else void showModelInfoModal()
        return
      }
      if (!activeCopySession || !isPlainKey(event, "c")) return
      event.preventDefault?.()
      event.stopPropagation?.()
      if (!activeCopySession.apiKey) {
        toast("No API key is available to copy.", "warning")
        return
      }
      if (copyToClipboard(activeCopySession.apiKey)) toast("API key copied to clipboard.", "success")
      else toast("Couldn't copy the API key to the clipboard.", "error")
    }
    keyInput?.prependListener?.("keypress", onShortcutKeyPress)

    return () => {
      cancelPendingShortcutFix()
      activeCopySession = undefined
      keyInput?.off?.("keypress", onShortcutKeyPress)
    }
  },
})