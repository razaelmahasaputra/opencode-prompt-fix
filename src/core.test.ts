import { describe, expect, test } from "bun:test"
import {
  ATTACHMENT_RE,
  censorApiKey,
  cleanOutput,
  companyFromModelID,
  describeModelDisplay,
  describeUserError,
  estimateTokens,
  formatModelInfo,
  formatPluginStatsDisplay,
  isModelNotReadyError,
  leaderActionForKey,
  resetStatsIfNewDay,
  todayDate,
  isPlainKey,
  extractPromptContent,
  findPromptTextarea,
  missingTokens,
  maskProtected,
  parseApiKeys,
  parseJsonc,
  pickProviderApiKey,
  pluginOptionsFromConfig,
  protectedTokens,
  readTextareaText,
  resolveModelInfo,
  restoreProtected,
  revise,
  stripSlashPrefix,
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
    const sentAuth: string[] = []
    let sentBody: any
    await withMockChat(
      async (request) => {
        sentAuth.push(request.headers.get("authorization") ?? "")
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
    expect(sentAuth[0]).toBe("Bearer key-one")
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
    const receivedPrompts: string[] = []
    const receivedModels: ({ providerID: string; id: string; variant?: string } | undefined)[] = []
    const out = await revise("please fix @tui.ts", {
      generate: async (prompt, model) => {
        receivedPrompts.push(prompt)
        receivedModels.push(model)
        return "Fixed it up (__PROMPT_TOKEN_0__)"
      },
      model: "big-pickle",
    })
    expect(out).toBe("Fixed it up (@tui.ts)")
    expect(receivedPrompts[0]).toContain("__PROMPT_TOKEN_0__")
    expect(receivedPrompts[0]).not.toContain("@tui.ts")
    expect(receivedModels[0]).toEqual({ providerID: "opencode", id: "big-pickle" })
  })

  test("generate path with no model uses undefined model ref", async () => {
    const receivedModels: ({ providerID: string; id: string; variant?: string } | undefined)[] = []
    const out = await revise("hello world", {
      generate: async (_prompt, model) => {
        receivedModels.push(model)
        return "revised"
      },
    })
    expect(out).toBe("revised")
    expect(receivedModels[0]).toBeUndefined()
  })

  test("generate path rejects empty result", async () => {
    await expect(
      revise("hello", {
        generate: async () => "   ",
      }),
    ).rejects.toThrow("empty result")
  })

  test("generate path embeds system instructions in the prompt", async () => {
    const receivedPrompts: string[] = []
    await revise("please fix this", {
      generate: async (prompt) => {
        receivedPrompts.push(prompt)
        return "<prompt>Fixed.</prompt>"
      },
      style: "fix",
      model: "big-pickle",
    })
    expect(receivedPrompts[0]).toContain("language editor")
    expect(receivedPrompts[0]).toContain("<draft>")
    expect(receivedPrompts[0]).toContain("please fix this")
    expect(receivedPrompts[0]).toContain("<prompt>")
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

  test("literal placeholder collision in the draft fails closed", async () => {
    // The draft literally contains __PROMPT_TOKEN_0__, which collides with the
    // placeholder generated for /commit — the model couldn't tell them apart.
    await expect(
      revise("explain __PROMPT_TOKEN_0__ and use /commit", {
        generate: async () => "<prompt>x</prompt>",
      }),
    ).rejects.toThrow("literal __PROMPT_TOKEN_0__")
  })

  test("a literal placeholder beyond the token count is left alone", async () => {
    // Only one token is generated, so __PROMPT_TOKEN_9__ cannot collide.
    const out = await revise("keep __PROMPT_TOKEN_9__ and use /commit", {
      generate: async () => "<prompt>keep __PROMPT_TOKEN_9__ and use __PROMPT_TOKEN_0__</prompt>",
    })
    expect(out).toBe("keep __PROMPT_TOKEN_9__ and use /commit")
  })

  test("built-in path splits a multi-slash model ref at the first slash", async () => {
    const seen: ({ providerID: string; id: string; variant?: string } | undefined)[] = []
    await revise("hello", {
      generate: async (_prompt, model) => {
        seen.push(model)
        return "<prompt>hi</prompt>"
      },
      model: "console-nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",
    })
    expect(seen[0]).toEqual({ providerID: "console-nvidia", id: "nvidia/nemotron-3.5-super-vl-120b-a12b" })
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
        const body = (await request.json()) as { messages: { content: string }[] }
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

  test("sentence punctuation after a command and email addresses stay editable", () => {
    const { masked, tokens } = maskProtected("please /commit. now")
    expect(tokens).toEqual(["/commit"])
    expect(masked).toBe("please __PROMPT_TOKEN_0__. now")
    const email = maskProtected("email foo@bar.com please")
    expect(email.tokens).toEqual([])
    expect(email.masked).toBe("email foo@bar.com please")
    // A quoted mention at a boundary is still protected.
    const quoted = maskProtected('say "@tui.ts" here')
    expect(quoted.tokens).toContain("@tui.ts")
  })
})

describe("opencode.json config", () => {
  test("parseJsonc handles comments, trailing commas, URLs, and BOM", () => {
    const text =
      '\uFEFF{\n  // line comment\n  "url": "https://example.com/a//b",\n  /* block comment */\n  "items": [1, 2,],\n}'
    expect(parseJsonc(text)).toEqual({ url: "https://example.com/a//b", items: [1, 2] })
  })

  test("parseJsonc keeps escaped quotes and backslashes inside strings", () => {
    const text = '{ "a": "he said \\"hi\\"", "path": "C:\\\\dir", "b": 1 }'
    expect(parseJsonc(text)).toEqual({ a: 'he said "hi"', path: "C:\\dir", b: 1 })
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

describe("describeModelDisplay", () => {
  test("shows built-in mode with configured or default model and selected host model", () => {
    const info = describeModelDisplay({
      options: { useOpencodeBuiltin: true, model: "openrouter/google/gemma-4-31b-it:free" },
      selected: { providerID: "openrouter", modelID: "google/gemma-4-31b-it:free", variant: "high" },
      env: {},
    })
    expect(info.title).toBe("Active model")
    expect(info.message).toContain("Mode: OpenCode built-in")
    expect(info.message).toContain("Model: openrouter/google/gemma-4-31b-it:free")
    expect(info.message).toContain("OpenCode selected model: openrouter/google/gemma-4-31b-it:free (variant: high)")

    const fallback = describeModelDisplay({ options: { useOpencodeBuiltin: true }, env: {} })
    expect(fallback.message).toContain("Model: default")
    expect(fallback.message).not.toContain("OpenCode selected model")
  })

  test("shows external mode with option, env, and default model precedence plus endpoint", () => {
    expect(describeModelDisplay({ options: { model: "opt-model" }, env: { PROMPT_FIX_MODEL: "env-model" } }).message)
      .toContain("Model: opt-model")
    expect(describeModelDisplay({ options: {}, env: { PROMPT_FIX_MODEL: "env-model" } }).message)
      .toContain("Model: env-model")
    const fallback = describeModelDisplay({
      options: {},
      env: { PROMPT_FIX_BASE_URL: "https://example.test/v1" },
    })
    expect(fallback.message).toContain("Mode: External API")
    expect(fallback.message).toContain("Model: openai/gpt-oss-20b")
    expect(fallback.message).toContain("Endpoint: https://example.test/v1")
  })
})

describe("leader action keys", () => {
  test("maps the plain letters to their window actions", () => {
    expect(leaderActionForKey({ name: "f" })).toEqual({ kind: "style", style: "fix" })
    expect(leaderActionForKey({ name: "r" })).toEqual({ kind: "style", style: "revised" })
    expect(leaderActionForKey({ name: "t" })).toEqual({ kind: "style", style: "technical" })
    expect(leaderActionForKey({ name: "h" })).toEqual({ kind: "style", style: "humanized" })
    expect(leaderActionForKey({ name: "y" })).toEqual({ kind: "style", style: "typo" })
    expect(leaderActionForKey({ name: "s" })).toEqual({ kind: "stats" })
    expect(leaderActionForKey({ name: "m" })).toEqual({ kind: "model" })
    expect(leaderActionForKey({ name: "M", shift: true })).toEqual({ kind: "model" })
  })

  test("rejects modified and unknown keys", () => {
    expect(leaderActionForKey({ name: "f", ctrl: true })).toBeUndefined()
    expect(leaderActionForKey({ name: "f", meta: true })).toBeUndefined()
    expect(leaderActionForKey({ name: "f", super: true })).toBeUndefined()
    expect(leaderActionForKey({ name: "s", option: true })).toBeUndefined()
    expect(leaderActionForKey({ name: "m", hyper: true })).toBeUndefined()
    expect(leaderActionForKey({ name: "x" })).toBeUndefined()
    expect(leaderActionForKey({ name: "g" })).toBeUndefined()
    expect(leaderActionForKey(undefined)).toBeUndefined()
  })

  test("isPlainKey stays strict for the modal copy flow", () => {
    expect(isPlainKey({ name: "c" }, "c")).toBe(true)
    expect(isPlainKey({ name: "c", ctrl: true }, "c")).toBe(false)
    // opentui's key event carries `option` (macOS Alt/Option) and `hyper`,
    // not `alt` — verified against the host's bundled KeyHandler.
    expect(isPlainKey({ name: "s", option: true }, "s")).toBe(false)
    expect(isPlainKey({ name: "s", hyper: true }, "s")).toBe(false)
    expect(isPlainKey({ name: "s", shift: true }, "s")).toBe(true)
  })
})

describe("model info", () => {
  test("splits provider/model at the first slash and derives company from vendor prefix", () => {
    const info = resolveModelInfo({
      options: { useOpencodeBuiltin: true, model: "openrouter/google/gemma-4-31b-it:free" },
      env: {},
    })
    expect(info.providerID).toBe("openrouter")
    expect(info.modelID).toBe("google/gemma-4-31b-it:free")
    expect(info.companyID).toBe("Google")
  })

  test("uses '-' for the company when the model has no vendor prefix", () => {
    const info = resolveModelInfo({
      options: { useOpencodeBuiltin: true, model: "openrouter/deepseek-4-pro" },
      env: {},
    })
    expect(info.providerID).toBe("openrouter")
    expect(info.modelID).toBe("deepseek-4-pro")
    expect(info.companyID).toBe("-")
    expect(companyFromModelID("openai/gpt-4o")).toBe("OpenAI")
    expect(companyFromModelID("big-pickle")).toBe("-")
  })

  test("falls back to selected host model or external env/default model", () => {
    const selected = resolveModelInfo({
      options: { useOpencodeBuiltin: true },
      selected: { providerID: "anthropic", modelID: "claude-sonnet-4" },
      env: {},
    })
    expect(selected.providerID).toBe("anthropic")
    expect(selected.modelID).toBe("claude-sonnet-4")
    expect(selected.companyID).toBe("-")

    const external = resolveModelInfo({
      options: {},
      env: { PROMPT_FIX_MODEL: "openai/gpt-oss-20b" },
    })
    expect(external.providerID).toBe("openai")
    expect(external.modelID).toBe("gpt-oss-20b")
  })

  test("censors API keys and formats the exact modal lines", () => {
    expect(censorApiKey("sk-1234567890")).toBe("sk-1******")
    expect(censorApiKey("short")).toBe("******")
    expect(censorApiKey(undefined)).toBe("-")
    const info = resolveModelInfo({
      options: { useOpencodeBuiltin: true, model: "openrouter/google/gemma-4-31b-it:free" },
      env: {},
      apiKey: "sk-1234567890",
    })
    expect(formatModelInfo(info)).toEqual({
      title: "Model info",
      message: [
        "Provider ID: openrouter",
        "Model ID: google/gemma-4-31b-it:free",
        "API Key: sk-1****** [C Copy]",
        "Company ID: Google",
      ].join("\n"),
    })
  })

  test("picks active provider credential, then env vars and external keys", () => {
    const credentials = [
      { integrationID: "openrouter", active: false, value: { type: "key", key: "old-key" } },
      { integrationID: "openrouter", active: true, value: { type: "key", key: "active-key" } },
    ]
    expect(
      pickProviderApiKey({
        providerID: "openrouter",
        options: { useOpencodeBuiltin: true },
        credentials,
        env: {},
      }),
    ).toBe("active-key")
    expect(
      pickProviderApiKey({
        providerID: "groq",
        options: {},
        credentials: [],
        env: { GROQ_API_KEY: "groq-env-key" },
      }),
    ).toBe("groq-env-key")
    expect(
      pickProviderApiKey({
        providerID: "groq",
        options: {},
        credentials: [],
        env: { PROMPT_FIX_API_KEYS: "first,second" },
      }),
    ).toBe("first")
    expect(
      pickProviderApiKey({
        providerID: "missing",
        options: { useOpencodeBuiltin: true },
        credentials: [],
        env: {},
      }),
    ).toBeUndefined()
  })
})

describe("plugin stats", () => {
  const fixedToday = "1970-01-01"
  const realToday = todayDate()

  test("todayDate returns YYYY-MM-DD", () => {
    expect(todayDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test("resetStatsIfNewDay keeps same-day stats and resets a different day", () => {
    const same = resetStatsIfNewDay({ date: realToday, prompts: 3, grammarFixes: 2, tokens: 100 })
    expect(same).toEqual({ date: realToday, prompts: 3, grammarFixes: 2, tokens: 100 })

    const reset = resetStatsIfNewDay({ date: fixedToday, prompts: 9, grammarFixes: 5, tokens: 999 })
    expect(reset).toEqual({ date: realToday, prompts: 0, grammarFixes: 0, tokens: 0 })
    expect(reset.date).not.toBe(fixedToday)
  })

  test("resetStatsIfNewDay initializes undefined stats", () => {
    const fresh = resetStatsIfNewDay(undefined)
    expect(fresh).toEqual({ date: realToday, prompts: 0, grammarFixes: 0, tokens: 0 })
  })

  test("formatPluginStatsDisplay shows per-day counters", () => {
    const modal = formatPluginStatsDisplay({
      date: realToday,
      prompts: 12,
      grammarFixes: 7,
      tokens: 340,
    })
    expect(modal.title).toBe("Stats")
    expect(modal.message).toContain(`Date: ${realToday}`)
    expect(modal.message).toContain("Prompt: 12 today")
    expect(modal.message).toContain("Grammar: 7 today")
    expect(modal.message).toContain("Token: 340 today")
  })

  test("estimateTokens counts roughly one token per four characters", () => {
    expect(estimateTokens("")).toBe(0)
    expect(estimateTokens("abcd")).toBe(1)
    expect(estimateTokens("abcde")).toBe(2)
    expect(estimateTokens(undefined)).toBe(0)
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

  test("maps built-in ModelNotFoundError to loading advice", () => {
    const error = new Error("Model not found: console-nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b")
    error.name = "ModelNotFoundError"
    expect(describeUserError(error)).toContain("hasn't loaded that model yet")
    expect(describeUserError(new Error("Model not found: groq/llama-3.3-70b"))).toContain("hasn't loaded that model yet")
    // Name-tagged shape with an innocuous message: the SDK carries the tag in
    // error.name, so the toast must key off the name too, not just the message.
    const nameOnly = new Error("boom")
    nameOnly.name = "Generate.ModelNotFoundError"
    expect(describeUserError(nameOnly)).toContain("hasn't loaded that model yet")
  })

  test("maps literal placeholder collision to rephrase advice", () => {
    expect(
      describeUserError(
        new Error("Found a literal __PROMPT_TOKEN_0__ placeholder in the draft, so I won't revise it."),
      ),
    ).toContain("internal placeholders")
  })

  test("falls back cleanly for unknown errors and empty values", () => {
    expect(describeUserError(new Error("weird internal failure"))).toContain(
      "Something went wrong while revising your prompt",
    )
    expect(describeUserError("")).toContain("Something went wrong")
    expect(describeUserError(undefined)).toContain("Something went wrong")
  })
})

describe("isModelNotReadyError", () => {
  test("recognizes the host's ModelNotFoundError shapes", () => {
    const named = new Error("Model not found: console-nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b")
    named.name = "ModelNotFoundError"
    expect(isModelNotReadyError(named)).toBe(true)
    expect(isModelNotReadyError(new Error("Model not found: groq/llama-3.3-70b"))).toBe(true)
    expect(isModelNotReadyError({ name: "Generate.ModelNotFoundError", message: "boom" })).toBe(true)
  })

  test("ignores unrelated errors and non-objects", () => {
    expect(isModelNotReadyError(new Error("connection failed"))).toBe(false)
    expect(isModelNotReadyError(new Error("HTTP 404: no model"))).toBe(false)
    expect(isModelNotReadyError(null)).toBe(false)
    expect(isModelNotReadyError(undefined)).toBe(false)
    expect(isModelNotReadyError("Model not found")).toBe(false)
  })
})

describe("stripSlashPrefix", () => {
  test("strips only a leading /prompt[:style] prefix", () => {
    expect(stripSlashPrefix("/prompt fix my grammar")).toEqual({ draft: "fix my grammar", strippedPrefix: true })
    expect(stripSlashPrefix("/prompt:typo hello there")).toEqual({ draft: "hello there", strippedPrefix: true })
    expect(stripSlashPrefix("/prompt")).toEqual({ draft: "", strippedPrefix: true })
    expect(stripSlashPrefix("/prompt   spaced draft")).toEqual({ draft: "spaced draft", strippedPrefix: true })
  })

  test("the anchor is strict: no leading whitespace before the prefix", () => {
    // The prompt box holds exactly what the user typed, so a real prefix starts
    // at index 0; anything else stays in the draft untouched (fail-safe).
    expect(stripSlashPrefix("  /prompt leading spaces draft")).toEqual({
      draft: "/prompt leading spaces draft",
      strippedPrefix: false,
    })
  })

  test("never touches /prompt appearing later or inside a longer command", () => {
    expect(stripSlashPrefix("explain how /prompt works in opencode")).toEqual({
      draft: "explain how /prompt works in opencode",
      strippedPrefix: false,
    })
    expect(stripSlashPrefix("/promptify docs")).toEqual({ draft: "/promptify docs", strippedPrefix: false })
    expect(stripSlashPrefix("/prompt-fix")).toEqual({ draft: "/prompt-fix", strippedPrefix: false })
    expect(stripSlashPrefix("normal draft text")).toEqual({ draft: "normal draft text", strippedPrefix: false })
    expect(stripSlashPrefix("")).toEqual({ draft: "", strippedPrefix: false })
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
    // Marker syntax only: bare bracketed words in prose don't match.
    expect(ATTACHMENT_RE.test("open the [File] menu")).toBe(false)
    expect(ATTACHMENT_RE.test("the [Images] tab")).toBe(false)
    expect(ATTACHMENT_RE.test("see [Pasted ~12 lines] above")).toBe(true)
    expect(ATTACHMENT_RE.test("asset [SVG: logo.svg] attached")).toBe(true)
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

  test("writeRevisedText round-trips CRLF text", () => {
    const original = "baris satu\r\nbaris dua wrold"
    const revised = "baris satu\r\nbaris dua world"
    const ta = fakeTextarea("textarea-3", original, true)
    ta.editBuffer.owner = ta
    expect(writeRevisedText(ta, original, revised)).toBe(true)
    expect(readTextareaText(ta)).toBe(revised)
  })

  test("writeRevisedText restores the backup when verification fails", () => {
    const original = "hello wrold"
    const revised = "hello world"
    const ta = fakeTextarea("textarea-3", original, true)
    ta.editBuffer.owner = ta
    // Sabotage: deleteRange does nothing, so the readback can't match.
    ta.editBuffer.deleteRange = () => {}
    expect(writeRevisedText(ta, original, revised)).toBe(false)
    expect(readTextareaText(ta)).toBe(original)
    expect(ta.editBuffer.ops).toContain("setText")
  })

  test("writeTextareaText restores the previous text when verification fails", () => {
    const ta = fakeTextarea("textarea-3", "initial", true)
    ta.editBuffer.owner = ta
    const setTexts: string[] = []
    ta.editBuffer.setText = (t: string) => {
      setTexts.push(t)
      if (setTexts.length === 1) ta.plainText = "stale readback"
    }
    expect(writeTextareaText(ta, "new text")).toBe(false)
    expect(setTexts).toEqual(["new text", "initial"])
  })
})
