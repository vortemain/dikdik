// Pure helpers for the sidebar, command menu, file tree and Markdown extras.
// No DOM access here, so every rule is unit-tested.
import type { TaskSummary } from "./contracts";

// --- conversation list --------------------------------------------------------
export type TaskSort = "recent" | "created" | "title";
/** all; running (queued or working); attention (stopped, failed or blocked: needs you). */
export type TaskScope = "all" | "running" | "attention";
export interface TaskView {
  query: string; tag: string; sort: TaskSort; sinceDays: number;
  showArchived: boolean; selected: string | null; now: number; scope?: TaskScope;
}
const RUNNING = new Set(["queued", "running"]), ATTENTION = new Set(["paused", "failed", "blocked", "interrupted"]);
export interface OrganisedTasks {
  pinned: TaskSummary[];
  folders: { name: string; tasks: TaskSummary[] }[];
  recent: TaskSummary[];
  tags: string[];          // every tag in use, for the filter chips
  folderNames: string[];   // every folder in use, for "Move to folder"
  older: number;           // conversations hidden by the time filter
  archived: number;
}
export function taskTitle(task: TaskSummary): string {
  return (task.title || task.objective || "").trim();
}
export function organiseTasks(tasks: readonly TaskSummary[], view: TaskView): OrganisedTasks {
  const query = view.query.trim().toLowerCase();
  const cutoff = view.sinceDays > 0 ? view.now - view.sinceDays * 86400 : 0;
  let older = 0;
  const visible = tasks.filter(task => {
    if (task.id === view.selected) return true;
    if (task.session) return false;  // terminal and browser panels, not conversations
    if (!view.showArchived && task.archived) return false;
    if (view.tag && !(task.tags ?? []).includes(view.tag)) return false;
    if (view.scope === "running" && !RUNNING.has(task.state)) return false;
    if (view.scope === "attention" && !ATTENTION.has(task.state)) return false;
    if (query && !`${taskTitle(task)} ${task.folder ?? ""} ${(task.tags ?? []).join(" ")}`.toLowerCase().includes(query)) return false;
    if (cutoff && (task.updated ?? task.created ?? 0) < cutoff && !task.pinned) { older++; return false; }
    return true;
  });
  const order = (a: TaskSummary, b: TaskSummary) =>
    view.sort === "title" ? taskTitle(a).localeCompare(taskTitle(b), undefined, { sensitivity: "base" })
    : view.sort === "created" ? (b.created ?? 0) - (a.created ?? 0)
    : (b.updated ?? b.created ?? 0) - (a.updated ?? a.created ?? 0);
  visible.sort(order);
  const pinned = visible.filter(task => task.pinned);
  const filed = new Map<string, TaskSummary[]>();
  const recent: TaskSummary[] = [];
  for (const task of visible) {
    if (task.pinned) continue;
    if (task.folder) filed.set(task.folder, [...(filed.get(task.folder) ?? []), task]);
    else recent.push(task);
  }
  const folders = [...filed].sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: "base" })).map(([name, items]) => ({ name, tasks: items }));
  const tags = [...new Set(tasks.flatMap(task => task.tags ?? []))].sort();
  const folderNames = [...new Set(tasks.map(task => task.folder ?? "").filter(Boolean))].sort();
  return { pinned, folders, recent, tags, folderNames, older, archived: tasks.filter(task => task.archived && !task.session).length };
}
/** The sidebar's date sections, by the local calendar day of a conversation's last activity. */
export const DATE_GROUPS = ["Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"] as const;
export type DateGroup = typeof DATE_GROUPS[number];
export function dateGroup(when: number, now: number): DateGroup {
  const midnight = (seconds: number): number => { const day = new Date(seconds * 1000); day.setHours(0, 0, 0, 0); return day.getTime(); };
  const days = Math.round((midnight(now) - midnight(when)) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "Previous 7 days" : days < 30 ? "Previous 30 days" : "Older";
}
/** Consecutive date sections of an already-sorted list; empty sections are left out. */
export function groupByDate(tasks: readonly TaskSummary[], now: number): { label: DateGroup; tasks: TaskSummary[] }[] {
  const groups = new Map<DateGroup, TaskSummary[]>();
  for (const task of tasks) {
    const label = dateGroup(task.updated ?? task.created ?? now, now);
    groups.set(label, [...(groups.get(label) ?? []), task]);
  }
  return DATE_GROUPS.filter(label => groups.has(label)).map(label => ({ label, tasks: groups.get(label)! }));
}
/** "now", "5m", "3h", "2d", "3w", "4mo", "2y": how long ago, as a sidebar row shows it. */
export function shortAge(when: number, now: number): string {
  const seconds = Math.max(0, now - when);
  if (seconds < 60) return "now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 604800)}w`;
  if (seconds < 365 * 86400) return `${Math.floor(seconds / (30 * 86400))}mo`;
  return `${Math.floor(seconds / (365 * 86400))}y`;
}
/** What a sidebar row's status mark shows: work in progress, a run that needs you, or a failure. */
export function statusKind(state: string): "running" | "attention" | "failed" | "" {
  if (RUNNING.has(state)) return "running";
  if (state === "failed" || state === "blocked" || state === "interrupted") return "failed";
  if (state === "paused" || state === "waiting" || state === "awaiting_input" || state === "draft") return "attention";
  return "";
}

/** "a, B ,b" → ["a", "b"]; throws with a readable message on bad tags. */
export function parseTags(text: string): string[] {
  const tags = [...new Set(text.split(",").map(tag => tag.trim().toLowerCase()).filter(Boolean))];
  if (tags.length > 10) throw new Error("Use at most 10 tags.");
  for (const tag of tags) if (!/^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,31}$/u.test(tag)) throw new Error(`“${tag}” is not a valid tag: use letters, digits, spaces, - or _ (up to 32).`);
  return tags.sort();
}

// --- command menu --------------------------------------------------------------
/** Subsequence match score (higher is better); -1 when the query does not match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase(), t = text.toLowerCase();
  if (!q) return 0;
  if (t.startsWith(q)) return 1000 - t.length;
  const word = t.indexOf(" " + q);
  if (word >= 0) return 800 - word;
  const inside = t.indexOf(q);
  if (inside >= 0) return 600 - inside;
  let score = 300, at = 0;
  for (const char of q) {
    const found = t.indexOf(char, at);
    if (found < 0) return -1;
    score -= found - at;
    at = found + 1;
  }
  return Math.max(1, score);
}
export function rankCommands<T extends { label: string; keywords?: string }>(query: string, items: readonly T[], limit = 50): T[] {
  if (!query.trim()) return items.slice(0, limit);
  return items.map(item => ({ item, score: Math.max(fuzzyScore(query, item.label), item.keywords ? fuzzyScore(query, item.keywords) - 50 : -1) }))
    .filter(entry => entry.score >= 0).sort((a, b) => b.score - a.score).slice(0, limit).map(entry => entry.item);
}

// --- file tree -------------------------------------------------------------------
export interface TreeRow { path: string; name: string; depth: number; dir: boolean; open: boolean }
/** Visible rows of a tree built from file paths; folders first, then files, each sorted. */
export function fileTree(paths: readonly string[], expanded: ReadonlySet<string>): TreeRow[] {
  interface Node { dirs: Map<string, Node>; files: string[] }
  const root: Node = { dirs: new Map(), files: [] };
  for (const path of paths) {
    const parts = path.split("/").filter(Boolean);
    let node = root;
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, { dirs: new Map(), files: [] });
      node = node.dirs.get(part)!;
    }
    if (parts.length) node.files.push(parts[parts.length - 1]!);
  }
  const rows: TreeRow[] = [];
  const walk = (node: Node, prefix: string, depth: number) => {
    for (const name of [...node.dirs.keys()].sort((a, b) => a.localeCompare(b))) {
      const path = prefix + name, open = expanded.has(path);
      rows.push({ path, name, depth, dir: true, open });
      if (open) walk(node.dirs.get(name)!, path + "/", depth + 1);
    }
    for (const name of [...node.files].sort((a, b) => a.localeCompare(b))) rows.push({ path: prefix + name, name, depth, dir: false, open: false });
  };
  walk(root, "", 0);
  return rows;
}
export type LiveChange = "added" | "modified";
/** Files a finished agent tool call wrote ("created", "rewritten", "edited", "changed_files"),
 *  so the Explorer and an open editor follow the agent while it works instead of after the run. */
export function toolFileChanges(kind: string, data: unknown): { path: string; status: LiveChange }[] {
  if ((kind !== "agent_tool" && kind !== "agent_parallel_edit") || !data || typeof data !== "object") return [];
  const record = data as Record<string, unknown>;
  if (record.phase !== "end" || record.failed === true) return [];
  const result = (kind === "agent_tool" ? record.observation : record) as Record<string, unknown> | undefined;
  if (!result || typeof result !== "object") return [];
  const found: { path: string; status: LiveChange }[] = [];
  const add = (path: unknown, status: LiveChange) => {
    if (typeof path === "string" && path && !found.some(item => item.path === path)) found.push({ path: path.replace(/\\/g, "/"), status });
  };
  add(result.created, "added");
  add(result.rewritten, "modified");
  add(result.edited, "modified");
  if (Array.isArray(result.changed_files)) for (const path of result.changed_files) add(path, "modified");
  return found;
}
/** Every parent folder of a path, so opening a file reveals it in the tree. */
export function parentFolders(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
}

// --- Markdown extras -------------------------------------------------------------
export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";
/** `> [!NOTE]` → "note". */
export function alertKind(line: string): AlertKind | null {
  const match = /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(line);
  return match ? match[1]!.toLowerCase() as AlertKind : null;
}
function cells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const out: string[] = []; let cell = '', code = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const character = trimmed[i]!;
    if (character === '\\' && trimmed[i + 1] === '|') { cell += '|'; i++; continue; }
    if (character === '`') {
      let count = 1; while (trimmed[i + count] === '`') count++;
      if (!code) code = count; else if (code === count) code = 0;
      cell += '`'.repeat(count); i += count - 1; continue;
    }
    if (character === '|' && !code) { out.push(cell.trim()); cell = ''; }
    else cell += character;
  }
  out.push(cell.trim()); return out;
}
/** A GitHub table starting at `lines[start]`, or null. */
export function parseTable(lines: readonly string[], start: number): { header: string[]; align: ("left" | "center" | "right" | "")[]; rows: string[][]; end: number } | null {
  const head = lines[start], rule = lines[start + 1];
  if (!head?.includes("|") || !rule || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(rule)) return null;
  const header = cells(head);
  const align = cells(rule).map(cell => cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : "") as ("left" | "center" | "right" | "")[];
  if (align.length !== header.length) return null;
  const rows: string[][] = [];
  let end = start + 2;
  for (; end < lines.length && lines[end]!.includes("|") && lines[end]!.trim(); end++) {
    const row = cells(lines[end]!);
    rows.push(header.map((_, index) => row[index] ?? ""));
  }
  return { header, align, rows, end };
}
/** A workspace path named in text (`src/app.py`, `src/app.py:12`), if it is a known file. */
export function workspacePath(token: string, files: ReadonlySet<string>): { path: string; line?: number } | null {
  const match = /^\.?\/?([\w.@\/-]+?)(?::(\d+)(?::\d+)?)?$/.exec(token.trim());
  if (!match || !files.has(match[1]!)) return null;
  return match[2] ? { path: match[1]!, line: Number(match[2]) } : { path: match[1]! };
}

// --- side-by-side diff ------------------------------------------------------------
export interface SplitSide { n: number; text: string; kind: "del" | "add" | "ctx" }
export type SplitRow = { kind: "hunk" | "meta"; text: string } | { kind: "pair"; left: SplitSide | null; right: SplitSide | null };
/** A unified diff as side-by-side rows: removals pair with the additions that follow them. */
export function splitDiff(diff: string): SplitRow[] {
  const rows: SplitRow[] = [];
  let oldLine = 0, newLine = 0;
  let removed: SplitSide[] = [], added: SplitSide[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) rows.push({ kind: "pair", left: removed[i] ?? null, right: added[i] ?? null });
    removed = []; added = [];
  };
  for (const line of diff.split("\n").map(text => text.replace(/\r$/, ""))) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) { flush(); oldLine = Number(hunk[1]); newLine = Number(hunk[2]); rows.push({ kind: "hunk", text: line }); continue; }
    if (/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode)/.test(line)) { flush(); rows.push({ kind: "meta", text: line }); continue; }
    if (line.startsWith("-")) removed.push({ n: oldLine++, text: line.slice(1), kind: "del" });
    else if (line.startsWith("+")) added.push({ n: newLine++, text: line.slice(1), kind: "add" });
    else if (line.startsWith(" ") || (line === "" && oldLine)) {
      flush();
      const text = line.slice(1);
      rows.push({ kind: "pair", left: { n: oldLine++, text, kind: "ctx" }, right: { n: newLine++, text, kind: "ctx" } });
    } else if (line.startsWith("\\")) continue;  // "\ No newline at end of file"
  }
  flush();
  while (rows.length && rows[rows.length - 1]!.kind === "pair") {
    const last = rows[rows.length - 1] as Extract<SplitRow, { kind: "pair" }>;
    if (last.left?.kind === "ctx" && last.left.text === "" && last.right?.text === "") rows.pop(); else break;
  }
  return rows;
}

// --- changes panel -----------------------------------------------------------------
/** Lines added and removed in a unified diff; file headers ("+++ b/x") are not counted. */
export function diffStats(diff: string): { added: number; removed: number } {
  let added = 0, removed = 0, inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+")) added++;
    else if (inHunk && line.startsWith("-")) removed++;
  }
  return { added, removed };
}

/** One file's diff without its Git header lines, for reading; a diff with no hunks (binary, mode only) is kept whole. */
export function diffBody(diff: string): string {
  const lines = diff.split("\n"), first = lines.findIndex(line => line.startsWith("@@"));
  return first > 0 ? lines.slice(first).join("\n") : diff;
}

/** "src/app/page.tsx" → name "page.tsx", folder "src/app". */
export function splitPath(path: string): { name: string; dir: string } {
  const at = path.replace(/\/+$/, "").lastIndexOf("/");
  return at < 0 ? { name: path, dir: "" } : { name: path.slice(at + 1), dir: path.slice(0, at) };
}

/** A long folder keeps its first and last parts: "calc/io/…/nested/package". */
export function shortenDir(dir: string, max = 40): string {
  if (dir.length <= max) return dir;
  const parts = dir.split("/");
  if (parts.length < 3) return `…${dir.slice(dir.length - max + 1)}`;
  const head = parts[0]!;
  const tail: string[] = [];
  for (let i = parts.length - 1; i > 0; i--) {
    const next = [parts[i]!, ...tail].join("/");
    if (tail.length && head.length + next.length + 3 > max) break;
    tail.unshift(parts[i]!);
  }
  const text = `${head}/…/${tail.join("/")}`;
  return text.length <= max ? text : `…/${tail[tail.length - 1]!.slice(-(max - 2))}`;
}
