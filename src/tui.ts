import { Plugin } from "@opencode/plugin/tui"
import type { ToastVariant, KeymapCommand } from "@opencode/plugin/tui/context"
import type { LocationRef } from "@opencode/client"
import {
  ATTACHMENT_RE,
  findPromptTextarea,
  missingTokens,
  readTextareaText,
  revise,
  writeRevisedText,
  writeTextareaText,
  type RendererLike,
  type PromptStyle,
  type ReviseOptions,
} from "./core.ts"

const STYLE_LABELS: Record<PromptStyle, string> = {
  fix: "Fix prompt grammar",
  revised: "Revise prompt for clarity",
  technical: "Make prompt technical",
  humanized: "Humanize prompt",
  typo: "Fix typos only",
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
    const toast = (message: string, variant: ToastVariant = "info") =>
      context.ui.toast.show({ message, variant })

    async function run(style: PromptStyle = "fix", input?: string) {
      if (busy) return
      const ta = findPromptTextarea(context.renderer as unknown as RendererLike)
      if (!ta)
        return toast(
          "Couldn't find the prompt box. Focus the prompt first (not a dialog or the palette), then try again.",
          "error",
        )

      const textareaBefore = readTextareaText(ta)
      // Strip any slash command prefix from the textarea content so only the draft remains.
      const draftFromTextarea = textareaBefore.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()

      // Slash commands pass their raw text after the command name as `input`.
      // OpenCode clears the textarea before dispatching, so `input` is the draft.
      const draft = input?.trim() || draftFromTextarea
      if (!draft.trim()) return toast("Your draft is empty, so there's nothing to tidy up yet.")
      if (ATTACHMENT_RE.test(draft))
        return toast("Looks like there's a paste or attachment in there. I left your draft alone so nothing gets lost.", "error")

      busy = true
      toast(`Working on your prompt (${style})...`)
      try {
        const optModel = context.options.model
        const sessionContext = await buildSessionContext({
          location: context.location,
          data: context.data,
        })
        const result = await revise(draft, {
          model: typeof optModel === "string" ? optModel : undefined,
          style,
          sessionContext,
        })

        const textareaAfter = readTextareaText(ta)
        const textareaDraft = textareaAfter.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()
        if (textareaDraft !== draftFromTextarea)
          return toast("Your draft changed while I was working, so I tossed that result.", "warning")

        const missing = missingTokens(draft, result)
        if (missing.length > 0)
          return toast(`That result came back missing something (${missing.join(", ").slice(0, 120)}), so I kept your original draft.`, "error")

        if (result === draft) return toast("Your prompt already reads fine, so I didn't change anything.", "info")
        // Slash-command input: textarea was cleared, replace it wholesale.
        // Keyboard shortcut: surgical write to preserve chips.
        const written = input?.trim() ? writeTextareaText(ta, result) : writeRevisedText(ta, draft, result)
        if (!written) return toast("Couldn't put the revised text back into the prompt box.", "error")
        toast("Done. Give it a read before you hit Enter.", "success")
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), "error")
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
      title: `${STYLE_LABELS[style]} (Groq)`,
      description: `Rewrites your current draft using the "${style}" style.`,
      bind: false as const,
      palette: true as const,
      slash: { name: `prompt:${name}`, arguments: true as const },
      run: (input?: string) => run(style, input),
    }))

    commands.unshift({
      id: "prompt.ai-grammar-fix",
      title: "Fix prompt grammar (Groq)",
      description: "Tidies the grammar and spelling in your current draft with Groq, without sending it.",
      bind: "ctrl+alt+g",
      palette: true,
      slash: { name: "prompt", arguments: true as const },
      run: (input?: string) => run("fix", input),
    })

    context.keymap.layer(() => ({
      mode: "global",
      priority: 50,
      commands,
      bindings: ["prompt.ai-grammar-fix"],
    }))
  },
})