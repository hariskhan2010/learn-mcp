import { describe, expect, it } from "vitest";
import { callMcp, callTool } from "./helpers";

type ResourceList = { resources: { uri: string; name: string }[] };
type ReadResult = { contents: { uri: string; text: string }[] };

describe("notes as resources", () => {
  it("lists a new note as note://{id} and reads its text back over MCP", async () => {
    const created = await callTool("create_note", {
      title: "Meeting with Sana",
      body: "Wants 20 cartons by Friday.",
      category: "meeting",
      customer: "Lahore Traders",
    });
    const id = (created.structuredContent as { note: { id: string } }).note.id;
    const uri = `note://${id}`;

    const list = await callMcp<ResourceList>("resources/list");
    expect(list.resources).toContainEqual(expect.objectContaining({ uri, name: "Meeting with Sana" }));

    const read = await callMcp<ReadResult>("resources/read", { uri }, uri);
    expect(read.contents[0].uri).toBe(uri);
    expect(read.contents[0].text).toContain("Wants 20 cartons by Friday.");
    expect(read.contents[0].text).toContain("Customer: Lahore Traders");
  });

  it("advertises the note://{id} template", async () => {
    const templates = await callMcp<{ resourceTemplates: { uriTemplate: string }[] }>("resources/templates/list");
    expect(templates.resourceTemplates.map((t) => t.uriTemplate)).toContain("note://{id}");
  });

  it("gives an error, not a crash, for a note that doesn't exist", async () => {
    const uri = "note://00000000-0000-4000-8000-000000000000";
    await expect(callMcp("resources/read", { uri }, uri)).rejects.toThrow(/No note exists|not found/i);
  });

  it("stops listing a note once it is deleted", async () => {
    const created = await callTool("create_note", { title: "Temporary", body: "Delete me." });
    const id = (created.structuredContent as { note: { id: string } }).note.id;
    await callTool("delete_note", { id });

    const list = await callMcp<ResourceList>("resources/list");
    expect(list.resources.map((r) => r.uri)).not.toContain(`note://${id}`);
  });
});
