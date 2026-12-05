import { expect, test } from "bun:test";

// A deliberately small DOM double exercises the real app polling/render path.
// It tracks node identity and text assignments; it is not a browser layout test.
class Node {
  textContent = "";
  className = "";
  title = "";
  hidden = false;
  disabled = false;
  required = false;
  checked = false;
  value = "";
  type = "";
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: Node[] = [];
  replacements = 0;
  onclick?: () => unknown;
  onchange?: () => unknown;
  listeners = new Map<string, (event: { preventDefault(): void }) => unknown>();
  addEventListener(name: string, callback: (event: { preventDefault(): void }) => unknown) { this.listeners.set(name, callback); }
  // Like the real DOM, replacing children recomputes textContent (diff lines render as spans).
  replaceChildren(...children: Node[]) { this.children = children; this.textContent = children.map(child => child.textContent).join(""); this.replacements++; }
  append(...children: Node[]) { this.children.push(...children); }
  prepend(...children: Node[]) { this.children.unshift(...children); }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  querySelectorAll() { return this.children.filter(child => child instanceof Button); }
}
class Button extends Node {}
class Input extends Node {}
class Select extends Node {}
class Textarea extends Node {}

test("actual polling retains file selection and control nodes, with safe fallback on changed results", async () => {
  const saved = new Map<string, PropertyDescriptor | undefined>();
  const install = (name: string, value: unknown) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  const nodes = new Map<string, Node>();
  for (const id of ["token", "external", "execution", "browser-approval", "browser-consent", "browser-enabled", "browser-url", "attach-input", "condenser", "palette-input", "meta-folder", "meta-tags", "sounds", "notification-previews", "update-checks", "git-name", "git-email", "secrets-approval", "agent-critic", "agent-memory", "agent-secrets", "terminal-cwd", "terminal-command"]) nodes.set(id, new Input());
  for (const id of ["cancel", "refresh", "start", "browser-open", "browser-stop", "browser-back", "browser-forward", "browser-reload", "browser-external-empty", "browser-live-stop", "planner-create", "planner-submit", "planner-cancel", "pause", "git-save", "terminal-new", "terminal-copy", "terminal-clear", "terminal-stop", "terminal-run", "browser-text-toggle", "browser-example", "notification-test"]) nodes.set(id, new Button());
  for (const id of ["run-mode", "mode", "verification", "confirmation-policy", "task-sort", "task-since", "task-scope", "title-model", "image-model", "browser-history", "browser-zoom", "notification-mode"]) nodes.set(id, new Select());
  for (const id of ["edits", "objective", "planner-objective"]) nodes.set(id, new Textarea());
  const node = (id: string): Node => {
    if (!nodes.has(id)) nodes.set(id, new Node());
    return nodes.get(id)!;
  };
  node("run-mode").value = "classic"; node("mode").value = "offline"; node("verification").value = "syntax";
  const path = "<script>alert(1)</script>.py";
  const second = "docs/notes.py";
  const secondDiff = `diff --git a/${second} b/${second}\nnew file mode 100644\n`;
  const diff = `diff --git a/${path} b/${path}\nnew file mode 100644\n${secondDiff}`;
  let result: unknown = { diff, file_changes: [{ path, status: "added", start_line: 0, end_line: 2 }, { path: second, status: "added", start_line: 2, end_line: 4 }] };
  let state = "running", requests = 0, poll: (() => void) | undefined;
  let holdGet: Promise<void> | null = null;
  let releaseProject!: () => void, releasePlanner!: () => void;
  let holdProject: Promise<void> | null = new Promise(resolve => { releaseProject = resolve; });
  let holdPlanner: Promise<void> | null = new Promise(resolve => { releasePlanner = resolve; });
  let holdHistory: Promise<void> | null = null, historyRequests = 0;
  let stopRequests = 0, releaseStop: (() => void) | undefined;
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  try {
    install("HTMLElement", Node); install("HTMLButtonElement", Button); install("HTMLInputElement", Input);
    // This conversation is a code task: open the sidebar on the Code tab (Chat is the default).
    // Other saved choices keep the values this test sets on the controls (classic run mode).
    const stored = new Map<string, string>([["dikdik.conversation.v2", "code"], ["dikdik.runMode.v2", "classic"]]);
    install("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); },
      removeItem: (key: string) => { stored.delete(key); } });
    install("HTMLSelectElement", Select); install("HTMLTextAreaElement", Textarea);
    install("document", { getElementById: node, createElement: (tag: string) => tag === "button" ? new Button() : new Node(), createElementNS: () => new Node() });
    install("setInterval", (callback: () => void) => { poll = callback; return 1; });
    install("fetch", async (url: string) => {
      if (url === '/api/tasks/task-1/interrupt') {
        stopRequests++;
        await new Promise<void>(resolve => { releaseStop = resolve; });
        state = 'paused';
        return Response.json({ requested: true });
      }
      if (url === "/api/session") return Response.json({ signed_in: true });
      if (url === "/api/model") return Response.json({ configured: false, source: "none", problem: "No model is set up." });
      if (url === "/api/project") { if (holdProject) await holdProject; return Response.json({ name: "fixture", files: [], python_tests: [], manifests: [], limitations: "fixture" }); }
      if (url.startsWith('/api/drafts/')) return Response.json({ scope: url.split('/').at(-1), content: '', revision: 0, updated: 0 });
      if (url.endsWith('/planner')) { if (holdPlanner) await holdPlanner; return Response.json({ task_id: 'a'.repeat(32), planner_id: null, content: '', revision: 0, built_revision: 0 }); }
      if (url === "/api/tasks") { historyRequests++; if (holdHistory) await holdHistory; return Response.json([{ id: "task-1", state }]); }
      if (url === "/api/connections") return Response.json([]);
      if (url === "/api/routers") return Response.json({ routers: [], strategies: {} });
      if (url === "/api/model-catalog") return Response.json({ default_provider: "anthropic", providers: {} });
      if (url === "/api/settings/app") return Response.json({ confirmation: "never", condenser: true, git_name: "", git_email: "", sounds: false });
      if (url === '/api/tasks/task-1/messages') { state = 'running'; result = null; return Response.json({ queued: false }); }
      if (url === "/api/profiles" || url === "/api/secrets" || url === "/api/skills" || url === "/api/automations" || url === "/api/agent-profiles") return Response.json([]);
      if (url === '/api/tasks/task-1') requests++;
      const snapshot = { id: "task-1", state, request: { objective: "Review candidate" }, events: [], result };
      if (holdGet) await holdGet;
      return Response.json(snapshot);
    });
    await import("../../dikdik/web/app");
    await tick();
    // History starts while project inventory is still pending.
    expect(historyRequests).toBe(1);
    holdProject = null; releaseProject(); await tick();
    node("token").value = "local-test";
    await node("connect-form").listeners.get("submit")!({ preventDefault() {} });
    // The list opens with a date section heading; the first row is the conversation.
    node("history").children.find(child => child.className.split(" ").includes("conv-item"))!.onclick!();
    await tick();
    expect(requests).toBe(1);
    expect(node("review-controls").hidden).toBe(false);
    // A summary line, then one row per file; the first file is shown on its own straight away.
    const head = node("review-controls").children[0]!;
    const list = node("review-controls").children.at(-1)!;
    const all = head.children.find(child => child.dataset.all === "true")!;
    const [file, other] = list.children as [Node, Node];
    expect(file.title).toBe(`Added · ${path}`);
    expect(file.attributes.get("aria-selected")).toBe("true");
    expect(node("selected-file").title).toBe(`Added · ${path}`);
    expect(node("diff").textContent).toBe(diff.slice(0, diff.length - secondDiff.length));
    expect(node("review-position").textContent).toBe("1 of 2");
    other.onclick!();
    expect(other.attributes.get("aria-selected")).toBe("true");
    expect(file.attributes.get("aria-selected")).toBe("false");
    expect(node("selected-file").title).toBe(`Added · ${second}`);
    expect(node("diff").textContent).toBe(secondDiff);
    file.onclick!();
    expect(file.attributes.get("aria-selected")).toBe("true");
    // The conversation and diff are ready even though the planner has not replied.
    holdPlanner = null; releasePlanner(); await tick();
    const replacements = node("review-controls").replacements;
    poll!(); await tick();
    poll!(); await tick();
    expect(requests).toBe(3);
    expect(node("review-controls").replacements).toBe(replacements);
    expect(node("review-controls").children.at(-1)!.children[0]).toBe(file);
    expect(file.attributes.get("aria-selected")).toBe("true");
    all.onclick!();
    expect(all.attributes.get("aria-pressed")).toBe("true");
    expect(file.attributes.get("aria-selected")).toBe("false");
    expect(node("selected-file").textContent).toBe("All 2 files");
    expect(node("diff").textContent).toBe(diff);

    result = { diff, changed_files: [path] };
    poll!(); await tick();
    expect(node("review-controls").hidden).toBe(true);
    expect(node("review-controls").children).toHaveLength(0);
    expect(node("review-note").textContent).toContain("unavailable");
    expect(node("diff").textContent).toBe(diff);
    result = { diff, file_changes: [{ path: "wrong.py", status: "added", start_line: 0, end_line: 2 }] };
    poll!(); await tick();
    expect(node("review-note").textContent).toContain("could not be validated");
    expect(node("diff").textContent).toBe(diff);

    state = "failed"; result = { error: "Provider unavailable", diff: "", file_changes: [] };
    poll!(); await tick();
    expect(node("diff").hidden).toBe(true);
    expect(node("selected-file").hidden).toBe(true);
    expect(node("review-controls").hidden).toBe(true);
    expect(node("cancel").disabled).toBe(true);
    const stoppedRequests = requests;
    poll!(); await tick();
    expect(requests).toBe(stoppedRequests);

    // An older completed response must not hide a follow-up accepted meanwhile.
    state = 'completed'; result = null;
    let release!: () => void;
    holdGet = new Promise<void>(resolve => { release = resolve; });
    node('history').children.find(child => child.className === 'conv-item')!.onclick!(); await tick();
    node('objective').value = 'Start another turn';
    node('edits').value = '[{"path":"a.py","before":"1","after":"2"}]';
    let releaseHistory!: () => void;
    holdHistory = new Promise<void>(resolve => { releaseHistory = resolve; });
    let submitted = false;
    const submission = Promise.resolve(node('task-form').listeners.get('submit')!({ preventDefault() {} })).then(() => { submitted = true; });
    await tick(); await tick();
    // A successful send releases the composer without waiting for sidebar history.
    expect(submitted).toBe(true);
    expect(node('objective').disabled).toBe(false);
    holdHistory = null; releaseHistory(); await submission;
    holdGet = null; release(); await tick(); await tick();
    expect(node('task-state').textContent).toBe('running');
    expect(node('cancel').disabled).toBe(false);
    expect(node('start').hidden).toBe(true);
    expect(node('cancel').hidden).toBe(false);
    // A single click sends Stop immediately, even with an empty draft or missing model.
    node('objective').value = '';
    node('model-banner').hidden = false;
    node('cancel').onclick!();
    expect(stopRequests).toBe(1);
    expect(node('cancel').disabled).toBe(true);
    expect(node('cancel').attributes.get('aria-label')).toBe('Stopping response');
    node('cancel').onclick!();
    expect(stopRequests).toBe(1); // no duplicate request, no confirmation timer
    releaseStop!(); await tick(); await tick();
    expect(node('cancel').hidden).toBe(true);
    expect(node('start').hidden).toBe(false);
    expect(node('task-state').textContent).toBe('paused');
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
});
