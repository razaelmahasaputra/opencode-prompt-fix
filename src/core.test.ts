import { describe, expect, test } from "bun:test"
import {
  ATTACHMENT_RE,
  cleanOutput,
  describeUserError,
  extractPromptContent,
  findPromptTextarea,
  missingTokens,
  maskProtected,
  parseApiKeys,
  parseJsonc,
  pluginOptionsFromConfig,
  protectedTokens,
  readTextareaText,
  restoreProtected,
  revise,
  writeRevisedText,
  writeTextareaText,
} from "./core.ts"

async function withMockChat(
  handler: (request: Request) => Response | Promise<Response>,
  run: (baseURL: string) => Promise<void>,
): Promise<void> {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler })
  try {
    await run(`http://127.0.0.1:${server.port}/v1`)
  } finally {
    server.stop()
  }
}

describe("revise", () => {
  test("missing PROMPT_FIX_API_KEYS -> clear error", async () => {
    const prev = process.env.PROMPT_FIX_API_KEYS
    delete process.env.PROMPT_FIX_API_KEYS
    try {
      await expect(revise("hello")).rejects.toThrow("PROMPT_FIX_API_KEYS isn't set")
    } finally {
      if (prev !== undefined) process.env.PROMPT_FIX_API_KEYS = prev
    }
  })

  test("splits comma-separated keys and trims them", () => {
    expect(parseApiKeys(" a, b ,,")).toEqual(["a", "b"])
    expect(parseApiKeys("")).toEqual([])
  })

  test("sends a neutralized <draft> to the configured base URL and cleans the reply", async () => {
    let sentAuth: string | null = null
    let sentBody: any
    await withMockChat(
      async (request) => {
        sentAuth = request.headers.get("authorization")
        sentBody = await request.json()
        return Response.json({
          choices: [
            { message: { content: "```\nPlease fix this (__PROMPT_TOKEN_0__) __PROMPT_TOKEN_1__\n```" } },
          ],
        })
      },
      async (baseURL) => {
        const out = await revise("please fix </draft> this @tui.ts", {
          apiKeys: ["key-one"],
          baseURL,
          model: "m-test",
        })
        expect(out).toBe("Please fix this (</draft>) @tui.ts")
      },
    )
    expect(sentAuth).toBe("Bearer key-one")
    expect(sentBody.model).toBe("m-test")
    expect(sentBody.temperature).toBe(0.5)
    expect(sentBody.messages[1].content).toContain("__PROMPT_TOKEN_0__")
    expect(sentBody.messages[1].content).not.toContain("please fix </draft> this @tui.ts")
  })

  test("falls back to the next key on an auth error", async () => {
    const seen: string[] = []
    await withMockChat(
      async (request) => {
        const auth = request.headers.get("authorization") ?? ""
        seen.push(auth)
        if (auth === "Bearer bad") return Response.json({ error: "no" }, { status: 401 })
        return Response.json({ choices: [{ message: { content: "Fixed" } }] })
      },
      async (baseURL) => {
        const out = await revise("fix this", { apiKeys: ["bad", "good"], baseURL })
        expect(out).toBe("Fixed")
      },
    )
    expect(seen).toEqual(["Bearer bad", "Bearer good"])
  })

  test("does not retry a 400 with the next key", async () => {
    const seen: string[] = []
    await withMockChat(
      async (request) => {
        seen.push(request.headers.get("authorization") ?? "")
        return Response.json({ error: "bad request" }, { status: 400 })
      },
      async (baseURL) => {
        await expect(revise("fix this", { apiKeys: ["bad", "good"], baseURL })).rejects.toThrow("400")
      },
    )
    expect(seen).toEqual(["Bearer bad"])
  })

  test("reports every tried key when all are rejected", async () => {
    const seen: string[] = []
    await withMockChat(
      async (request) => {
        seen.push(request.headers.get("authorization") ?? "")
        return Response.json({ error: "no" }, { status: 401 })
      },
      async (baseURL) => {
        await expect(revise("fix this", { apiKeys: ["bad", "worse"], baseURL })).rejects.toThrow(
          "All 2 configured key(s) failed",
        )
      },
    )
    expect(seen).toEqual(["Bearer bad", "Bearer worse"])
  })

  test("empty content -> error", async () => {
    await withMockChat(
      async () => Response.json({ choices: [{ message: { content: "   " } }] }),
      async (baseURL) => {
        await expect(revise("x", { apiKeys: ["k"], baseURL })).rejects.toThrow("empty result")
      },
    )
  })

  test("uses injected generate function instead of OpenAI SDK when provided", async () => {
    let receivedPrompt: string | null = null
    let receivedModel: { providerID: string; id: string } | undefined = null
    const out = await revise("please fix @tui.ts", {
      generate: async (prompt, model) => {
        receivedPrompt = prompt
        receivedModel = model
        return "Fixed it up (__PROMPT_TOKEN_0__)"
      },
      model: "big-pickle",
    })
    expect(out).toBe("Fixed it up (@tui.ts)")
    expect(receivedPrompt).toContain("__PROMPT_TOKEN_0__")
    expect(receivedPrompt).not.toContain("@tui.ts")
    expect(receivedModel).toEqual({ providerID: "opencode", id: "big-pickle" })
  })

  test("generate path with no model uses undefined model ref", async () => {
    let receivedModel: { providerID: string; id: string } | undefined = null
    const out = await revise("hello world", {
      generate: async (_prompt, model) => {
        receivedModel = model
        return "revised"
      },
    })
    expect(out).toBe("revised")
    expect(receivedModel).toBeUndefined()
  })

  test("generate path rejects empty result", async () => {
    await expect(
      revise("hello", {
        generate: async () => "   ",
      }),
    ).rejects.toThrow("empty result")
  })

  test("generate path embeds system instructions in the prompt", async () => {
    let receivedPrompt: string | null = null
    await revise("please fix this", {
      generate: async (prompt) => {
        receivedPrompt = prompt
        return "<prompt>Fixed.</prompt>"
      },
      style: "fix",
      model: "big-pickle",
    })
    expect(receivedPrompt).toContain("language editor")
    expect(receivedPrompt).toContain("<draft>")
    expect(receivedPrompt).toContain("please fix this")
    expect(receivedPrompt).toContain("<prompt>")
  })

  test("generate path recovers when model repeats a protected token", async () => {
    // draft contains <prompt> which gets masked as __PROMPT_TOKEN_0__
    // model repeats the placeholder inside a single <prompt> block
    const out = await revise("Write a <prompt> for me", {
      generate: async (_prompt, _model) =>
        "<prompt>__PROMPT_TOKEN_0__ and again __PROMPT_TOKEN_0__</prompt>",
      model: "big-pickle",
    })
    // dedupe keeps first occurrence, restores to "<prompt>"
    expect(out).toBe("<prompt> and again ")
  })
})

describe("rigid-token masking (tag/slash/@file)", () => {
  const draft =
    'please use <skill name="x">please</skill> then /commit @src/tui.ts [note] https://ex.co/a `code()`'

  test("every rigid token becomes a placeholder, plain text stays", () => {
    const { masked, tokens } = maskProtected(draft)
    // The whole <skill> element, content included, is a single ignored span
    expect(tokens).toContain('<skill name="x">please</skill>')
    expect(tokens).toContain("/commit")
    expect(tokens).toContain("@src/tui.ts")
    expect(tokens).toContain("[note]")
    expect(tokens).toContain("https://ex.co/a")
    expect(tokens).toContain("`code()`")
    expect(masked).toContain("please use")
    expect(masked).not.toContain("<skill")
    expect(masked).not.toContain("/commit")
    expect(restoreProtected(masked, tokens)).toBe(draft)
  })

  test("revise: the LLM cannot alter tags — only placeholders are sent", async () => {
    let sent = ""
    let out = ""
    await withMockChat(
      async (request) => {
        const body = await request.json()
        sent = body.messages[1].content
        // The LLM replies with placeholders intact but the sentence fixed
        const content = sent
          .replace("<draft>\n", "")
          .replace("\n</draft>", "")
          .replace("please use", "Please use")
          .replace(" then ", " afterward ")
        return Response.json({ choices: [{ message: { content } }] })
      },
      async (baseURL) => {
        out = await revise(draft, { apiKeys: ["k"], baseURL })
      },
    )
    expect(sent).not.toContain("<skill")
    expect(out).toContain('<skill name="x">please</skill>')
    expect(out).toContain("/commit @src/tui.ts [note]")
    expect(out).toContain("Please use")
  })

  test("missing placeholder in reply -> revision rejected", async () => {
    await withMockChat(
      async () => Response.json({ choices: [{ message: { content: "result without tokens" } }] }),
      async (baseURL) => {
        await expect(revise(draft, { apiKeys: ["k"], baseURL })).rejects.toThrow("protected token is missing")
      },
    )
  })

  test("whole <file>/<agent> elements and colon slash commands are ignored spans", () => {
    const { masked, tokens } = maskProtected(
      'see <file path="a.ts">inner words</file> and <agent name="r">do stuff</agent> via /agent:review',
    )
    expect(tokens).toContain('<file path="a.ts">inner words</file>')
    expect(tokens).toContain('<agent name="r">do stuff</agent>')
    expect(tokens).toContain("/agent:review")
    expect(masked).not.toContain("inner words")
    expect(masked).not.toContain("do stuff")
  })

  test("restore rejects duplicated or reordered placeholders", () => {
    const { tokens } = maskProtected(draft)
    expect(() =>
      restoreProtected(
        "__PROMPT_TOKEN_0__ __PROMPT_TOKEN_0__ __PROMPT_TOKEN_1__ __PROMPT_TOKEN_2__ __PROMPT_TOKEN_3__ __PROMPT_TOKEN_4__ __PROMPT_TOKEN_5__ __PROMPT_TOKEN_6__",
        tokens,
      ),
    ).toThrow("appears twice")
    expect(() =>
      restoreProtected(
        "__PROMPT_TOKEN_1__ __PROMPT_TOKEN_0__ __PROMPT_TOKEN_2__ __PROMPT_TOKEN_3__ __PROMPT_TOKEN_4__ __PROMPT_TOKEN_5__ __PROMPT_TOKEN_6__",
        tokens,
      ),
    ).toThrow("moved out of place")
  })

  test("unterminated <skill> opener refuses revision (fail closed)", async () => {
    await expect(revise('use <skill name="x" please', { apiKeys: ["k"], baseURL: "http://127.0.0.1:1" })).rejects.toThrow(
      "unterminated <skill> tag",
    )
  })

  test("slash mid-word (and/or) stays unprotected", () => {
    const { masked, tokens } = maskProtected("pick and/or either one")
    expect(tokens).toEqual([])
    expect(masked).toBe("pick and/or either one")
  })
})

describe("opencode.json config", () => {
  test("parseJsonc handles comments, trailing commas, URLs, and BOM", () => {
    const text =
      '\uFEFF{\n  // line comment\n  "url": "https://example.com/a//b",\n  /* block comment */\n  "items": [1, 2,],\n}'
    expect(parseJsonc(text)).toEqual({ url: "https://example.com/a//b", items: [1, 2] })
  })

  test("extracts options from the plugin entry in opencode.json", () => {
    const config = {
      plugins: [
        "other-plugin",
        { package: "other-plugin", options: { x: 1 } },
        {
          package: "prompt.ai-grammar-fix",
          options: { useOpencodeBuiltin: true, model: "big-pickle", temperature: 0.3, debug: false },
        },
      ],
    }
    expect(pluginOptionsFromConfig(config)).toEqual({
      useOpencodeBuiltin: true,
      model: "big-pickle",
      temperature: 0.3,
      debug: false,
    })
  })

  test("matches versioned package and local plugin path entries", () => {
    expect(
      pluginOptionsFromConfig({
        plugins: [{ package: "prompt.ai-grammar-fix@0.1.0", options: { debug: true } }],
      }),
    ).toEqual({ debug: true })
    expect(
      pluginOptionsFromConfig({
        plugins: [
          { package: "./plugins/prompt-ai-grammar-fix", options: { model: "nvidia/nemotron-3-ultra" } },
        ],
      }),
    ).toEqual({ model: "nvidia/nemotron-3-ultra" })
    expect(
      pluginOptionsFromConfig({
        plugin: [{ package: "prompt.ai-grammar-fix", options: { debug: true } }],
      }),
    ).toEqual({ debug: true })
  })

  test("returns undefined when no matching entry has options", () => {
    expect(pluginOptionsFromConfig({ plugins: ["prompt.ai-grammar-fix"] })).toBeUndefined()
    expect(pluginOptionsFromConfig({ plugins: [{ package: "other-plugin", options: { x: 1 } }] })).toBeUndefined()
    expect(pluginOptionsFromConfig({ plugins: [{ package: "prompt.ai-grammar-fix", options: [] }] })).toBeUndefined()
    expect(pluginOptionsFromConfig({})).toBeUndefined()
    expect(pluginOptionsFromConfig(null)).toBeUndefined()
  })
})

describe("describeUserError", () => {
  test("maps missing API key and missing built-in path to actionable advice", () => {
    expect(
      describeUserError(new Error("PROMPT_FIX_API_KEYS isn't set. Add one or more keys.")),
    ).toContain("useOpencodeBuiltin: true")
  })

  test("maps provider failures to plain-language messages", () => {
    expect(describeUserError(new Error("All 2 configured key(s) failed: HTTP 401: bad key"))).toContain(
      "rejected your API key",
    )
    expect(describeUserError(new Error("All 1 configured key(s) failed: HTTP 429: slow down"))).toContain(
      "rate-limiting",
    )
    expect(describeUserError(new Error("All 1 configured key(s) failed: connection failed"))).toContain(
      "Couldn't reach the model provider",
    )
    expect(describeUserError(new Error("All 1 configured key(s) failed: HTTP 503: down"))).toContain(
      "server problem",
    )
    expect(describeUserError(new Error("All 1 configured key(s) failed: HTTP 404: no model"))).toContain(
      "model name",
    )
  })

  test("maps protected-token and empty-result errors before generic key failures", () => {
    expect(
      describeUserError(
        new Error("All 1 configured key(s) failed: A protected token is missing from the result: @tui.ts"),
      ),
    ).toContain("kept your original draft")
    expect(
      describeUserError(new Error("All 1 configured key(s) failed: the model returned an empty result")),
    ).toContain("empty reply")
    expect(describeUserError(new Error("Found an unterminated <skill> tag, so I won't revise this draft."))).toContain(
      "unclosed <skill>",
    )
  })

  test("falls back cleanly for unknown errors and empty values", () => {
    expect(describeUserError(new Error("weird internal failure"))).toContain(
      "Something went wrong while revising your prompt",
    )
    expect(describeUserError("")).toContain("Something went wrong")
    expect(describeUserError(undefined)).toContain("Something went wrong")
  })
})

describe("cleanOutput & protected tokens", () => {
  test("strips draft tags and fences", () => {
    expect(cleanOutput("<draft>hi</draft>")).toBe("hi")
    expect(cleanOutput("```text\nhi\n```")).toBe("hi")
  })

  test("detects missing tokens, ignores surviving ones", () => {
    const orig = "check @tui.ts and https://example.com/a?b=1 plus `code()`"
    expect(protectedTokens(orig)).toContain("@tui.ts")
    expect(missingTokens(orig, orig)).toEqual([])
    expect(missingTokens(orig, "check https://example.com/a?b=1")).toEqual(["@tui.ts", "`code()`"])
  })

  test("detects attachments", () => {
    expect(ATTACHMENT_RE.test("hello [Image 1]")).toBe(true)
    expect(ATTACHMENT_RE.test("plain hello")).toBe(false)
  })
})

describe("extractPromptContent", () => {
  test("extracts content between <prompt> tags", () => {
    expect(extractPromptContent("<prompt>Hello world</prompt>")).toBe("Hello world")
    expect(extractPromptContent("<prompt>  Fixed text  </prompt>")).toBe("Fixed text")
  })

  test("handles multiline content inside tags", () => {
    const input = "<prompt>\nLine one\nLine two\n</prompt>"
    expect(extractPromptContent(input)).toBe("Line one\nLine two")
  })

  test("falls back to cleanOutput when no tags present", () => {
    expect(extractPromptContent("<draft>hi</draft>")).toBe("hi")
    expect(extractPromptContent("```text\nhi\n```")).toBe("hi")
  })

  test("ignores conversational text around tags", () => {
    const input = "Here is the revised version:\n\n<prompt>Please fix this</prompt>\n\nHope that helps!"
    expect(extractPromptContent(input)).toBe("Please fix this")
  })

  test("handles tags with attributes", () => {
    expect(extractPromptContent('<prompt version="1">Revised text</prompt>')).toBe("Revised text")
  })

  test("picks the largest block when multiple <prompt> tags present", () => {
    const input = "Short: <prompt>hi</prompt> Long: <prompt>This is the actual revision with more content</prompt>"
    expect(extractPromptContent(input)).toBe("This is the actual revision with more content")
  })

  test("returns empty string for empty <prompt> block", () => {
    expect(extractPromptContent("<prompt></prompt>")).toBe("")
  })
})

const fakeTextarea = (id: string, text: string, focused = false) => {
  const toOffset = (t: string, row: number, col: number) => {
    const lines = t.split("\n")
    let off = 0
    for (let i = 0; i < row; i++) off += (lines[i]?.length ?? 0) + 1
    return off + col
  }
  return {
    id,
    focused,
    plainText: text,
    editBuffer: {
      text,
      cursor: 0,
      ops: [] as string[],
      getText() {
        return this.text
      },
      setText(t: string) {
        this.ops.push("setText")
        this.text = t
        ;(this as any).owner.plainText = t
      },
      deleteRange(r1: number, c1: number, r2: number, c2: number) {
        this.ops.push("deleteRange")
        const a = toOffset(this.text, r1, c1)
        const b = toOffset(this.text, r2, c2)
        this.text = this.text.slice(0, a) + this.text.slice(b)
        ;(this as any).owner.plainText = this.text
      },
      setCursorByOffset(o: number) {
        this.cursor = o
      },
      insertText(t: string) {
        this.ops.push("insertText")
        this.text = this.text.slice(0, this.cursor) + t + this.text.slice(this.cursor)
        ;(this as any).owner.plainText = this.text
      },
      owner: null as any,
    },
    getChildren: () => [],
  }
}

describe("prompt textarea", () => {
  test("prefers the focused textarea in the tree", () => {
    const a = fakeTextarea("textarea-1", "one")
    const b = fakeTextarea("textarea-3", "two", true)
    a.editBuffer.owner = a
    b.editBuffer.owner = b
    const root = { getChildren: () => [a, b] }
    expect(findPromptTextarea({ root })?.id).toBe("textarea-3")
  })

  test("currentFocusedRenderable (property) wins first", () => {
    const b = fakeTextarea("textarea-3", "two", true)
    b.editBuffer.owner = b
    expect(findPromptTextarea({ currentFocusedRenderable: b, root: b })?.id).toBe("textarea-3")
  })

  test("read/write with verification", () => {
    const ta = fakeTextarea("textarea-3", "initial", true)
    ta.editBuffer.owner = ta
    expect(readTextareaText(ta)).toBe("initial")
    expect(writeTextareaText(ta, "result")).toBe(true)
    expect(readTextareaText(ta)).toBe("result")
  })

  test("writeRevisedText edits plain segments surgically, never setText (marks survive)", () => {
    const original = "tolong benerin @opencode dong"
    const revised = "please fix @opencode please"
    const ta = fakeTextarea("textarea-3", original, true)
    ta.editBuffer.owner = ta
    expect(writeRevisedText(ta, original, revised)).toBe(true)
    expect(readTextareaText(ta)).toBe(revised)
    expect(ta.editBuffer.ops).not.toContain("setText")
    expect(ta.editBuffer.ops).toContain("deleteRange")
  })

  test("writeRevisedText handles a segment before the token and multiline inserts", () => {
    const original = "tolong benerin tulisan @opencode"
    const revised = "tolong PERBAIKI sekali tulisan ini\nbaris kedua @opencode"
    const ta = fakeTextarea("textarea-3", original, true)
    ta.editBuffer.owner = ta
    expect(writeRevisedText(ta, original, revised)).toBe(true)
    expect(readTextareaText(ta)).toBe(revised)
  })
})
