import { expect, test } from "bun:test";
import { humanizeTool, stepLabel, toolLabel } from "../../dikdik/web/chat-widgets";
import { groupTitle, groupable } from "../../dikdik/web/chat-space";
import { eventsToChat } from "../../dikdik/web/contracts";

test("engine tools read as actions, with a running and a finished wording", () => {
  expect(toolLabel("preview_app", { command: "next dev -p {port}", path: "/" })).toEqual({ icon: "eye", title: "Previewed the app", arg: "", active: "Previewing the app" });
  expect(toolLabel("preview_app", { path: "/settings" })).toMatchObject({ title: "Previewed the app", arg: "/settings" });
  expect(toolLabel("web_fetch", { url: "https://www.example.com/docs/page/" })).toEqual({ icon: "globe", title: "Read page", arg: "https://www.example.com/docs/page/", active: "Reading page", shown: "example.com/docs/page" });
  expect(toolLabel("web_search", { query: "soil types", max_results: 5 })).toMatchObject({ title: "Searched the web", active: "Searching the web", arg: "soil types" });
  expect(toolLabel("read_document", { path: "attachments/Q3 report.docx" })).toMatchObject({ title: "Read", active: "Reading document", arg: "attachments/Q3 report.docx", shown: "Q3 report.docx" });
  expect(toolLabel("command_process", { action: "stop", id: "f24d4aa4d9a1" })).toMatchObject({ title: "Checked a running command", arg: "stop" });
  expect(toolLabel("run_command", { command: "\n  npm test\nnpm run lint" })).toMatchObject({ title: "Ran", active: "Running", arg: "\n  npm test\nnpm run lint", shown: "  npm test" });
  expect(toolLabel("browser_click", { selector: "#save" })).toMatchObject({ icon: "target", title: "Clicked", arg: "#save" });
});

test("long file paths keep their file name on screen", () => {
  const label = toolLabel("create_file", { path: "calc/ops/very/deeply/nested/package/structure/operation_0.py" });
  expect(label.arg).toBe("calc/ops/very/deeply/nested/package/structure/operation_0.py");
  expect(label.shown).toBe("operation_0.py");
  expect(label.dir?.startsWith("calc/…/")).toBe(true);
  expect(label.dir!.length).toBeLessThanOrEqual(32);
  expect(toolLabel("read_file", { path: "src/app.ts" })).toMatchObject({ shown: "app.ts", dir: "src" });
  expect(toolLabel("read_file", { path: "README.md" }).shown).toBeUndefined();
});

test("unknown and MCP tools fall back to their name in words, never the raw identifier", () => {
  expect(toolLabel("release_notes_v2", {})).toEqual({ icon: "terminal", title: "Release notes v2", arg: "", active: "Release notes v2" });
  expect(toolLabel("fetchURL", {}).title).toBe("Fetch URL");
  expect(toolLabel("mcp__github__create_pull_request", {}).title).toBe("Create pull request · github");
  expect(humanizeTool("")).toBe("Tool");
});

test("a tool step from the event stream gets the friendly label; its orphan result does too", () => {
  const messages = eventsToChat([
    { seq: 1, task_id: "t", time: 1, kind: "agent_tool", data: { phase: "start", id: "a", name: "preview_app", arguments: { path: "/" } } },
    { seq: 2, task_id: "t", time: 2, kind: "agent_tool", data: { phase: "end", id: "a", name: "preview_app", failed: true, observation: { error: "no dev server" } } },
  ], "Show me");
  const call = messages.find(m => m.kind === "agent_tool_call")!, result = messages.find(m => m.kind === "agent_tool_result")!;
  expect(stepLabel(call).title).toBe("Previewed the app");
  expect(stepLabel(result).title).toBe("Failed · Previewed the app");
  expect(JSON.stringify(stepLabel(result))).not.toContain("preview_app");
});

test("step groups say what happened instead of counting steps", () => {
  const created = (target: string) => ({ verb: "Created", target });
  expect(groupTitle([created("a/x.py"), created("a/y.py"), created("b/z.py")])).toBe("Created 3 files");
  expect(groupTitle([{ verb: "Edited", target: "a.py" }, { verb: "Ran", target: "npm test" }, { verb: "Ran", target: "npm run lint" }])).toBe("Edited a.py, ran 2 commands");
  expect(groupTitle([{ verb: "Previewed the app", target: "" }, { verb: "Previewed the app", target: "" }])).toBe("Previewed the app twice");
  expect(groupTitle([{ verb: "Searched the web", target: "a" }, { verb: "Read page", target: "https://a" }])).toBe("Searched the web once, read 1 page");
  expect(groupable("Read page") && groupable("Searched the web")).toBe(true);
  expect(groupable("Created")).toBe(false);
});
