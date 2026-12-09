import { describe, expect, it } from "vitest";
import { callMcp } from "./helpers";

type PromptResult = { messages: { role: string; content: { type: string; text: string } }[] };

describe("summarize_notes prompt", () => {
  it("is listed with an optional tag argument", async () => {
    const list = await callMcp<{ prompts: { name: string; arguments?: { name: string; required?: boolean }[] }[] }>("prompts/list");
    const prompt = list.prompts.find((p) => p.name === "summarize_notes");
    expect(prompt).toBeDefined();
    expect(prompt?.arguments).toContainEqual(expect.objectContaining({ name: "tag" }));
    expect(prompt?.arguments?.find((a) => a.name === "tag")?.required).toBeFalsy();
  });

  it("tells the model to use the notes tools, for all notes", async () => {
    const result = await callMcp<PromptResult>("prompts/get", { name: "summarize_notes", arguments: {} }, "summarize_notes");
    const text = result.messages[0].content.text;
    expect(result.messages[0].role).toBe("user");
    expect(text).toContain("Summarize all my notes");
    expect(text).toContain("list_notes");
  });

  it("narrows the summary when a tag is given", async () => {
    const result = await callMcp<PromptResult>(
      "prompts/get",
      { name: "summarize_notes", arguments: { tag: "Karachi Foods" } },
      "summarize_notes",
    );
    expect(result.messages[0].content.text).toContain('"Karachi Foods"');
  });
});
