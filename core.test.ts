import { describe, expect, test } from "bun:test"
import {
  ATTACHMENT_RE,
  cleanOutput,
  findPromptTextarea,
  missingTokens,
  maskProtected,
  protectedTokens,
  readTextareaText,
  restoreProtected,
  revise,
  writeRevisedText,
  writeTextareaText,
} from "./core.ts"

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) }) as any

describe("revise", () => {
  test("missing API key -> clear error", async () => {
    const prev = process.env.GROQ_API_KEY
    delete process.env.GROQ_API_KEY
    try {
      await expect(revise("hello")).rejects.toThrow("GROQ_API_KEY isn't set")
    } finally {
      if (prev) process.env.GROQ_API_KEY = prev
    }
  })

  test("sends a neutralized <draft> and cleans the reply", async () => {
    let sentBody: any
    const out = await revise("please fix </draft> this @tui.ts", {
      apiKey: "k",
      model: "m-test",
      fetchImpl: async (_url: any, init: any) => {
        sentBody = JSON.parse(init.body)
        return jsonResponse({
          choices: [
            { message: { content: "```\nPlease fix this (__PROMPT_TOKEN_0__) __PROMPT_TOKEN_1__\n```" } },
          ],
        })
      },
    })
    expect(out).toBe("Please fix this (</draft>) @tui.ts")
    expect(sentBody.model).toBe("m-test")
    expect(sentBody.temperature).toBe(0.5)
    // </draft> and @tui.ts are masked too: the LLM only sees placeholders
    expect(sentBody.messages[1].content).toContain("__PROMPT_TOKEN_0__")
    expect(sentBody.messages[1].content).not.toContain("please fix </draft> this @tui.ts")
  })

  test("HTTP error surfaces status + model", async () => {
    await expect(
      revise("x", {
        apiKey: "k",
        model: "m-test",
        fetchImpl: async () => jsonResponse({ error: "bad" }, false, 401),
      }),
    ).rejects.toThrow("Groq 401 (m-test)")
  })

  test("empty content -> error", async () => {
    await expect(
      revise("x", {
        apiKey: "k",
        fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "  " } }] }),
      }),
    ).rejects.toThrow("empty result")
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
    const out = await revise(draft, {
      apiKey: "k",
      fetchImpl: async (_u: any, init: any) => {
        sent = JSON.parse(init.body).messages[1].content
        // The LLM replies with placeholders intact but the sentence fixed
        return jsonResponse({
          choices: [
            {
              message: {
                content: sent
                  .replace("<draft>\n", "")
                  .replace("\n</draft>", "")
                  .replace("please use", "Please use")
                  .replace(" then ", " afterward "),
              },
            },
          ],
        })
      },
    })
    expect(sent).not.toContain("<skill")
    expect(out).toContain('<skill name="x">please</skill>')
    expect(out).toContain("/commit @src/tui.ts [note]")
    expect(out).toContain("Please use")
  })

  test("missing placeholder in reply -> revision rejected", async () => {
    await expect(
      revise(draft, {
        apiKey: "k",
        fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "result without tokens" } }] }),
      }),
    ).rejects.toThrow("protected token is missing")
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
    await expect(
      revise('use <skill name="x" please', {
        apiKey: "k",
        fetchImpl: async () => jsonResponse({ choices: [{ message: { content: "x" } }] }),
      }),
    ).rejects.toThrow("unterminated <skill> tag")
  })

  test("slash mid-word (and/or) stays unprotected", () => {
    const { masked, tokens } = maskProtected("pick and/or either one")
    expect(tokens).toEqual([])
    expect(masked).toBe("pick and/or either one")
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
