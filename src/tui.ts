import { Plugin } from "@opencode/plugin/tui"
import type { ToastVariant, KeymapCommand } from "@opencode/plugin/tui/context"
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
} from "./core.ts"

const STYLE_LABELS: Record<PromptStyle, string> = {
  fix: "Fix prompt grammar",
  revised: "Revise prompt for clarity",
  technical: "Make prompt technical",
  humanized: "Humanize prompt",
  typo: "Fix typos only",
}

export default Plugin.define({
  id: "prompt.ai-grammar-fix",
  setup(context) {
    let busy = false
    const toast = (message: string, variant: ToastVariant = "info") =>
      context.ui.toast.show({ message, variant })

    async function run(defaultStyle: PromptStyle = "fix", input?: string) {
      if (busy) return
      const ta = findPromptTextarea(context.renderer as unknown as RendererLike)
      if (!ta)
        return toast(
          "Couldn't find the prompt box. Focus the prompt first (not a dialog or the palette), then try again.",
          "error",
        )

      const textareaBefore = readTextareaText(ta)
      // Strip any slash command from the textarea content so only the draft remains.
      const draftFromTextarea = textareaBefore.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()

      // Slash commands pass their raw text as `input`; parse style + optional draft text.
      const raw = (input ?? "").trim()
      const m = raw.match(/^:?([a-z]+)\s*(.*)$/i)
      const first = m ? m[1].toLowerCase() : ""
      const rest = m ? m[2] : raw
      const styleList = ["fix", "revised", "technical", "humanized", "typo"] as PromptStyle[]
      const resolvedStyle = styleList.includes(first as PromptStyle) ? (first as PromptStyle) : "fix"
      const draftFromInput = styleList.includes(first as PromptStyle) ? rest : raw

      // Prefer draft text carried by the slash command; otherwise use the textarea draft.
      const draft = draftFromInput || draftFromTextarea
      if (!draft.trim()) return toast("Your draft is empty, so there's nothing to tidy up yet.")
      if (ATTACHMENT_RE.test(draft))
        return toast("Looks like there's a paste or attachment in there. I left your draft alone so nothing gets lost.", "error")

      busy = true
      toast(`Working on your prompt (${resolvedStyle})...`)
      try {
        const optModel = context.options.model
        const result = await revise(draft, {
          model: typeof optModel === "string" ? optModel : undefined,
          style: resolvedStyle,
        })

        const textareaAfter = readTextareaText(ta)
        const textareaDraft = textareaAfter.replace(/\/prompt(?::\w+)?\s*/gi, "").trim()
        if (textareaDraft !== draftFromTextarea)
          return toast("Your draft changed while I was working, so I tossed that result.", "warning")

        const missing = missingTokens(draft, result)
        if (missing.length > 0)
          return toast(`That result came back missing something (${missing.join(", ").slice(0, 120)}), so I kept your original draft.`, "error")

        if (result === draft) return toast("Your prompt already reads fine, so I didn't change anything.", "info")
        // If the draft came from slash-command input, the textarea may have been cleared;
        // replace it wholesale. Otherwise use the surgical write to preserve chips.
        const written =
          draftFromInput ? writeTextareaText(ta, result) : writeRevisedText(ta, draft, result)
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
      run: () => run(style),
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