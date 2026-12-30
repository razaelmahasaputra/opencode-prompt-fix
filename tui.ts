import { Plugin } from "@opencode/plugin/tui"
import type { ToastVariant } from "@opencode/plugin/tui/context"
import {
  ATTACHMENT_RE,
  findPromptTextarea,
  missingTokens,
  readTextareaText,
  revise,
  writeRevisedText,
  type RendererLike,
} from "./core.ts"

export default Plugin.define({
  id: "prompt.ai-grammar-fix",
  setup(context) {
    let busy = false
    const toast = (message: string, variant: ToastVariant = "info") =>
      context.ui.toast.show({ message, variant })

    async function run() {
      if (busy) return
      // The one cast we need: CliRenderer gives us no typed way to reach the prompt.
      const ta = findPromptTextarea(context.renderer as unknown as RendererLike)
      if (!ta)
        return toast(
          "Couldn't find the prompt box. Focus the prompt first (not a dialog or the palette), then try again.",
          "error",
        )

      const draft = readTextareaText(ta)
      if (!draft.trim()) return toast("Your draft is empty, so there's nothing to tidy up yet.")
      if (ATTACHMENT_RE.test(draft))
        return toast("Looks like there's a paste or attachment in there. I left your draft alone so nothing gets lost.", "error")

      busy = true
      toast("Tidying up your prompt...")
      try {
        const optModel = context.options.model ?? context.options.groqModel
        const result = await revise(draft, {
          model: typeof optModel === "string" ? optModel : undefined,
        })

        if (readTextareaText(ta) !== draft)
          return toast("Your draft changed while I was working, so I tossed that result.", "warning")

        const missing = missingTokens(draft, result)
        if (missing.length > 0)
          return toast(`That result came back missing something (${missing.join(", ").slice(0, 120)}), so I kept your original draft.`, "error")

        if (result === draft) return toast("Your prompt already reads fine, so I didn't change anything.", "info")
        if (!writeRevisedText(ta, draft, result)) return toast("Couldn't put the revised text back into the prompt box.", "error")
        toast("Done. Give it a read before you hit Enter.", "success")
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), "error")
      } finally {
        busy = false
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      priority: 50,
      commands: [
        {
          id: "prompt.ai-grammar-fix",
          title: "Fix prompt grammar (Groq)",
          description: "Tidies the grammar and spelling in your current draft with Groq, without sending it.",
          bind: "ctrl+alt+g",
          palette: true,
          run,
        },
      ],
      bindings: ["prompt.ai-grammar-fix"],
    }))
  },
})
