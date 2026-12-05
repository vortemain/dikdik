import { browserHistory, browserView, displayUrl, buildTaskRequest, commandActivity, conversationLabel, eventsToChat, fileStatusLabel, isTerminal, modePolicy, parseMode, parsePlan, parsePlans, parseVerification, planStatus, planTitle, resultStatus, reviewDiff, verificationNote, taskChecklist, terminalTranscript, transcriptMarkdown } from "./contracts";
import { codeLanguage, isCodeTool } from "./contracts";
import { attachmentList, confirmationForRunMode, contextUsage, costProjection, goalState, isResumable, openConfirmations, openQuestions, parseGoal, parseSlash, questionAnswer, slashMatches, usageMetrics } from "./contracts";
import { buildAutomation, describeSchedule, parseAutomations, parseRunSummaries } from "./contracts";
import type { ActiveModel, AgentProfile, AttachmentMeta, Automation, BrowserPage, ChatMessage, ChecklistItem, FileStatus, Mode, SlashCommand, TaskRequest, DiffReview, PlanSummary, PlanView, Project, ReviewedFile, Task, TaskEvent, TaskResult, TaskSummary } from "./contracts";
import { ComposerDrafts } from './drafts';
import { keysPane, modelsPane, when, type ModelProfile } from "./models-pane";
import { modelPicker } from "./model-picker";
import { folderPicker } from "./folder-picker";
import { confirmDialog, inputDialog, formDialog, showSecret } from "./dialogs";
import { skillsPane } from "./skills-pane";
import { memoryPane } from "./memory-pane";
import { pluginsPane } from "./plugins-pane";
import { mcpPane } from "./mcp-pane";
import { boundedFilePreview, detectLanguage, fileFacts, highlight, highlightLines, languageLabel, supportedLanguages, projectStack } from "./highlight";
import { providersPane } from "./providers-pane";
import { researchPane } from "./research-pane";
import { fileIcon, folderIcon, providerIcon, providerId, refreshFileIcons, vscodeLogo, dikdikLogo } from "./icons";
import { diffBody, diffStats, fileTree, groupByDate, organiseTasks, parentFolders, parseTags, rankCommands, shortAge, shortenDir, splitDiff, splitPath, statusKind, toolFileChanges, workspacePath, type LiveChange } from "./organise";
import { renderRichText } from './rich-text';
import type { TaskScope, TaskSort } from "./organise";
import { ComposerSize, composerMaximum } from './composer-size';
import { TerminalRenderer } from './terminal-render';
import { ToolSession } from './tool-session';
import { runningTerminalCommands } from './contracts';
import { sidebarUpdate, updateRecommendation } from "./contracts";
import type { UpdateAction, UpdateInfo, UpdateStatus } from "./contracts";
import { frameBatch } from './render-scheduler';
import { make, icon, setClass, storageGet, storageSet, wide, clock, copyText, copyButton } from './dom';
import { codeBlock, diffLines, tokenNodes, languageFor, looksLikeDiff, safePageLink } from './code-render';
import { TOOL_LABELS, detailField, toolName, stepLabel, siteChip, webPageCard, renderTaskChecklistWidget, renderTestChecksWidget, renderPropertiesUI, renderStructuredUI, renderOutputUI, createChatWidgets, type StepLabel } from './chat-widgets';
import { docKind, docViewer, DOC_KIND_LABELS, type DocKind } from './doc-viewer';
import { openDocPreview, type PreviewSource } from './doc-preview';
import { announceTheme, boardStyle, setBoardStyle, type BoardStyle } from './board';
import { copyWithTex } from './math';
import { Typewriter } from './typewriter';
import { createAskDrawer } from './ask-drawer';
import { backTarget, badge, checkFolder, checkHost, checkRepository, cloneTarget, connectionView, environmentLabel, environmentMenu, hostLabel, isLive, type SshConnection, type SshHost } from './ssh-remote';
import { createConversationMode, isChatConversation } from './conversation-mode';
import { citationMarkers, compactTokens, duration, groupable, groupTitle, pendingModelCall, sourceLabel, steeringStatus, thinkingDurations, thinkingLabel, thinkingSummary, toolTimings, turnCost, turnCostText } from './chat-space';
import { startGreeting, suggestionsFor, chatSuggestions, renderSuggestions, factsFromFiles, timeGreeting } from './welcome';

function element<T extends HTMLElement>(id: string, kind: { new(): T }): T {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`Missing or invalid UI element: ${id}`);
  return found;
}
const el = (id: string) => document.getElementById(id)!;
const input = (id: string) => element(id, HTMLInputElement);
const button = (id: string) => element(id, HTMLButtonElement);
const select = (id: string) => element(id, HTMLSelectElement);
const textarea = (id: string) => element(id, HTMLTextAreaElement);

// Bearer token only for the paste-a-token fallback; normally the server's HttpOnly cookie signs us in.
let token = "", selected: string | null = null, polling = false, watching = false, connected = false;
let review: DiffReview = reviewDiff(null), reviewTask: string | null = null, reviewKey = "", selectedFile: string | null = null, renderedDiff = "";
let projectName = "", canvasAutoOpened: string | null = null, selectedState = "", showArchived = false;
const stoppingTasks = new Set<string>();
let lastMessages: ChatMessage[] = [];
let agentProfiles: AgentProfile[] = [];  // read by syncMode at load time, so declared up here
let currentPlan: PlanView | null = null, parentTask: string | null = null, observedTaskMode = '';
let viewEpoch = 0, observeQueued = false;
let submitting = false;
// Run control: files attached to the next message, a per-tab model choice, and the open task's request.
let attached: (AttachmentMeta & { preview: string })[] = [];
let modelOverride: { id: string; name: string } | null = null;
let modelProfiles: { id: string; name: string; model: string }[] = [], skillNames: string[] = [];
let slashItems: SlashCommand[] = [], slashIndex = 0, slashModels = false;
let taskRequest: TaskRequest | null = null;
const confirmCards = new Map<string, HTMLElement>();
const confirmDecisions = new Map<string, (accept: boolean) => void>();  // open approvals, newest last
const secretCards = new Map<string, HTMLElement>();  // open secret requests
const questionCards = new Map<string, HTMLElement>();  // open clarifying questions
// Organisation and files: read by functions that run at load time.
let modelReady = true, activeTag = "", listLimit = 40, folderOptions: string[] = [], filtersOpen = false;
let appSettings: { confirmation: string; condenser: boolean; git_name: string; git_email: string; sounds: boolean; title_model?: string; notifications?: 'off' | 'background' | 'all'; notification_previews?: boolean; update_checks?: boolean } | null = null;
let nativeNotifications = false;
const titled = new Set<string>();  // conversations we already asked to be titled this session
let stepGroup: { li: HTMLLIElement; list: HTMLElement; details: HTMLDetailsElement; summary: HTMLElement; count: number; steps: { verb: string; target: string }[] } | null = null;
let showAllMessages = false, projectFileSet = new Set<string>();
const expandedDirs = new Set<string>();
let openTabs: string[] = [], fileText = "", filePreview = false;
// Files the selected conversation's agent wrote during this view, so the Explorer and an open
// editor follow it live (the turn's diff replaces them when the run ends).
const liveChanges = new Map<string, LiveChange>();
const liveFilesPending = new Set<string>();
let liveFilesTimer: ReturnType<typeof setTimeout> | null = null;
const languageModes = new Map<string, string>();
let projectImages: string[] = [], pinnedTabs = new Set<string>(), tabsRestored = false;
let diffMode = "diff", diffNewKey = "", reviewShortened = false, reviewDirect = false;
let exposedSecrets = 0;
let pendingFolder: string | null = null;  // a new task started from a folder's "+" goes there
const composerSize = new ComposerSize();

// --- small DOM helpers, clipboard, code rendering: imported from ./dom and ./code-render ---

// --- copy to clipboard: imported from ./dom ---

// --- code blocks, diffs, rich text: pure helpers imported from ./code-render ---

// Shared, DOM-only response formatting across chat and file previews.
function richText(text: string): HTMLElement {
  return renderRichText(text, {
    codeBlock: responseCodeBlock, copyButton,
    inlineCode: value => {
      const target = workspacePath(value, projectFileSet);
      if (!target) return null;
      const link = make('button', 'path-link'); link.type = 'button'; link.title = `Open ${target.path} in Files`;
      link.append(fileIcon(target.path), make('code', '', value));
      link.onclick = () => { void openFileFromChat(target.path, target.line); };
      return link;
    },
  });
}
function responseCodeBlock(source: string, language: string): HTMLElement {
  const block = codeBlock(source, language);
  if (!['html', 'htm'].includes(language) || source.length > 50000) return block;
  const toggle = make('button', 'copy', 'Preview design'); toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  const preview = make('div', 'html-preview'); preview.hidden = true;
  const note = make('p', 'preview-note', 'Isolated HTML/CSS preview · scripts, forms and external assets are disabled.');
  let frame: HTMLIFrameElement | null = null;
  toggle.onclick = async () => {
    if (!frame) {
      toggle.disabled = true;
      try {
        if (token) throw new Error('Use the server sign-in link to enable isolated HTML previews.');
        const result = await api<{ url: string }>('/api/previews', { html: source });
        if (!/^\/api\/previews\/[a-f0-9]{32}$/.test(result.url)) throw new Error('The preview returned an invalid address.');
        frame = make('iframe'); frame.title = 'Isolated design preview'; frame.setAttribute('sandbox', '');
        frame.referrerPolicy = 'no-referrer'; frame.src = result.url;
        preview.append(note, frame);
      } catch (error) { message(error instanceof Error ? error.message : 'Preview failed', true); return; }
      finally { toggle.disabled = false; }
    }
    preview.hidden = !preview.hidden;
    const pre = block.querySelector('pre'); if (pre) pre.hidden = !preview.hidden;
    toggle.textContent = preview.hidden ? 'Preview design' : 'View code';
    toggle.setAttribute('aria-expanded', String(!preview.hidden));
  };
  block.querySelector('.code-head')?.append(toggle); block.append(preview);
  return block;
}

// --- chat rendering: widgets and evidence blocks imported from ./chat-widgets ---
// Created after `api` is defined (see below); the functions that use them
// are all hoisted declarations, so the forward reference is safe at runtime.
let renderEvidenceCard: (details: unknown) => HTMLElement;
let evidenceBlocks: (msg: ChatMessage, path?: string) => HTMLElement[];
function stepRow(msg: ChatMessage): { li: HTMLLIElement; body: HTMLElement } {
  const li = make("li", `msg msg-${msg.role === "system" ? "system" : "tool"} msg-${msg.kind}`);
  li.id = msg.id;
  li.dataset.step = "1";
  const label = stepLabel(msg);
  const details = make("details", "step");
  const summary = make("summary");
  const badge = make("span", "step-icon"); badge.append(label.icon === "file" && label.arg ? fileBadge(label.arg) : icon(label.icon));
  const timing = msg.kind === "agent_tool_call" ? toolTimingsNow.get(messageSeq(msg) ?? -1) : undefined;
  const running = msg.kind === "agent_tool_call" && (timing?.status ?? "running") === "running";
  summary.append(badge, make("span", "step-title", running && label.active ? label.active : label.title));
  const shown = label.shown ?? label.arg;
  if (shown) {
    const arg = make("span", "step-arg", shown);
    if (shown !== label.arg) arg.title = label.arg;
    summary.append(arg);
    if (label.dir) { setClass(arg, "step-file", true); const dir = make("span", "step-dir", label.dir); dir.title = label.arg; summary.append(dir); }
  }
  if (msg.kind === "agent_tool_call") {
    li.dataset.verb = label.title; li.dataset.target = label.arg;
    summary.append(stepStatus(timing?.status ?? "running", timing?.seconds ?? null));
  }
  const chevron = icon("chevron"); chevron.setAttribute("class", "i step-chevron");
  summary.append(chevron);
  const body = make("div", "step-body");
  const blocks = evidenceBlocks(msg, label.arg);
  body.append(...blocks);
  details.append(summary, body);
  // Rows without evidence don't expand; a tool call regains its chevron when its output arrives.
  if (!blocks.length) setClass(details, "step-static", true);
  summary.addEventListener("click", event => { if (details.className.includes("step-static")) event.preventDefault(); });
  li.append(details);
  return { li, body };
}
/** Words first, never colour alone: "Running", "1.2s", "Failed · 0.4s". */
function stepStatus(status: "running" | "done" | "failed", seconds: number | null): HTMLElement {
  const node = make("span", `step-status step-${status}`);
  if (status === "running") { node.append(make("span", "step-spinner"), make("span", "", "Running")); return node; }
  const time = seconds === null ? "" : duration(seconds);
  node.textContent = status === "failed" ? (time ? `Failed · ${time}` : "Failed") : time;
  if (!node.textContent) node.hidden = true;
  return node;
}
function updateStepStatus(row: HTMLElement | null | undefined, status: "running" | "done" | "failed", seconds: number | null): void {
  const old = row?.querySelector(".step-status");
  if (old) old.replaceWith(stepStatus(status, seconds));
  const item = row?.parentElement;
  const title = row?.querySelector(".step-title");
  if (status !== "running" && title && item?.dataset?.verb) title.textContent = item.dataset.verb;
  const group = item?.closest?.(".step-group");
  if (group && stepGroup?.li === group) refreshStepGroup(stepGroup);
  else if (group) refreshStepGroup(null, group as HTMLElement);
}
/** A small inline notice: the agent changed approach, or the working context was compacted. */
function noticeRow(msg: ChatMessage): HTMLLIElement {
  const li = make("li", `msg msg-notice msg-${msg.kind}`); li.id = msg.id;
  const compacted = msg.kind === "agent_context_compacted";
  const d = (msg.details ?? {}) as Record<string, unknown>;
  const badge = make("span", "notice-icon"); badge.append(icon(compacted ? "list" : "refresh"));
  const text = make("span", "notice-text");
  if (compacted) {
    text.append(make("strong", "", "Compacted the working context"));
    const before = Number(d.before_bytes), after = Number(d.context_bytes);
    if (before > 0 && after >= 0) text.append(make("span", "notice-sub", ` · ${Math.round(before / 1024)} KB → ${Math.round(after / 1024)} KB`));
    li.title = msg.body ?? "";
  } else {
    text.append(make("strong", "", "Adjusting approach"));
    if (msg.body) text.append(make("span", "notice-sub", ` · ${msg.body.split("\n")[0]}`));
  }
  li.append(badge, text);
  return li;
}
function resultCard(msg: ChatMessage): HTMLLIElement {
  const li = make("li", `msg msg-system msg-result`);
  li.id = msg.id;
  const state = msg.state ?? "completed";
  const result = msg.details as TaskResult | undefined;
  if (result?.browser_session) {
    li.className = "msg msg-system msg-turn-note";
    li.append(make("p", "turn-note", "Browser session ready. Open a page in the Browser panel."));
    return li;
  }
  if (state === "completed" && (result as { turn_changed?: unknown } | undefined)?.turn_changed === false) {
    // An answer-only turn: the reply says it all, so just note that nothing changed.
    li.className = "msg msg-system msg-turn-note";
    const created = (result as { created_files?: unknown } | undefined)?.created_files;
    const chatTurn = Array.isArray((result as { chat_files?: unknown } | undefined)?.chat_files);
    const note = make("p", "turn-note", !chatTurn ? "No files changed"
      : Array.isArray(created) && created.length ? `Created ${created.length} file${created.length === 1 ? "" : "s"} · download above` : "Answered");
    if (usageText(msg.details)) note.title = usageText(msg.details);  // the numbers are there on hover, not in the way
    const spent = turnCostText(turnCost(liveEvents, messageSeq(msg) ?? undefined));
    if (spent) note.append(make("span", "turn-cost", spent));
    const seq = Number(msg.id.replace("terminal-", ""));
    if (selected && Number.isInteger(seq)) {
      const branch = make("button", "ghost small turn-branch");
      branch.type = "button";
      branch.append(icon("branch"), make("span", "", "Branch"));
      branch.title = "Start a new conversation with the history up to this point";
      branch.onclick = () => { if (selected) void forkTask(selected, isLatestTurn(msg) ? undefined : seq).catch(error => message(error instanceof Error ? error.message : "Fork failed", true)); };
      note.append(branch);
    }
    li.append(note);
    return li;
  }
  const card = make("div", `result-card result-${state}`);
  const head = make("div", "result-head");
  const badge = make("span", "result-icon");
  badge.append(icon(state === "completed" ? "check" : state === "cancelled" ? "stop" : state === "paused" ? "pause" : "alert"));
  const titles: Record<string, string> = { completed: "Candidate ready for review", failed: "Task failed", blocked: "Task blocked", cancelled: "Task cancelled", interrupted: "Task interrupted", paused: "Progress saved" };
  const direct = result?.direct === true;
  if (direct && state === "completed") titles.completed = result?.source_modified === true ? "Changed in your files" : "Done";
  head.append(badge, make("span", "result-title", titles[state] ?? `Task ${state}`));
  if (state === "completed" && result?.tests_verified === true) head.append(make("span", "verify-badge verified", "Tests passed"));
  card.append(head, make("p", "result-text", resultStatus(state, result)));
  const checked = verificationNote(state, result);
  if (checked) {
    const fold = make("details", "result-checks");
    fold.append(make("summary", "", "Checks"), make("p", "", checked));
    card.append(fold);
  }
  if (usageText(msg.details)) card.append(make("p", "result-usage", usageText(msg.details)));
  const spent = turnCostText(turnCost(liveEvents, messageSeq(msg) ?? undefined));
  if (spent) card.append(make("p", "result-usage turn-cost", spent));
  const actions = make("div", "result-actions");
  if (result && typeof result.diff === "string" && result.diff) {
    const open = make("button", "small");
    open.type = "button";
    open.append(icon("diff"), make("span", "", direct ? "Review changes" : "Review & apply"));
    open.onclick = () => openCanvas("changes");
    actions.append(open);
    if (!result.diff_truncated) actions.append(copyButton(() => review.diff, "Copy diff"));
  }
  if (direct && typeof result?.checkpoint === "string" && result.checkpoint && isLatestTurn(msg)) {
    // Local mode wrote the files already; Undo puts back what this turn changed.
    const undo = make("button", "small") as HTMLButtonElement;
    undo.type = "button";
    undo.append(icon("refresh"), make("span", "", "Undo changes"));
    undo.title = "Put back every file this turn changed, unless you changed it since";
    undo.onclick = async () => {
      if (!selected) return;
      undo.disabled = true;
      try {
        const done = await request<{ restored: string[]; conflicts: string[] }>(`/api/tasks/${encodeURIComponent(selected)}/undo`, "POST", {});
        message(done.conflicts.length ? `Restored ${done.restored.length} file(s); left ${done.conflicts.join(", ")} because you changed them since.`
          : `Restored ${done.restored.length} file(s).`, done.conflicts.length > 0);
        await observe(true);
      } catch (error) { undo.disabled = false; message(error instanceof Error ? error.message : "Undo failed", true); }
    };
    actions.append(undo);
  }
  const latest = isLatestTurn(msg);
  if (state !== "completed" && latest) {
    const exact = (taskRequest?.mode === "agent" || taskRequest?.mode === "chat") && isResumable(state);
    const resume = make("button", "small primary");
    resume.type = "button";
    resume.append(icon(exact ? "play" : "refresh"), make("span", "", exact ? "Resume" : "Continue"));
    resume.title = exact ? "Continue from the exact step where it stopped, with a fresh step budget" : "Send a follow-up asking Dikdik to finish";
    resume.onclick = () => { void (exact ? resumeTask() : sendMessage("Continue where you left off. Finish the original request.")); };
    actions.append(resume);
  }
  const seq = Number(msg.id.replace("terminal-", ""));
  if (selected && Number.isInteger(seq)) {
    const branch = make("button", "small ghost");
    branch.type = "button";
    branch.append(icon("branch"), make("span", "", "Branch from here"));
    branch.title = "Start a new conversation with the history and changes up to this point";
    branch.onclick = () => { if (selected) void forkTask(selected, latest ? undefined : seq).catch(error => message(error instanceof Error ? error.message : "Fork failed", true)); };
    actions.append(branch);
  }
  const evidence = make("details", "step");
  const summary = make("summary");
  const chevron = icon("chevron"); chevron.setAttribute("class", "i step-chevron");
  summary.append(make("span", "step-title", "Evidence"), chevron);
  evidence.append(summary, renderEvidenceCard(msg.details));
  card.append(actions, evidence);
  li.append(card);
  return li;
}
function assistantMessage(msg: ChatMessage, showHeader: boolean): HTMLLIElement {
  const li = make("li", `msg msg-assistant msg-${msg.kind}`);
  li.id = msg.id;
  if (showHeader) {
    const avatar = make("img", "avatar"); avatar.src = "/icon.svg"; avatar.alt = "";
    li.append(avatar);
  } else li.append(make("span", "avatar-gap"));
  const content = make("div");
  if (showHeader) {
    const label = make("div", "msg-label", "Dikdik");
    const time = make("time", "", clock(msg.time)); time.dateTime = new Date(msg.time * 1000).toISOString();
    label.append(time);
    content.append(label);
  }
  if (msg.kind === "plan") {
    const steps = Array.isArray(msg.details) ? msg.details : null;
    if (steps && steps.every(step => typeof step === "string")) {
      const prose = make("div", "prose");
      prose.append(make("p", "", "Here’s the plan:"));
      const list = make("ol", "plan");
      for (const step of steps) list.append(make("li", "", step));
      prose.append(list);
      content.append(prose);
    } else content.append(...evidenceBlocks(msg));
  } else if (msg.body) {
    const prose = richText(msg.body);
    addCitations(prose);
    content.append(prose);
    const tools = make("div", "msg-actions");
    tools.append(copyButton(() => msg.body ?? "", "Copy"));
    if (msg.kind === "agent_message") tools.append(branchButton(msg, "Start a new conversation that includes everything up to and including this reply"));
    content.append(tools);
  }
  li.append(content);
  return li;
}
/** Web sources in a reply become numbered chips: after inline links, in place of [n] markers, and in a Sources row. */
function addCitations(root: HTMLElement): void {
  const external = (a: HTMLAnchorElement) => /^https?:/i.test(a.getAttribute("href") ?? "") && !a.closest?.("pre, code");
  const links = [...(root.querySelectorAll?.<HTMLAnchorElement>("a[href]") ?? [])].filter(external);
  const lists = [...(root.querySelectorAll?.<HTMLOListElement>("ol") ?? [])].filter(list => list.children.length > 0
    && [...list.children].every(item => [...item.querySelectorAll<HTMLAnchorElement>("a[href]")].some(external)));
  const references = lists[lists.length - 1];
  const sources: { href: string; label: string }[] = [];
  const numberOf = (link: HTMLAnchorElement): number => {
    let index = sources.findIndex(source => source.href === link.href);
    if (index < 0) { sources.push({ href: link.href, label: (link.textContent ?? "").trim() }); index = sources.length - 1; }
    return index + 1;
  };
  if (references) for (const item of references.children) { const link = [...item.querySelectorAll<HTMLAnchorElement>("a[href]")].find(external); if (link) numberOf(link); }
  for (const link of links) if (!references?.contains(link)) link.after(citeChip(numberOf(link), sources));
  if (sources.length && typeof document.createTreeWalker === "function") {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) { const node = walker.currentNode as Text; if (!node.parentElement?.closest("a, pre, code, .cite-chip")) texts.push(node); }
    for (const node of texts) {
      const markers = citationMarkers(node.data).filter(marker => marker.index <= sources.length);
      if (!markers.length) continue;
      const parts: (Node | string)[] = [];
      let at = 0;
      for (const marker of markers) { parts.push(node.data.slice(at, marker.start), citeChip(marker.index, sources)); at = marker.end; }
      parts.push(node.data.slice(at));
      node.replaceWith(...parts);
    }
  }
  if (sources.length && !references) {
    const row = make("div", "cite-sources");
    row.append(make("span", "cite-sources-label", "Sources"));
    sources.forEach((_, index) => { const chip = citeChip(index + 1, sources); chip.append(make("span", "cite-host", sourceLabel(sources[index]!.href))); row.append(chip); });
    root.append(row);
  }
}
function citeChip(index: number, sources: { href: string; label: string }[]): HTMLAnchorElement {
  const source = sources[index - 1]!;
  const chip = make("a", "cite-chip", String(index)) as HTMLAnchorElement;
  chip.href = source.href; chip.target = "_blank"; chip.rel = "noopener noreferrer";
  chip.title = source.label && source.label !== source.href ? `${source.label} · ${sourceLabel(source.href)}` : source.href;
  chip.setAttribute("aria-label", `Source ${index}: ${chip.title}`);
  return chip;
}
/** The event number a chat message came from (its id ends in "-<seq>"). */
function messageSeq(msg: ChatMessage): number | null {
  const seq = Number(msg.id.slice(msg.id.lastIndexOf("-") + 1));
  return Number.isInteger(seq) && seq > 0 ? seq : null;
}
function branchButton(msg: ChatMessage, title: string): HTMLButtonElement {
  const control = make("button", "copy");
  control.type = "button";
  control.title = title;
  control.append(icon("branch"), make("span", "", "Branch"));
  control.onclick = () => {
    const seq = messageSeq(msg);
    if (!selected || seq === null) return;
    void branchFromMessage(selected, seq).catch(error => message(error instanceof Error ? error.message : "Branch failed", true));
  };
  return control;
}
/** Work counts the provider and agent reported for a turn; never an invented cost. */
function usageText(details: unknown): string {
  const agent = typeof details === "object" && details !== null ? (details as { agent?: Record<string, unknown> }).agent : undefined;
  if (!agent) return "";
  const count = (key: string) => typeof agent[key] === "number" ? agent[key] as number : 0;
  // An ACP agent reports its tool calls but not its model calls, so none are claimed.
  if (typeof agent.acp === "string") return `${agent.acp} via ACP · ${count("tool_calls")} tool call${count("tool_calls") === 1 ? "" : "s"}`;
  const parts = [`${count("model_calls")} model call${count("model_calls") === 1 ? "" : "s"}`, `${count("tool_calls")} tool call${count("tool_calls") === 1 ? "" : "s"}`];
  if (count("reported_usage_tokens")) parts.push(`${count("reported_usage_tokens").toLocaleString()} tokens reported`);
  const model = (details as { model?: { profile?: unknown; model?: unknown } }).model;
  const name = typeof model?.profile === "string" && model.profile ? model.profile : typeof model?.model === "string" ? model.model : "";
  if (name) parts.push(name);
  return parts.join(" · ");
}
function isLatestTurn(msg: ChatMessage): boolean {
  const last = [...liveEvents].reverse().find(event => isTerminal(event.kind));
  return !last || `terminal-${last.seq}` === msg.id;
}
function attachmentCard(msg: ChatMessage): HTMLLIElement {
  const li = make("li", "msg msg-user msg-attachments"); li.id = msg.id;
  const grid = make("div", "attachment-grid");
  for (const file of attachmentList(msg.details)) {
    if (file.type.startsWith("image/")) {
      const open = make("button", "attachment-open"); open.type = "button";
      open.setAttribute("aria-label", `Open ${file.name}`);
      const image = make("img", "attachment-image"); image.src = `/api/attachments/${file.id}`; image.alt = file.name; image.loading = "lazy"; image.title = file.name;
      open.append(image);
      open.onclick = () => openLightbox(image.src, file.name);
      grid.append(open);
    } else {
      const chip = make("button", "attachment-chip attachment-preview") as HTMLButtonElement; chip.type = "button";
      chip.title = `Preview ${file.name}`;
      chip.append(icon("file"), make("span", "", file.name));
      chip.onclick = () => { void openDocPreview(attachmentSource(file.id, file.name), previewDeps); };
      grid.append(chip);
    }
  }
  li.append(grid);
  return li;
}
/** A file the chat created (a report, a workbook, a dataset): download it, or show it in its folder. */
function createdFileCard(msg: ChatMessage): HTMLLIElement {
  const path = detailField(msg.details, "path"), bytes = Number((msg.details as Record<string, unknown> | undefined)?.bytes) || 0;
  const name = path.split("/").pop() || path;
  const task = selected ?? "";
  const li = make("li", "msg msg-file"); li.id = msg.id;
  const card = make("div", "file-card");
  const badge = make("span", `file-card-icon file-kind-${fileKind(name)}`); badge.append(icon(fileKind(name) === "sheet" ? "grid" : fileKind(name) === "image" ? "eye" : "file"));
  const meta = make("div", "file-card-meta");
  const title = make("button", "file-card-name") as HTMLButtonElement; title.type = "button";
  title.textContent = name; title.title = `Preview ${name}`;
  title.onclick = () => { void openDocPreview(chatFileSource(task, path), previewDeps); };
  meta.append(title, make("span", "file-card-sub", `${fileKindLabel(name)}${bytes ? ` · ${formatBytes(bytes)}` : ""}`));
  const actions = make("div", "file-card-actions");
  const preview = make("button", "small") as HTMLButtonElement; preview.type = "button";
  preview.append(icon("eye"), make("span", "", "Preview"));
  preview.onclick = () => { void openDocPreview(chatFileSource(task, path), previewDeps); };
  actions.append(preview);
  const download = make("a", "button small primary-soft") as HTMLAnchorElement;
  download.href = `/api/tasks/${encodeURIComponent(task)}/files/download?path=${encodeURIComponent(path)}`;
  download.setAttribute("download", name);
  download.append(icon("download"), make("span", "", "Download"));
  actions.append(download);
  const reveal = make("button", "ghost small") as HTMLButtonElement; reveal.type = "button";
  reveal.title = "Open the folder that holds this chat's files";
  reveal.append(icon("folder-open"), make("span", "", "Show in folder"));
  reveal.onclick = () => { void request(`/api/tasks/${encodeURIComponent(task)}/files/reveal`, "POST", {}).catch(error => message(error instanceof Error ? error.message : String(error), true)); };
  actions.append(reveal);
  card.append(badge, meta, actions);
  li.append(card);
  return li;
}
const previewDeps = { make, icon, api: <T,>(url: string) => api<T>(url), message };
function chatFileSource(task: string, path: string): PreviewSource {
  const base = `/api/tasks/${encodeURIComponent(task)}/files`, at = `path=${encodeURIComponent(path)}`;
  return {
    name: path.split("/").pop() || path, viewUrl: `${base}/view?${at}`, rawUrl: `${base}/raw?${at}`,
    mediaUrl: part => `${base}/media?${at}&part=${encodeURIComponent(part)}`, downloadUrl: `${base}/download?${at}`,
    openInApp: () => request(`${base}/open`, "POST", { path }).then(() => undefined),
  };
}
function attachmentSource(id: string, name: string): PreviewSource {
  const base = `/api/attachments/${encodeURIComponent(id)}`;
  return { name, viewUrl: `${base}/view`, rawUrl: `${base}/raw`, mediaUrl: part => `${base}/media?part=${encodeURIComponent(part)}`,
    downloadUrl: `${base}/download` };
}
function fileKind(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ["docx", "doc", "odt", "rtf", "pdf", "md", "txt"].includes(ext) ? "doc" : ["xlsx", "xls", "csv", "tsv", "ods"].includes(ext) ? "sheet"
    : ["png", "jpg", "jpeg", "gif", "svg", "webp"].includes(ext) ? "image" : "other";
}
function fileKindLabel(name: string): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  return ({ docx: "Word document", pdf: "PDF", xlsx: "Excel workbook", xls: "Excel 97-2003 workbook", ods: "OpenDocument spreadsheet", tsv: "TSV table", csv: "CSV table", md: "Markdown", txt: "Text", html: "Web page", json: "JSON", png: "Image", pptx: "PowerPoint" } as Record<string, string>)[ext] ?? `${ext.toUpperCase()} file`;
}
function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
/** The agent asked for a secret: typed here, sealed on the server, never shown to the model or kept in the chat. */
function secretCard(msg: ChatMessage): HTMLLIElement {
  const id = detailField(msg.details, "id"), name = detailField(msg.details, "name");
  const li = make("li", "msg msg-system msg-confirm"); li.id = msg.id;
  const card = make("form", "confirm-card secret-card");
  const head = make("div", "result-head");
  const badge = make("span", "result-icon"); badge.append(icon("key"));
  head.append(badge, make("span", "result-title", `The agent needs ${name || "a secret"}`));
  card.append(head);
  if (msg.body) card.append(make("p", "result-text", msg.body));
  const field = make("input"); field.type = "password"; field.autocomplete = "off"; field.placeholder = `Value for ${name}`;
  field.setAttribute("aria-label", `Value for ${name}`);
  card.append(field, make("p", "hint", "Saved encrypted under API keys as " + name + ". Commands in this run can read it; it is never sent to the model, and command output is redacted."));
  const actions = make("div", "result-actions");
  const save = make("button", "small primary", "Provide"); save.type = "submit";
  const decline = make("button", "small", "Decline"); decline.type = "button";
  actions.append(save, decline);
  card.append(actions);
  li.append(card);
  const answer = async (body: Record<string, unknown>) => {
    if (!selected) return;
    save.disabled = decline.disabled = field.disabled = true;
    try { await api(`/api/tasks/${encodeURIComponent(selected)}/secret`, { id, ...body }); field.value = ""; }
    catch (error) { save.disabled = decline.disabled = field.disabled = false; message(error instanceof Error ? error.message : "Could not send it", true); }
  };
  card.onsubmit = event => { event.preventDefault(); if (field.value.trim()) void answer({ value: field.value }); };
  decline.onclick = () => { void answer({ decline: true }); };
  const answered = liveEvents.some(event => event.kind === "secret_answered" && event.data?.id === id) || liveEvents.some(event => isTerminal(event.kind) && event.seq > (Number(msg.id.split("-").pop()) || 0));
  if (answered) { save.disabled = decline.disabled = field.disabled = true; field.placeholder = "Answered"; }
  else { secretCards.set(id, li); setTimeout(() => field.focus?.(), 0); }
  return li;
}
/** The assistant asked a clarifying question. A sensitive one (or one the user marks secret) is typed in a
 * masked field and sealed on the server: the model, the chat and the log only ever see $NAME. */
function questionCard(msg: ChatMessage): HTMLLIElement {
  const id = detailField(msg.details, "id"), name = detailField(msg.details, "name");
  const details = (msg.details ?? {}) as { choices?: string[]; sensitive?: boolean };
  const sensitive = details.sensitive === true, choices = Array.isArray(details.choices) ? details.choices : [];
  const li = make("li", "msg msg-system msg-confirm"); li.id = msg.id;
  const card = make("form", "confirm-card question-card");
  const head = make("div", "result-head");
  const badge = make("span", "result-icon"); badge.append(icon(sensitive ? "key" : "sparkle"));
  head.append(badge, make("span", "result-title", msg.title));
  card.append(head);
  if (msg.body) card.append(make("p", "result-text", msg.body));
  const controls: (HTMLInputElement | HTMLButtonElement)[] = [];
  const field = make("input"); field.type = sensitive ? "password" : "text"; field.autocomplete = "off";
  const secretBox = make("input"); secretBox.type = "checkbox";
  const answer = async (text: string, secret: boolean) => {
    if (!selected) return;
    for (const control of controls) control.disabled = true;
    try { await api(`/api/tasks/${encodeURIComponent(selected)}/question`, questionAnswer(id, text, secret, sensitive)); field.value = ""; }
    catch (error) { for (const control of controls) control.disabled = false; message(error instanceof Error ? error.message : "Could not send the answer", true); }
  };
  if (choices.length) {
    const row = make("div", "result-actions question-choices");
    for (const choice of choices) {
      const button = make("button", "small", choice); button.type = "button";
      button.onclick = () => { void answer(choice, false); };
      row.append(button); controls.push(button);
    }
    card.append(row);
  }
  field.placeholder = sensitive ? `Value for ${name || "the secret"}` : choices.length ? "Or type your own answer" : "Your answer";
  field.setAttribute("aria-label", sensitive ? `Value for ${name || "the secret"}` : "Your answer");
  card.append(field); controls.push(field);
  if (!sensitive) {
    const label = make("label", "hint question-secret");
    label.append(secretBox, document.createTextNode(" This answer is a password, token or key: seal it, never show it to the model"));
    card.append(label); controls.push(secretBox);
    secretBox.onchange = () => { field.type = secretBox.checked ? "password" : "text"; };
  }
  card.append(make("p", "hint", sensitive
    ? `Sealed under API keys as ${name || "a new key"}. The assistant only sees $${name || "NAME"}, never the value.`
    : "Keys and tokens pasted here are sealed automatically and replaced with a $NAME reference."));
  const actions = make("div", "result-actions");
  const send = make("button", "small primary", "Answer"); send.type = "submit";
  const skip = make("button", "small", "Skip"); skip.type = "button";
  actions.append(send, skip); controls.push(send, skip);
  card.append(actions);
  li.append(card);
  card.onsubmit = event => { event.preventDefault(); if (field.value.trim()) void answer(field.value, secretBox.checked); };
  skip.onclick = () => { void answer("", false); };
  if (openQuestions(liveEvents).includes(id)) { questionCards.set(id, li); setTimeout(() => field.focus?.(), 0); }
  else { for (const control of controls) control.disabled = true; field.placeholder = "Answered"; }
  return li;
}
/** safePageLink is imported from ./code-render — used in confirmationCard and chat widgets. */
function confirmationCard(msg: ChatMessage): HTMLLIElement {
  const d = (msg.details ?? {}) as { id?: string; tool?: string; risk?: string; reason?: string; arguments?: unknown };
  const li = make("li", "msg msg-system msg-confirm"); li.id = msg.id;
  const card = make("div", `confirm-card risk-${d.risk || "low"}`);
  const args = typeof d.arguments === "object" && d.arguments !== null ? d.arguments as Record<string, unknown> : {};
  const browserPage = d.tool === "browse_url" ? safePageLink(args.url) : null;
  const head = make("div", "result-head");
  const badge = make("span", "result-icon");
  badge.append(icon(browserPage ? "globe" : "shield"));
  const asking = d.tool === "browse_url" ? "opening a web page" : d.tool === "run_command" ? "running a command"
    : isCodeTool(d.tool ?? "") ? `running ${codeLanguage(d.tool ?? "", args).label} code` : d.tool || "this action";
  head.append(badge, make("span", "result-title", `Allow ${asking}?`), make("span", "verify-badge", d.risk === "high" ? "High risk" : d.risk === "medium" ? "Needs review" : "Low risk"));
  card.append(head);
  if (d.reason) card.append(make("p", "result-text", d.reason));
  if (browserPage) card.append(browserPage);  // a readable address, not raw JSON
  else if (typeof args.command === "string") card.append(codeBlock(args.command, "bash", { wrap: true }));
  else if (isCodeTool(d.tool ?? "") && typeof args.code === "string") {
    card.append(codeBlock(args.code, codeLanguage(d.tool ?? "", args).id, { wrap: true }));
    const rest = Object.fromEntries(Object.entries(args).filter(([key]) => key !== "code" && key !== "language"));
    if (Object.keys(rest).length) card.append(renderStructuredUI(rest, { title: "Options" }));
  }
  else card.append(renderStructuredUI(args, { title: "Arguments" }));
  const actions = make("div", "result-actions");
  const allow = make("button", "small primary", "Allow"); allow.type = "button"; allow.title = "Allow (Y, Enter or Ctrl+Enter)";
  const reject = make("button", "small", "Reject"); reject.type = "button"; reject.title = "Reject (N, Esc or Shift+Ctrl+Backspace)";
  const status = make("span", "confirm-status");
  // In local mode a command can be allowed for good in this project, like Claude Code's "don't ask again".
  const always = make("button", "small", "Always allow") as HTMLButtonElement; always.type = "button";
  always.title = "Allow this exact command now and from now on in this project";
  always.hidden = !(typeof args.command === "string" && taskRequest?.verification === "local");
  actions.append(allow, always, reject, status);
  card.append(actions);
  li.append(card);
  const id = d.id ?? "";
  const decide = async (accept: boolean, remember = false) => {
    if (!selected || allow.disabled) return;
    allow.disabled = reject.disabled = always.disabled = true;
    try { await api(`/api/tasks/${encodeURIComponent(selected)}/confirm`, { id, accept, remember }); status.textContent = accept ? (remember ? "Always allowed here" : "Allowed") : "Rejected"; }
    catch (error) { allow.disabled = reject.disabled = always.disabled = false; message(error instanceof Error ? error.message : "Could not send the decision", true); }
  };
  allow.onclick = () => { void decide(true); };
  always.onclick = () => { void decide(true, true); };
  reject.onclick = () => { void decide(false); };
  card.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey) return;  // the global shortcuts below handle these
    const key = event.key.toLowerCase();
    if (key === "y" || key === "enter") { event.preventDefault(); void decide(true); }
    else if (key === "n" || key === "escape") { event.preventDefault(); void decide(false); }
  });
  card.tabIndex = -1;
  if (openConfirmations(liveEvents).includes(id)) {
    confirmCards.set(id, li);
    confirmDecisions.set(id, accept => { void decide(accept); });
    if (!textarea("objective").value.trim()) setTimeout(() => allow.focus?.(), 0);
  } else {
    allow.disabled = reject.disabled = true;
    status.textContent = "Decided";
  }
  return li;
}

let rendered = new Set<string>();
let pendingCalls: { name: string; body: HTMLElement; callId?: string | undefined; seq: number }[] = [];
let toolTimingsNow = new Map<number, { status: "running" | "done" | "failed"; seconds: number | null }>();
let thinkingNow = new Map<number, number>();
let lastRole = "";
const QUIET_KINDS = new Set(["inspected", "skills", "model_routed", "agent_started", "agent_finished", "sandbox_secrets", "agent_thinking"]);
function quietStep(msg: ChatMessage): HTMLLIElement {
  const li = make("li", "msg msg-system msg-think");
  li.id = msg.id;
  li.dataset.quiet = "1";
  if (msg.kind === "agent_thinking" && msg.body) {
    li.className = "msg msg-system msg-think msg-thought";
    const seconds = thinkingNow.get(messageSeq(msg) ?? -1);
    if (seconds !== undefined) li.dataset.seconds = String(seconds);
    li.dataset.summary = thinkingSummary(msg.body);
    li.append(richText(msg.body));
  }
  return li;
}
/** Rewind: drop this message and everything after it, so the conversation can be rewritten. */
function rewindButton(msg: ChatMessage): HTMLButtonElement {
  const control = make("button", "copy rewind-action");
  control.type = "button";
  control.title = "Rewind here — removes this message and everything after it so you can write it differently. Your files are untouched.";
  control.append(icon("refresh"), make("span", "", "Rewind"));
  control.onclick = async () => {
    const task = selected, seq = messageSeq(msg);
    if (!task || seq === null) return;
    const yes = await confirmDialog("Rewind to before this message?",
      "This message and everything after it is removed from the conversation, so you can rewrite it. Your files are not changed.", "Rewind");
    if (!yes) return;
    try {
      await api(`/api/tasks/${encodeURIComponent(task)}/rewind`, { message_seq: seq });
      message("Rewound. The conversation now ends just before this message.");
      if (task === selected) await observe(true);
      void loadHistory().catch(() => undefined);
    } catch (error) { message(error instanceof Error ? error.message : "Rewind failed", true); }
  };
  return control;
}
function renderMessage(msg: ChatMessage): HTMLLIElement | null {
  if (QUIET_KINDS.has(msg.kind)) return quietStep(msg);
  if (msg.kind === "attachments") { lastRole = "user"; return attachmentCard(msg); }
  if (msg.kind === "file_created") { lastRole = "assistant"; return createdFileCard(msg); }
  if (msg.kind === "confirmation_requested") { lastRole = "system"; return confirmationCard(msg); }
  if (msg.kind === "secret_requested") { lastRole = "system"; return secretCard(msg); }
  if (msg.kind === "question_requested") { lastRole = "system"; return questionCard(msg); }
  if (msg.kind === "question_answered") {
    const card = questionCards.get(detailField(msg.details, "id"));
    if (card) { for (const control of card.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")) control.disabled = true; questionCards.delete(detailField(msg.details, "id")); }
  }
  if (msg.kind === "secret_answered") {
    const card = secretCards.get(detailField(msg.details, "id"));
    if (card) { for (const control of card.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")) control.disabled = true; secretCards.delete(detailField(msg.details, "id")); }
  }
  if (msg.kind === "confirmation_resolved") {
    const id = detailField(msg.details, "id"), card = confirmCards.get(id);
    if (card) {
      for (const control of card.querySelectorAll<HTMLButtonElement>("button")) control.disabled = true;
      const status = card.querySelector(".confirm-status");
      if (status) status.textContent = msg.title === "Approved" ? "Allowed" : "Rejected";
      confirmCards.delete(id);
      confirmDecisions.delete(id);
    }
  }
  if (msg.kind === 'plan_updated') {
    const li = make('li', 'msg msg-plan-preview'); li.id = msg.id;
    li.append(make('h4', '', 'PLAN.md'), richText((msg.body ?? '').slice(0, 800)));
    const actions = make('div', 'row');
    for (const label of ['Read more', 'View', 'Build']) {
      const control = make('button', 'small', label); control.type = 'button';
      control.onclick = () => { if (label === 'Build') { const plan = msg.details as { revision?: number; planner_id?: string } | undefined; void buildReviewedPlan(plan?.revision, plan?.planner_id); } else openCanvas('planner'); };
      actions.append(control);
    }
    li.append(actions); return li;
  }
  if (msg.kind === "browser_result") {
    const view = browserView([{ seq: 1, task_id: selected ?? "", time: msg.time, kind: msg.kind, data: (msg.details ?? {}) as Record<string, unknown> }]);
    const li = make("li", "msg msg-browser"); li.id = msg.id;
    li.append(make("p", "msg-label", view.screenshot ? view.title || "Browser capture" : `Browser: ${view.status || "unavailable"}`));
    if (view.screenshot) {
      const image = make("img", "browser-image"); image.src = view.screenshot; image.alt = `Screenshot of ${view.url}`; image.loading = "lazy";
      li.append(image, make("p", "browser-caption", view.url));
      const open = make("button", "small", "Open Browser tab"); open.type = "button"; open.onclick = () => openCanvas("browser"); li.append(open);
    } else li.append(make("p", "browser-status", view.error || "No screenshot was captured."));
    return li;
  }
  if (msg.role === "user") {
    const li = make("li", `msg msg-user msg-${msg.kind}`);
    li.id = msg.id;
    const bubble = make("div", "bubble", msg.body ?? "");
    const tools = make("div", "msg-actions user-actions");
    tools.append(copyButton(() => msg.body ?? "", "Copy"));
    if (msg.kind === "user_message") {
      tools.append(branchButton(msg, "Start a new conversation from just before this message, so you can write it differently"));
      tools.append(rewindButton(msg));
    }
    if (msg.kind === "user_message" && msg.title === "Queued") bubble.append(steerPill(steeringStatus(liveEvents).get(messageSeq(msg) ?? -1) ?? "pending"));
    li.append(bubble, tools);
    lastRole = "user";
    return li;
  }
  if (msg.role === "system" && msg.state) { lastRole = "system"; return resultCard(msg); }
  if (msg.kind === "agent_recovery" || msg.kind === "agent_context_compacted") { lastRole = "system"; return noticeRow(msg); }
  if (msg.role === "assistant" && (msg.body || msg.kind === "plan")) {
    const li = assistantMessage(msg, lastRole !== "assistant");
    lastRole = "assistant";
    return li;
  }
  // Pair a tool result with its call so each step reads as one action plus its output.
  if (msg.kind === "agent_tool_result") {
    const name = toolName(msg);
    const index = msg.callId ? pendingCalls.findIndex(call => call.callId === msg.callId) : pendingCalls.findIndex(call => call.name === name);
    const call = index >= 0 ? pendingCalls.splice(index, 1)[0] : undefined;
    if (call) {
      const step = call.body.parentElement;
      const timing = toolTimingsNow.get(call.seq);
      updateStepStatus(step, msg.state === "tool_failed" ? "failed" : "done", timing?.seconds ?? null);
      if (msg.body) {
        const label = step?.querySelector(".step-arg")?.textContent ?? "";
        call.body.append(renderOutputUI(msg.body, name, label));
        if (step) setClass(step, "step-static", false);
      }
      if (step && msg.state === "tool_failed") setClass(step, "step-failed", true);
      return null;
    }
  }
  const { li, body } = stepRow(msg);
  if (msg.kind === "agent_tool_call") pendingCalls.push({ name: toolName(msg), body, callId: msg.callId, seq: messageSeq(msg) ?? -1 });
  lastRole = "tool";
  return li;
}

function nearBottom(thread: HTMLElement): boolean {
  return !(thread.scrollHeight > 0) || thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
}
const EARLIER_LIMIT = 150;
function renderMessageStream(messages: ChatMessage[]): void {
  const stream = el("message-stream"), thread = el("thread");
  const stick = nearBottom(thread);
  toolTimingsNow = toolTimings(liveEvents);
  thinkingNow = thinkingDurations(liveEvents);
  if (messages.some(msg => !rendered.has(msg.id))) document.getElementById?.("live-thinking")?.remove?.();
  if (!rendered.size && !showAllMessages && messages.length > EARLIER_LIMIT) {
    // Long conversations open on their newest messages; older ones load on request.
    const hidden = messages.slice(0, messages.length - EARLIER_LIMIT);
    for (const msg of hidden) rendered.add(msg.id);
    const li = make("li", "msg show-earlier");
    const more = make("button", "ghost small", `Show ${hidden.length} earlier messages`); more.type = "button";
    more.onclick = () => { showAllMessages = true; rerenderConversation(); };
    li.append(more);
    stream.append(li);
  }
  for (const msg of messages) {
    if (rendered.has(msg.id)) continue;
    rendered.add(msg.id);
    const node = renderMessage(msg);
    if (node) {
      if (node.dataset.quiet === "1") quietToStream(stream, node);
      else addToStream(stream, node);
    }
  }
  for (const [seq, status] of steeringStatus(liveEvents)) {
    const pill = document.getElementById?.(`user-${seq}`)?.querySelector?.(".queued-pill");
    if (pill && (pill as HTMLElement).dataset.status !== status) pill.replaceWith(steerPill(status));
  }
  if (selectedState && isTerminal(selectedState)) {
    const stopped = [...stream.querySelectorAll?.(".step-status.step-running") ?? []];
    for (const node of stopped) node.replaceWith(make("span", "step-status step-failed step-stopped", "Stopped"));
    if (stopped.length) for (const group of stream.querySelectorAll?.<HTMLElement>(".step-group") ?? []) refreshStepGroup(stepGroup?.li === group ? stepGroup : null, group);
  }
  if (stick) thread.scrollTop = thread.scrollHeight;
}
/** What happened to a message typed while Dikdik was working, in words. */
function steerPill(status: "pending" | "applied" | "follow-up"): HTMLElement {
  const pill = make("span", `queued-pill steer-${status}`); pill.dataset.status = status;
  const text = status === "applied" ? "Read during the run" : status === "follow-up" ? "Sent after the run" : "Waiting · read at the next step";
  pill.append(icon(status === "applied" ? "check" : "clock"), make("span", "", text));
  pill.title = status === "pending" ? "Dikdik reads this at its next step without stopping. Messages with files or a goal wait for the run to finish." : "";
  return pill;
}
/** Quiet steps (thinking, routing, skills) collapse into one block: "Thought for 12s" and a one-line summary. */
function quietToStream(stream: HTMLElement, node: HTMLLIElement): void {
  let block = stream.querySelector<HTMLDetailsElement>(".think-block:last-child");
  if (!block) {
    block = make("details", "think-block") as HTMLDetailsElement;
    const summary = make("summary", "");
    const chevron = icon("chevron"); chevron.setAttribute("class", "i think-chevron");
    summary.append(icon("sparkle"), make("span", "think-title", "Getting ready"), make("span", "think-summary", ""), make("span", "think-count", ""), chevron);
    const process = make("ol", "think-process");
    block.append(summary, process);
    stream.append(block);
  }
  const process = block.querySelector(".think-process")!;
  process.append(node);
  const thoughts = [...process.querySelectorAll<HTMLElement>(".msg-thought")];
  const seconds = thoughts.reduce((total, item) => total + (Number(item.dataset.seconds) || 0), 0);
  const known = thoughts.some(item => item.dataset.seconds !== undefined);
  const title = block.querySelector(".think-title"), summary = block.querySelector(".think-summary"), count = block.querySelector(".think-count");
  if (title) title.textContent = thoughts.length ? thinkingLabel(known ? seconds : null) : "Getting ready";
  if (summary) summary.textContent = thoughts.length ? thoughts[thoughts.length - 1]!.dataset.summary ?? "" : "";
  const others = process.children.length - thoughts.length;
  if (count) count.textContent = thoughts.length ? "" : `${others} step${others === 1 ? "" : "s"}`;
  setClass(block, "has-thought", thoughts.length > 0);
  setClass(block, "think-empty", thoughts.length === 0);
  block.open = false;
}
/** Consecutive steps share one block; three or more fold into "N steps" once the agent moves on. */
function addToStream(stream: HTMLElement, node: HTMLLIElement): void {
  if (node.dataset.step !== "1") { closeStepGroup(); stream.append(node); return; }
  const readStep = groupable(node.dataset.verb ?? "");
  if (stepGroup && stepGroup.steps.length && stepGroup.steps.every(step => groupable(step.verb)) !== readStep) closeStepGroup();
  if (!stepGroup || stream.lastElementChild !== stepGroup.li) {
    closeStepGroup();
    const li = make("li", "msg step-group few"), details = make("details"), summary = make("summary"), list = make("ol", "step-list");
    details.open = true;
    summary.addEventListener("click", event => { if (li.className.includes("few")) event.preventDefault(); });
    details.append(summary, list);
    li.append(details);
    stream.append(li);
    stepGroup = { li, list, details, summary, count: 0, steps: [] };
  }
  stepGroup.list.append(node);
  stepGroup.count++;
  stepGroup.steps.push({ verb: node.dataset.verb ?? "", target: node.dataset.target ?? "" });
  refreshStepGroup(stepGroup);
  setClass(stepGroup.li, "few", stepGroup.count < 3);
}
/** A group's one-line summary says what happened ("Created 8 files, ran 2 commands") and whether any step is running or failed. */
function refreshStepGroup(group: typeof stepGroup, li?: HTMLElement): void {
  const root = group?.li ?? li;
  const summary = group?.summary ?? root?.querySelector?.("summary");
  if (!root || !summary) return;
  const steps = group?.steps ?? [...root.querySelectorAll<HTMLElement>(".step-list > li")].map(item => ({ verb: item.dataset.verb ?? "", target: item.dataset.target ?? "" }));
  const reads = steps.length > 0 && steps.every(step => groupable(step.verb));
  const named = steps.filter(step => step.verb);
  const title = named.length === steps.length ? groupTitle(steps) : `${steps.length} steps`;
  const runningSteps = root.querySelectorAll?.(".step-list .step-status.step-running").length ?? 0;
  const failedSteps = root.querySelectorAll?.(".step-list .step-status.step-failed:not(.step-stopped)").length ?? 0;
  const parts: Node[] = [icon("chevron"), make("span", "group-title", title)];
  if (runningSteps) { const state = make("span", "group-state group-running"); state.append(make("span", "step-spinner"), make("span", "", "Running")); parts.push(state); }
  else if (failedSteps) parts.push(make("span", "group-state group-failed", `${failedSteps} failed`));
  summary.replaceChildren(...parts);
  setClass(root, "reads", reads);
}
function closeStepGroup(): void {
  if (stepGroup && stepGroup.count >= 3) stepGroup.details.open = false;
  stepGroup = null;
}
function rerenderConversation(): void {
  rendered = new Set(); pendingCalls = []; lastRole = ""; stepGroup = null; confirmCards.clear(); confirmDecisions.clear(); secretCards.clear();
  el("message-stream").replaceChildren();
  renderMessageStream(eventsToChat(liveEvents, liveObjective));
}

// --- diff review canvas ---------------------------------------------------
const STATUS_LETTER: Record<FileStatus, string> = { added: "A", modified: "M", deleted: "D" };
let reviewRows: HTMLButtonElement[] = [], reviewAll: HTMLButtonElement | null = null;
/** Name first, folder after it (shortened in the middle), so a long path never hides which file it is. */
function reviewPathNodes(path: string, max = 44): HTMLElement {
  const { name, dir } = splitPath(path);
  const label = make("span", "review-path");
  label.append(make("span", "review-name", name));
  if (dir) label.append(make("span", "review-dir", shortenDir(dir, max)));
  return label;
}
function reviewCounts(diff: string): HTMLElement {
  const { added, removed } = diffStats(diff);
  const counts = make("span", "review-counts");
  if (added) counts.append(make("span", "review-add", `+${added.toLocaleString()}`));
  if (removed) counts.append(make("span", "review-del", `\u2212${removed.toLocaleString()}`));
  counts.setAttribute("aria-label", `${added} added, ${removed} removed`);
  return counts;
}
function reviewRow(file: ReviewedFile): HTMLButtonElement {
  const row = make("button", "review-file");
  row.type = "button"; row.dataset.path = file.path; row.dataset.status = file.status;
  row.setAttribute("role", "option"); row.setAttribute("aria-controls", "diff");
  row.title = `${fileStatusLabel(file.status)} · ${file.path}`;
  const letter = make("span", "review-status", STATUS_LETTER[file.status]);
  letter.setAttribute("aria-label", fileStatusLabel(file.status));
  row.append(letter, fileBadge(file.path), reviewPathNodes(file.path), reviewCounts(file.diff));
  row.onclick = () => { selectedFile = file.path; showReviewSelection(); };
  return row;
}
function visibleReviewRows(): HTMLButtonElement[] {
  return reviewRows.filter(row => !row.hidden);
}
/** Arrow keys and the header's previous/next buttons move through the visible files. */
function stepReviewFile(delta: number, focus = false): void {
  const rows = visibleReviewRows();
  if (!rows.length) return;
  const at = rows.findIndex(row => row.dataset.path === selectedFile);
  const next = rows[Math.max(0, Math.min(rows.length - 1, at < 0 ? 0 : at + delta))]!;
  selectedFile = next.dataset.path ?? null;
  showReviewSelection();
  if (focus) next.focus?.();
}
function showReviewSelection(): void {
  const file = review.files.find(item => item.path === selectedFile);
  const sel = el("selected-file");
  if (file) {
    const letter = make("span", `review-status review-${file.status}`, STATUS_LETTER[file.status]);
    letter.setAttribute("aria-label", fileStatusLabel(file.status));
    sel.replaceChildren(letter, reviewPathNodes(file.path, 60), reviewCounts(file.diff));
    sel.title = `${fileStatusLabel(file.status)} · ${file.path}`;
  } else {
    sel.textContent = review.files.length ? `All ${review.files.length} files` : "Combined diff";
    sel.title = "";
  }
  const content = file ? file.diff : review.diff;
  const diff = el("diff");
  if (renderedDiff !== content || (content && !diff.childNodes.length)) {
    const code = diffLines(file ? diffBody(content) : content);
    diff.replaceChildren(...(content ? code : []));
    diff.scrollTop = 0;
    renderedDiff = content;
    el("diff-split").replaceChildren();
    diffNewKey = "";
  }
  el("diff-mode").hidden = !content;
  for (const node of el("diff-mode").querySelectorAll<HTMLElement>("button")) node.setAttribute("aria-pressed", String(node.dataset.mode === diffMode));
  diff.hidden = !content || diffMode !== "diff";
  el("diff-split").hidden = !content || diffMode !== "split";
  el("diff-new").hidden = !content || diffMode !== "new";
  if (content && diffMode === "split" && !el("diff-split").childNodes.length) el("diff-split").replaceChildren(splitTable(content));
  if (content && diffMode === "new") void showNewVersion(file?.path ?? null, file?.status ?? "");
  sel.hidden = !content;
  el("copy-diff").hidden = !content || reviewShortened;
  const rows = visibleReviewRows(), at = rows.findIndex(row => row.dataset.path === selectedFile);
  const position = el("review-position");
  position.hidden = !file || review.files.length < 2;
  position.textContent = file ? `${review.files.indexOf(file) + 1} of ${review.files.length}` : "";
  (el("review-prev") as HTMLButtonElement).disabled = at <= 0;
  (el("review-next") as HTMLButtonElement).disabled = at < 0 || at >= rows.length - 1;
  el("review-prev").hidden = el("review-next").hidden = review.files.length < 2;
  if (reviewAll) { reviewAll.textContent = selectedFile === null ? "One at a time" : "View all"; reviewAll.setAttribute("aria-pressed", String(selectedFile === null)); }
  for (const row of reviewRows) {
    const current = row.dataset.path === selectedFile;
    row.setAttribute("aria-selected", String(current));
    if (current) row.scrollIntoView?.({ block: "nearest" });
  }
}

function renderReview(taskId: string, state: string, result: unknown): void {
  reviewDirect = !!(result && typeof result === "object" && (result as TaskResult).direct);
  reviewShortened = !!(result && typeof result === "object" && (result as TaskResult).diff_truncated);
  const diffNote = el("diff-read-note"); diffNote.hidden = !reviewShortened;
  if (reviewShortened) {
    const link = make("a", "", "Download full diff"); link.href = `/api/tasks/${encodeURIComponent(taskId)}/diff`; link.download = `dikdik-${taskId.slice(0, 8)}.patch`;
    diffNote.replaceChildren(document.createTextNode("Large change · this preview is shortened. "), link);
  }
  review = reviewDiff(result);
  const key = JSON.stringify([taskId, review.files.map(file => [file.path, file.status])]);
  if (key !== reviewKey) {
    if (reviewTask !== taskId || (selectedFile !== null && !review.files.some(file => file.path === selectedFile))) selectedFile = review.files[0]?.path ?? null;
    reviewTask = taskId; reviewKey = key;
    reviewRows = review.files.map(reviewRow); reviewAll = null;
    const head = make("div", "review-summary");
    const total = review.files.reduce((sum, file) => { const stats = diffStats(file.diff); return { added: sum.added + stats.added, removed: sum.removed + stats.removed }; }, { added: 0, removed: 0 });
    head.append(make("span", "review-total", `${review.files.length} file${review.files.length === 1 ? "" : "s"} changed`));
    const counts = make("span", "review-counts");
    if (total.added) counts.append(make("span", "review-add", `+${total.added.toLocaleString()}`));
    if (total.removed) counts.append(make("span", "review-del", `\u2212${total.removed.toLocaleString()}`));
    head.append(counts, make("span", "grow"));
    if (review.files.length > 1) {
      const all = make("button", "ghost small review-all", "View all");
      all.type = "button"; all.dataset.all = "true"; all.title = "Show every file's changes as one diff";
      all.onclick = () => { selectedFile = selectedFile === null ? review.files[0]?.path ?? null : null; showReviewSelection(); };
      head.append(all); reviewAll = all;
    }
    const list = make("div", "review-files");
    list.setAttribute("role", "listbox"); list.setAttribute("aria-label", "Changed files");
    list.append(...reviewRows);
    list.addEventListener("keydown", event => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      stepReviewFile(event.key === "ArrowDown" ? 1 : -1, true);
    });
    const parts: HTMLElement[] = [head];
    if (review.files.length > 8) {
      const filter = make("input", "review-filter") as HTMLInputElement;
      filter.type = "search"; filter.placeholder = "Filter files"; filter.setAttribute("aria-label", "Filter changed files");
      filter.addEventListener("input", () => {
        const query = filter.value.trim().toLowerCase();
        for (const row of reviewRows) row.hidden = !!query && !(row.dataset.path ?? "").toLowerCase().includes(query);
        showReviewSelection();
      });
      parts.push(filter);
    }
    parts.push(list);
    el("review-controls").replaceChildren(...(review.files.length ? parts : []));
    setClass(el("review-controls"), "review-many", review.files.length > 8);
  }
  (el("review-controls") as HTMLElement).hidden = !review.files.length;
  const note = el("review-note");
  note.textContent = !review.diff
    ? result ? "No candidate diff in this result." : isTerminal(state) ? "No candidate diff for this stopped task." : "No candidate diff yet."
    : review.metadata === "invalid" ? "Per-file details could not be validated. Showing the combined diff." : review.metadata === "legacy" ? "Per-file details unavailable. Showing the combined diff." : "";
  note.hidden = !note.textContent;
  showReviewSelection();
  const count = review.files.length || (review.diff ? 1 : 0);
  el("changes-count").textContent = count ? String(count) : "";
  el("canvas-count").textContent = review.files.length ? `${review.files.length} file${review.files.length === 1 ? "" : "s"}` : "";
  el("toggle-canvas").hidden = !review.diff;
  if (review.diff && canvasAutoOpened !== taskId && isTerminal(state)) {
    canvasAutoOpened = taskId;
    // Show the diff when the side panel is closed; never pull someone away from the tab they are watching.
    if (wide("(min-width: 1101px)") && el("canvas").hidden) openCanvas("changes");
  }
}

function setCanvas(open: boolean): void {
  el("canvas").hidden = !open;
  if (!open || canvasTab !== "browser") endBrowserStream();  // a hidden panel streams nothing
  setClass(el("workspace"), "canvas-open", open);  // narrow windows fold the sidebar to its rail
  el("toggle-canvas").setAttribute("aria-pressed", String(open && canvasTab === "changes"));
  syncPanelButtons();
}
/** The title bar's panel buttons show which panel is open. */
function syncPanelButtons(): void {
  const open = !el("canvas").hidden;
  for (const id of ["open-terminal", "open-browser", "open-files"]) {
    const node = el(id), panel = node.dataset?.panel ?? "";
    node.setAttribute("aria-pressed", String(open && (canvasTab === panel || panel === "files" && canvasTab === "git")));
  }
}

// --- canvas tabs: changes, files, git, usage ------------------------------
let canvasTab = "changes", projectFiles: string[] = [], openFile: string | null = null, fileVersion = "workspace";
let applyStep: "idle" | "confirm" | "busy" | "done" = "idle", lastApplied: string[] = [];
function openCanvas(tab: string): void {
  canvasTab = tab;
  const canvas = el("canvas");
  if (typeof canvas.querySelectorAll === "function") {
    for (const node of canvas.querySelectorAll<HTMLElement>(".canvas-tab")) node.setAttribute("aria-selected", String(node.dataset.tab === tab));
    for (const pane of canvas.querySelectorAll<HTMLElement>(".canvas-body")) pane.hidden = pane.dataset.pane !== tab;
  }
  setCanvas(true);
  syncPanelButtons();
  if (tab === "files") renderFileList();
  if (tab === "browser") void refreshLive();
  if (tab === "git") void loadGit();
  if (tab === "terminal") renderTerminal();
  if (tab === "browser") renderBrowser();
  if (tab === 'planner') { renderPlanner(); void loadPlans().catch(error => message(error instanceof Error ? error.message : 'Could not load plans', true)); if (selected) void loadPlan(selected); }
  if (tab === 'tasklist') renderChecklist();
  if (tab === "usage") renderUsage();
}
function changedPaths(): Set<string> { return new Set(review.files.map(file => file.path)); }
/** VS Code-style decoration per path: the turn's diff, else what the agent wrote while running. */
function fileStatuses(): Map<string, FileStatus> {
  const statuses = new Map<string, FileStatus>(liveChanges);
  for (const file of review.files) statuses.set(file.path, file.status);
  return statuses;
}
/** Record what a finished tool call wrote and refresh the Explorer and open file shortly after. */
function followAgentFiles(record: TaskEvent): void {
  const touched = toolFileChanges(record.kind, record.data);
  if (!touched.length) return;
  for (const { path, status } of touched) {
    liveChanges.set(path, liveChanges.get(path) === "added" || !projectFileSet.has(path) ? "added" : status);
    for (const folder of parentFolders(path)) expandedDirs.add(folder);
  }
  for (const { path } of touched) liveFilesPending.add(path);
  const latest = touched[touched.length - 1]!.path;
  if (liveFilesTimer !== null) return;
  const task = selected;
  liveFilesTimer = setTimeout(() => {
    liveFilesTimer = null;
    const pending = new Set(liveFilesPending); liveFilesPending.clear();
    void (async () => {
      await project().catch(() => undefined);
      if (task !== selected || canvasTab !== "files" || el("canvas").hidden) return;
      renderFileList();
      // Like an editor following the agent: reload the open file it changed, or open its latest file.
      // Auto and Ask write the project folder itself; only Classic keeps changes in a copy.
      const version = (path: string) => runMode() === "classic" && selected && !projectFileSet.has(path) ? "candidate" : "workspace";
      if (openFile && pending.has(openFile)) await showFile(openFile, version(openFile));
      else if (!openFile) await showFile(latest, version(latest));
    })();
  }, 250);
}

let terminalHistoryIndex = -1, terminalDraft = "", terminalSubmitting = false, terminalsRestored = false;
let terminalRenderer: TerminalRenderer | null = null, terminalCopyText = "", terminalRenderedTask: string | null = null;
let showingCommandProgress = false;
function renderCommandProgress(): void {
  if (selected && stoppingTasks.has(selected) && !isTerminal(selectedState)) {
    el('working-label').textContent = 'Stopping…';
    return;
  }
  const activity = selected ? commandActivity(liveEvents, Date.now() / 1000) : null;
  if (activity) {
    showingCommandProgress = true;
    el('working').hidden = false;
    el('working-label').textContent = activity;
  } else if (showingCommandProgress) {
    showingCommandProgress = false;
    el('working').hidden = !selected || isTerminal(selectedState);
    el('working-label').textContent = 'Working';
  }
}
function renderTerminal(): void {
  // Hidden panes need no transcript parsing or DOM work; opening the tab catches up.
  if (canvasTab !== "terminal" || el("canvas").hidden) return;
  const shown = shownTerminal(), key = terminalKey(shown), cleared = terminalCleared.get(key);
  const view = terminalTranscript(cleared ? shown.events.filter(event => event.seq > cleared.seq
    || event.kind === "terminal_command" && cleared.continuing.has(String(event.data.command_id))) : shown.events);
  renderTerminalTabs(shown);
  const terminal = el("terminal-view");
  const empty = el("terminal-empty");
  const screen = el("terminal-screen"), stick = nearBottom(screen);
  if (!terminalRenderer || terminalRenderedTask !== key) {
    terminal.replaceChildren(); terminalRenderer = new TerminalRenderer(terminal, command => `${terminalPath(command.cwd ?? "")} $ `); terminalRenderedTask = key;
  }
  terminalRenderer.render(view.commands);
  terminalCopyText = view.text;
  terminal.hidden = !view.commands.length;
  empty.hidden = !!view.commands.length;
  const running = runningTerminalCommands(shown.events).length > 0;
  el("terminal-project").textContent = projectName || "Project";
  input("terminal-cwd").value = terminalCwd(shown);
  el("terminal-prompt-path").textContent = terminalPath(terminalCwd(shown));
  el("terminal-runtime").textContent = "Local";
  const runtime = el("terminal-runtime").parentElement;  // commands always run on this computer
  if (runtime) runtime.hidden = true;
  el("terminal-state").textContent = running ? "Running" : "Ready";
  el("terminal-form").setAttribute("aria-busy", String(running || terminalSubmitting));
  button("terminal-stop").disabled = !running;
  button("terminal-run").disabled = running || terminalSubmitting;
  if (stick) screen.scrollTop = screen.scrollHeight;
}
/** The prompt's folder: the project name, then the working folder inside it. */
function terminalPath(cwd: string): string {
  return [projectName || "project", cwd].filter(Boolean).join("/");
}

/** Terminals the user opened. Each runs in its own session, kept beside the conversation:
 *  opening one never changes which conversation is shown. */
interface UserTerminal { session: ToolSession; number: number; cwd: string }
let userTerminals: UserTerminal[] = [];
/** "agent" is the open conversation's own commands; otherwise a user terminal's session id. */
let terminalActive = "agent", agentTerminalCwd = "";
/** Clearing hides what was printed so far; a command still running keeps printing. */
const terminalCleared = new Map<string, { seq: number; continuing: Set<string> }>();
interface ShownTerminal { user: UserTerminal | null; events: TaskEvent[] }
function agentHasTerminal(): boolean {
  return !!selected && liveEvents.some(event => event.kind === "terminal_command");
}
/** The chosen terminal while it exists; otherwise the conversation's commands, or the newest terminal. */
function shownTerminal(): ShownTerminal {
  const chosen = userTerminals.find(terminal => terminal.session.id === terminalActive);
  if (chosen) return { user: chosen, events: chosen.session.events };
  const newest = userTerminals[userTerminals.length - 1];
  if (newest && !(terminalActive === "agent" && agentHasTerminal())) return { user: newest, events: newest.session.events };
  return { user: null, events: selected ? liveEvents : [] };
}
function terminalKey(shown: ShownTerminal): string {
  return shown.user ? shown.user.session.id : `agent:${selected ?? ""}`;
}
function terminalCwd(shown: ShownTerminal): string {
  return shown.user ? shown.user.cwd : agentTerminalCwd;
}
function terminalsKey(): string { return `dikdik.terminals.${projectName || "project"}`; }
function saveTerminals(): void {
  storageSet(terminalsKey(), JSON.stringify(userTerminals.map(terminal => ({ id: terminal.session.id, number: terminal.number, cwd: terminal.cwd }))));
}
function toolSession(id: string, changed: (session: ToolSession) => void): ToolSession {
  return new ToolSession(id, async task => (await api<Task>(`/api/tasks/${encodeURIComponent(task)}`)).events as TaskEvent[], changed,
    () => !token, events => runningTerminalCommands(events).length > 0 || browserView(events).status === "running");
}
function addTerminal(id: string, number: number, cwd: string): UserTerminal {
  const terminal = { session: toolSession(id, () => terminalPaint.schedule()), number, cwd };
  userTerminals.push(terminal);
  return terminal;
}
/** Terminals opened earlier in this project come back with their output. */
async function restoreTerminals(): Promise<void> {
  let saved: { id?: unknown; number?: unknown; cwd?: unknown }[] = [];
  try { saved = JSON.parse(storageGet(terminalsKey()) ?? "[]"); } catch { saved = []; }
  if (!Array.isArray(saved) || userTerminals.length) return;
  for (const entry of saved) {
    if (typeof entry?.id === "string" && /^[0-9a-f]{32}$/.test(entry.id)) addTerminal(entry.id, typeof entry.number === "number" ? entry.number : userTerminals.length + 1, typeof entry.cwd === "string" ? entry.cwd : "");
  }
  const loaded = await Promise.all(userTerminals.map(terminal => terminal.session.load().then(() => true, () => false)));
  const gone = userTerminals.filter((_, index) => !loaded[index]);
  if (gone.length) { for (const terminal of gone) terminal.session.close(); userTerminals = userTerminals.filter(terminal => !gone.includes(terminal)); saveTerminals(); }
  for (const terminal of userTerminals) if (runningTerminalCommands(terminal.session.events).length) terminal.session.follow();
  renderTerminal();
}
async function newTerminal(cwd = ""): Promise<UserTerminal> {
  await ensureTrusted(true);
  const session = await api<{ id: string }>("/api/terminal/sessions", { approve_execution: true });
  const terminal = addTerminal(session.id, Math.max(0, ...userTerminals.map(item => item.number)) + 1, cwd);
  terminalActive = session.id; terminalHistoryIndex = -1;
  saveTerminals(); renderTerminal();
  return terminal;
}
async function closeTerminal(terminal: UserTerminal): Promise<void> {
  const running = runningTerminalCommands(terminal.session.events).filter(command => command.source === "manual");
  await Promise.all(running.map(command => api(`/api/tasks/${terminal.session.id}/bash/commands/${command.id}/stop`, {}).catch(() => undefined)));
  terminal.session.close();
  const index = userTerminals.indexOf(terminal);
  userTerminals = userTerminals.filter(item => item !== terminal);
  terminalCleared.delete(terminal.session.id);
  if (terminalActive === terminal.session.id) terminalActive = userTerminals[Math.max(0, index - 1)]?.session.id ?? "agent";
  saveTerminals(); renderTerminal();
}
function showTerminal(key: string): void {
  terminalActive = key; terminalHistoryIndex = -1;
  renderTerminal();
  input("terminal-command").focus();
}
/** One tab per terminal, as in VS Code's terminal list; "Agent" holds the conversation's commands. */
function renderTerminalTabs(shown: ShownTerminal): void {
  const agent = agentHasTerminal();
  const entries: { key: string; label: string; terminal: UserTerminal | null }[] = [];
  if (agent || !userTerminals.length) entries.push({ key: "agent", label: agent ? "Agent" : "Terminal", terminal: null });
  for (const terminal of userTerminals) entries.push({ key: terminal.session.id, label: userTerminals.length === 1 && !agent ? "Terminal" : `Terminal ${terminal.number}`, terminal });
  const active = shown.user ? shown.user.session.id : "agent";
  const signature = entries.map(entry => `${entry.key}:${entry.label}`).join("|") + `#${active}`;
  const tabs = el("terminal-tabs");
  if (tabs.dataset.signature === signature) return;
  tabs.dataset.signature = signature;
  tabs.replaceChildren(...entries.map(entry => {
    const item = make("div", "terminal-tab"); item.setAttribute("role", "presentation");
    item.dataset.active = String(entry.key === active);
    const name = make("button", "terminal-tab-name"); name.type = "button";
    name.setAttribute("role", "tab"); name.setAttribute("aria-selected", String(entry.key === active));
    name.append(icon("terminal"), make("span", "", entry.label));
    name.title = entry.terminal ? entry.label : agent ? "Commands run in this conversation" : "Terminal";
    name.onclick = () => showTerminal(entry.key);
    item.append(name);
    if (entry.terminal) {
      const close = make("button", "terminal-tab-close"); close.type = "button";
      close.setAttribute("aria-label", `Close ${entry.label}`); close.title = `Close ${entry.label}`;
      close.append(icon("x"));
      const terminal = entry.terminal;
      close.onclick = () => { void closeTerminal(terminal); };
      item.append(close);
    }
    return item;
  }));
}
/** A shell's own cd: each command starts a fresh shell, so the folder is kept here. */
function changeTerminalFolder(target: string): void {
  const shown = shownTerminal();
  const parts = target.startsWith("/") || target === "~" || !target ? [] : terminalCwd(shown).split("/").filter(Boolean);
  for (const part of target.replace(/\\/g, "/").split("/")) {
    if (!part || part === "." || part === "~") continue;
    if (part === "..") parts.pop(); else parts.push(part);
  }
  if (shown.user) { shown.user.cwd = parts.join("/"); saveTerminals(); } else agentTerminalCwd = parts.join("/");
  renderTerminal();
}

button("terminal-new").onclick = () => {
  void newTerminal().then(() => { if (el("canvas").hidden || canvasTab !== "terminal") openCanvas("terminal"); input("terminal-command").focus(); })
    .catch(error => message(error instanceof Error ? error.message : String(error), true));
};
button("terminal-copy").onclick = () => { terminalPaint.flush(); void copyText(terminalCopyText, button("terminal-copy")); };
button("terminal-clear").onclick = () => {
  const shown = shownTerminal();
  terminalCleared.set(terminalKey(shown), { seq: shown.events.reduce((max, event) => Math.max(max, event.seq ?? 0), 0),
    continuing: new Set(runningTerminalCommands(shown.events).map(command => command.id)) });
  renderTerminal();
};
async function stopTerminal(): Promise<void> {
  const shown = shownTerminal();
  if (shown.user) {
    const terminal = shown.user;
    try {
      await Promise.all(runningTerminalCommands(terminal.session.events).filter(command => command.source === "manual")
        .map(command => api(`/api/tasks/${terminal.session.id}/bash/commands/${command.id}/stop`, {})));
      terminal.session.follow();
    } catch (error) { message(error instanceof Error ? error.message : "Could not stop command", true); }
    return;
  }
  if (!selected) return;
  const task = selected;
  try {
    const running = runningTerminalCommands(liveEvents);
    if (running.some(command => command.source === "agent")) await api(`/api/tasks/${task}/cancel`, {});
    await Promise.all(running.filter(command => command.source === "manual")
      .map(command => api(`/api/tasks/${task}/bash/commands/${command.id}/stop`, {})));
    watching = true; await observe(true);
  } catch (error) { message(error instanceof Error ? error.message : "Could not stop command", true); }
}
button("terminal-stop").onclick = () => { void stopTerminal(); };
el("terminal-form").addEventListener("submit", async event => {
  event.preventDefault();
  const command = input("terminal-command").value.trim();
  if (!command || terminalSubmitting) return;
  const builtin = /^(cd|clear|cls)(?:\s+(.*))?$/i.exec(command);
  if (builtin) {
    input("terminal-command").value = ""; terminalHistoryIndex = -1;
    if (builtin[1]!.toLowerCase() === "cd") changeTerminalFolder((builtin[2] ?? "").trim().replace(/^["']|["']$/g, ""));
    else button("terminal-clear").click();
    return;
  }
  terminalSubmitting = true; renderTerminal();
  try {
    // A command typed in the Agent tab runs in the conversation when it may run commands;
    // everything else runs in the user's own terminal, opened on first use.
    const shown = shownTerminal(), cwd = terminalCwd(shown);
    const terminal = shown.user ?? (agentHasTerminal() && taskRequest?.approve_execution === true ? null : await newTerminal(cwd));
    const task = terminal ? terminal.session.id : selected!;
    await api(`/api/tasks/${task}/bash/start`, { command, cwd, timeout: 300 });
    input("terminal-command").value = ""; terminalHistoryIndex = -1;
    if (terminal) terminal.session.follow();
    else if (selected === task) { watching = true; await observe(true); }
  } catch (error) { message(error instanceof Error ? error.message : "Could not run command", true); }
  finally { terminalSubmitting = false; renderTerminal(); input("terminal-command").focus(); }
});
input("terminal-command").addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.ctrlKey && event.key.toLowerCase() === "c" && !input("terminal-command").value) { event.preventDefault(); void stopTerminal(); }
  if (event.ctrlKey && event.key.toLowerCase() === "l") { event.preventDefault(); button("terminal-clear").click(); }
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const history = terminalTranscript(shownTerminal().events).commands.map(command => command.command).reverse();
  if (!history.length) return;
  event.preventDefault();
  if (terminalHistoryIndex === -1) terminalDraft = input("terminal-command").value;
  terminalHistoryIndex = Math.max(-1, Math.min(history.length - 1, terminalHistoryIndex + (event.key === "ArrowUp" ? 1 : -1)));
  input("terminal-command").value = terminalHistoryIndex < 0 ? terminalDraft : history[terminalHistoryIndex] ?? "";
});
// Like a terminal: clicking anywhere in it types at the prompt, unless text is being selected.
el("terminal-screen").addEventListener("click", () => {
  if (!globalThis.getSelection?.()?.toString()) input("terminal-command").focus();
});

function usageValue(value: number | undefined): string {
  return value === undefined ? "Not reported" : value.toLocaleString();
}
function renderUsage(): void {
  const panel = el("usage-panel"), metrics = usageMetrics(liveEvents);
  if (!metrics.turns.length) {
    const empty = make("div", "canvas-empty usage-empty");
    const copy = make("div");
    copy.append(make("h3", "", "No metrics data available"),
      make("p", "muted", "Usage appears only when the configured provider reports it. Dikdik never estimates token cost."));
    empty.append(copy); panel.replaceChildren(empty); return;
  }
  const summary = make("section", "usage-card");
  summary.append(make("h3", "", "Task token usage"));
  const grid = make("dl", "usage-grid");
  for (const [label, value] of [["Input", metrics.task.inputTokens], ["Cache hit", metrics.task.cacheReadTokens],
    ["Cache write", metrics.task.cacheWriteTokens], ["Output", metrics.task.outputTokens], ["Total", metrics.task.totalTokens]] as const) {
    grid.append(make("dt", "", label), make("dd", "", usageValue(value)));
  }
  summary.append(grid);
  summary.append(make("p", "usage-cost", metrics.task.reportedCost === undefined
    ? "Provider cost not reported — no estimate shown."
    : `Provider-reported cost: ${metrics.task.reportedCost.toLocaleString(undefined, { maximumFractionDigits: 8 })}`));
  // Cost projection: average per turn and rough extrapolation.
  const projection = costProjection(metrics);
  if (projection && projection.turnsWithCost > 0 && projection.avgCostPerTurn > 0) {
    summary.append(make("p", "usage-projection",
      `Average ${projection.avgCostPerTurn.toLocaleString(undefined, { maximumFractionDigits: 8 })}/turn across ${projection.turnsWithCost} turn${projection.turnsWithCost === 1 ? "" : "s"}. ` +
      `So far: ${projection.totalCost.toLocaleString(undefined, { maximumFractionDigits: 8 })}.`));
  }

  const context = make("section", "usage-card");
  context.append(make("h3", "", "Context"));
  if (metrics.context) {
    const percent = Math.round(metrics.context.ratio * 100);
    context.append(make("p", "usage-context", `${percent}% used (${100 - percent}% left)`),
      make("p", "muted", `${Math.round(metrics.context.bytes / 1024).toLocaleString()} of ${Math.round(metrics.context.limit / 1024).toLocaleString()} KiB in Dikdik’s bounded context.`));
  } else context.append(make("p", "muted", "No current context measurement."));

  const turns = make("section", "usage-turns");
  turns.append(make("h3", "", "By turn"));
  for (const turn of metrics.turns) {
    const card = make("article", "usage-turn");
    card.append(make("h4", "", `Turn ${turn.turn}${turn.profile ? ` · ${turn.profile}` : ""}`),
      make("p", "muted", `${turn.calls} provider report${turn.calls === 1 ? "" : "s"}`));
    const values = make("dl", "usage-grid compact");
    for (const [label, value] of [["Input", turn.inputTokens], ["Cache hit", turn.cacheReadTokens], ["Cache write", turn.cacheWriteTokens], ["Output", turn.outputTokens], ["Total", turn.totalTokens]] as const) {
      values.append(make("dt", "", label), make("dd", "", usageValue(value)));
    }
    card.append(values);
    if (turn.reportedCost !== undefined) card.append(make("p", "usage-cost", `Provider-reported cost: ${turn.reportedCost.toLocaleString(undefined, { maximumFractionDigits: 8 })}`));
    turns.append(card);
  }
  const note = make("p", "usage-note", "Only provider-reported values are shown. Cache fields remain ‘Not reported’ when the provider omits them; costs are never inferred from token counts.");
  panel.replaceChildren(context, summary, turns, note);
}

let browserIndex: number | null = null;  // a page from this conversation's history; null follows the latest
let browserOpening: { task: string; url: string } | null = null, browserText = false;
let browserActionQueue: Promise<void> = Promise.resolve();
let browserScope = 0;
let browserViewportKey = "";
function browserViewport(): { width: number; height: number } | undefined {
  const box = el("browser-viewport").getBoundingClientRect?.();
  return box && box.width > 0 && box.height > 0 ? { width: Math.max(320, Math.min(1920, Math.floor(box.width))), height: Math.max(240, Math.min(1200, Math.floor(box.height))) } : undefined;
}
function syncBrowserViewport(): void {
  const task = browserTask();
  if (!task || browserIndex !== null || el("canvas").hidden || canvasTab !== "browser" || !browserView(browserEvents()).interactive) return;
  const size = browserViewport();
  if (!size) return;
  const key = `${task}:${size.width}:${size.height}`;
  if (key === browserViewportKey) return;
  browserViewportKey = key;
  void browserAction("resize", size);
}
// Observe the outer panel only: replacing the page image can change inner
// scrollbars and must never trigger an endless resize/screenshot cycle.
let browserResizeTimer: ReturnType<typeof setTimeout> | undefined;
if (typeof ResizeObserver === "function") new ResizeObserver(() => {
  if (browserResizeTimer !== undefined) clearTimeout(browserResizeTimer);
  browserResizeTimer = setTimeout(syncBrowserViewport, 150);
}).observe(el("canvas"));
let browserTypedText = "", browserTypeTimer: ReturnType<typeof setTimeout> | undefined;
function flushBrowserTyping(): void {
  if (browserTypeTimer !== undefined) clearTimeout(browserTypeTimer);
  browserTypeTimer = undefined;
  if (!browserTypedText) return;
  const text = browserTypedText; browserTypedText = "";
  void browserAction("type", { text });  // real key events, so the page's key handlers run
}
// While the panel streams the page live, the stream shows each change, so actions skip their
// screenshot and page text and return at once. A stream that fails falls back to screenshots.
let browserStreaming = false;
const browserLiveBroken = new Set<string>();
function endBrowserStream(): void {
  const mount = el("browser-snapshot");
  if (mount.dataset.live !== "1") return;
  mount.replaceChildren(); mount.dataset.screenshot = ""; mount.dataset.live = "";
  browserStreaming = false;
}
let browserHover: { x: number; y: number } | null = null;
function hoverInBrowser(x: number, y: number): void {
  const queued = browserHover !== null;
  browserHover = { x, y };
  if (queued) return;  // one hover waits at a time; it takes the newest position
  const task = browserTask(), browserEpoch = browserScope;
  if (!task) return;
  browserActionQueue = browserActionQueue.then(async () => {
    const point = browserHover; browserHover = null;
    if (!point || browserTask() !== task || browserEpoch !== browserScope || !browserStreaming) return;
    try { await api(`/api/tasks/${task}/browser/actions`, { action: "hover", arguments: { ...point, observe: "none" }, approve_browser: true, approve_execution: true }); }
    catch { /* a missed hover is harmless; the next movement sends another */ }
  });
}
function typeInBrowser(text: string): void {
  browserTypedText += text;
  if (browserTypeTimer !== undefined) clearTimeout(browserTypeTimer);
  browserTypeTimer = setTimeout(flushBrowserTyping, 80);
}
function browserAction(action: string, arguments_: Record<string, unknown>): Promise<void> {
  if (action !== "type") flushBrowserTyping();
  const task = browserTask(), browserEpoch = browserScope;
  if (!task) return Promise.resolve();
  browserActionQueue = browserActionQueue.then(async () => {
    if (browserTask() !== task || browserEpoch !== browserScope) return;
    try {
      el("browser-status").textContent = "Updating page…";
      const live = browserStreaming ? { observe: "none" } : {};
      const result = await api<{ status: string; error?: string }>(`/api/tasks/${task}/browser/actions`, { action, arguments: { ...arguments_, ...live }, approve_browser: true, approve_execution: true });
      if (result.status !== "passed") throw new Error(result.error || "Browser action failed");
      browserIndex = null; await refreshBrowser(task);
    } catch (error) { message(error instanceof Error ? error.message : "Browser action failed", true); }
  });
  return browserActionQueue;
}
/** A browser opened without a conversation keeps its own session, so browsing never
 *  switches the chat. With a conversation open, the page belongs to that conversation. */
let browserSession: ToolSession | null = null;
function browserTask(): string | null { return selected ?? browserSession?.id ?? null; }
function browserEvents(): TaskEvent[] { return selected ? liveEvents : browserSession?.events ?? []; }
async function followBrowser(task: string, work: Promise<unknown>): Promise<void> {
  if (task === selected) { watching = true; startStream(task); }
  else if (browserSession?.id === task) browserSession.follow();
  await work;
}
async function refreshBrowser(task: string): Promise<void> {
  if (task === selected) { watching = true; await observe(); }
  else if (browserSession?.id === task) await browserSession.load();
}
let browserDevice: "desktop" | "mobile" = "desktop";
/** The full-page capture for one size in one preview run, or -1. */
function previewCapture(pages: BrowserPage[], run: number, device: string): number {
  for (let i = pages.length - 1; i >= 0; i--) if (pages[i]!.run === run && pages[i]!.label === device) return i;
  return -1;
}
const browserAutoOpened = new Set<number>();
/** Like Claude Code's preview pane: when the agent starts showing a page, the Browser panel
 *  opens by itself. Only for something happening now, never when reopening an old conversation. */
function autoOpenBrowser(events: TaskEvent[]): void {
  const now = Date.now() / 1000;
  for (const event of events) {
    if (event.kind !== "browser_started" || browserAutoOpened.has(event.seq)) continue;
    browserAutoOpened.add(event.seq);
    if (now - event.time > 30) continue;
    browserIndex = null;
    if (event.data?.action === undefined) browserLiveBroken.delete(event.task_id);  // a new page may stream again
    if (el("canvas").hidden || canvasTab !== "browser") openCanvas("browser");
  }
}
function renderBrowser(): void {
  const latest = browserView(browserEvents()), pages = browserHistory(browserEvents());
  let index = browserIndex !== null && browserIndex < pages.length ? browserIndex : pages.length - 1;
  // Following the newest page: a preview shows its full-page capture at the chosen size.
  if (browserIndex === null && index >= 0 && pages[index]!.label) {
    const chosen = previewCapture(pages, pages[index]!.run, browserDevice);
    if (chosen >= 0) index = chosen;
  }
  const page = pages[index];
  const preview = !!page?.label;  // the preview's server has stopped: the capture is a picture, not a live page
  const view = { ...latest, ...(page && (browserIndex !== null || preview) ? { url: page.url, title: page.title, screenshot: page.screenshot, text: page.text } : {}),
                 ...(preview ? { interactive: false } : {}) };
  const busy = latest.status === "running" || browserOpening?.task === browserTask();
  const shown = view.url ? displayUrl(view.url) : "";
  el("browser-current-url").textContent = shown || "No page loaded";
  el("browser-title").textContent = busy ? "Loading…" : view.title || (preview ? "localhost" : view.url ? new URL(view.url).hostname : "New tab");
  const address = input("browser-url");
  if (document.activeElement !== address) address.value = browserOpening?.task === browserTask() ? browserOpening.url : shown;
  el("browser-lock").hidden = !view.url.startsWith("https:");
  el("browser-lock").title = "Secure connection";
  el("browser-progress").hidden = !busy;
  button("browser-back").disabled = busy || !view.screenshot || !view.interactive && !(index > 0);
  button("browser-forward").disabled = busy || !view.screenshot || !view.interactive && !(index >= 0 && index < pages.length - 1);
  button("browser-reload").disabled = !view.url || busy || preview;
  button("browser-reload").hidden = busy;
  button("browser-stop").hidden = !busy;
  const link = el("browser-external") as HTMLAnchorElement;
  link.hidden = !view.url || preview; link.href = view.url && !preview ? view.url : "#";
  button("browser-external-empty").hidden = !!view.url;
  const sizes = page?.label ? [previewCapture(pages, page.run, "desktop"), previewCapture(pages, page.run, "mobile")] : [-1, -1];
  el("browser-device").hidden = !(preview && sizes[0]! >= 0 && sizes[1]! >= 0);
  for (const option of el("browser-device").querySelectorAll<HTMLButtonElement>("button")) {
    option.setAttribute("aria-pressed", String(!!page?.label && page.label.startsWith(option.dataset.device ?? "")));
  }
  el("browser-empty").hidden = !!view.screenshot;
  const mount = el("browser-snapshot"); mount.hidden = !view.screenshot || browserText;
  // Following a live page in a visible panel: stream it (frames arrive as the page changes).
  const task = browserTask();
  const streaming = !!task && !!view.screenshot && view.interactive && browserIndex === null && !preview && !browserText
    && !browserLiveBroken.has(task) && !el("canvas").hidden && canvasTab === "browser";
  browserStreaming = streaming;
  const source = streaming ? `/api/tasks/${task}/browser/live?scope=${browserScope}` : view.screenshot;
  if (mount.dataset.screenshot !== source) {
    const restoreFocus = document.activeElement?.classList?.contains("browser-image");
    mount.dataset.screenshot = source; mount.dataset.live = streaming ? "1" : "";
    mount.replaceChildren();
    if (source) {
      const image = make("img", "browser-image"); image.src = source; image.alt = view.title || `Page at ${shown}`;
      image.draggable = false;
      image.tabIndex = view.interactive ? 0 : -1;
      if (view.interactive) {
        image.setAttribute("aria-label", streaming ? "Web page, live. Click to interact, then type." : "Web page. Click to interact, then type.");
        const point = (event: MouseEvent): { x: number; y: number } => {
          const box = image.getBoundingClientRect();
          return { x: Math.min(image.naturalWidth - 1, Math.max(0, (event.clientX - box.left) * image.naturalWidth / box.width)),
                   y: Math.min(image.naturalHeight - 1, Math.max(0, (event.clientY - box.top) * image.naturalHeight / box.height)) };
        };
        // Each press goes over as it happened: a double-click's second press carries detail 2,
        // so the page gets click, click and dblclick, as from a mouse.
        image.addEventListener("click", event => {
          if (browserIndex !== null) return;
          image.focus();
          void browserAction("click", { ...point(event), ...(event.detail > 1 ? { detail: Math.min(3, event.detail) } : {}) });
        });
        image.addEventListener("contextmenu", event => {
          if (browserIndex !== null) return;
          event.preventDefault(); image.focus();
          void browserAction("click", { ...point(event), button: "right" });
        });
        image.addEventListener("mousemove", event => { if (browserStreaming && browserIndex === null) hoverInBrowser(point(event).x, point(event).y); });
        image.addEventListener("keydown", event => {
          if (event.ctrlKey || event.metaKey) {
            // Paste arrives as a paste event; other shortcuts (select all, copy, undo) go to the page.
            if (event.key.length === 1 && event.key.toLowerCase() !== "v") { event.preventDefault(); void browserAction("press", { key: `ControlOrMeta+${event.key.toLowerCase() === "a" ? "A" : event.key.toLowerCase()}` }); }
            return;
          }
          if (event.key.length === 1 && !event.altKey) { event.preventDefault(); typeInBrowser(event.key); }
          else if (["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", "F5"].includes(event.key)) {
            event.preventDefault();
            void browserAction("press", { key: `${event.shiftKey ? "Shift+" : ""}${event.altKey ? "Alt+" : ""}${event.key}` });
          }
        });
        image.addEventListener("paste", event => {
          event.preventDefault(); flushBrowserTyping();
          const text = event.clipboardData?.getData("text/plain") ?? "";
          if (text) void browserAction("type", { text: text.slice(0, 8000), insert: true });
        });
        image.addEventListener("wheel", event => { event.preventDefault(); void browserAction("scroll", { x: Math.max(-3000, Math.min(3000, event.deltaX)), y: Math.max(-3000, Math.min(3000, event.deltaY)) }); }, { passive: false });
      }
      image.addEventListener("error", () => {
        if (streaming && task) { browserLiveBroken.add(task); renderBrowser(); return; }  // no live page: show the capture
        el("browser-status").textContent = "This page image is no longer available. Open the address again."; setClass(el("browser-footer"), "is-quiet", false);
      });
      mount.append(image);
      if (restoreFocus) image.focus();
    }
  }
  const failed = !!latest.error && !busy;
  el("browser-status").textContent = busy ? "Loading…" : failed ? latest.error : view.screenshot ? view.title || shown : "";
  setClass(el("browser-status"), "browser-error", failed);
  setClass(el("browser-footer"), "is-quiet", !failed);
  button("browser-open").disabled = busy;
  button("browser-stop").disabled = !busy;
  const history = select("browser-history"), signature = pages.map(p => p.screenshot).join(",");
  if (history.dataset.pages !== signature) {
    history.dataset.pages = signature;
    history.replaceChildren(...(pages.length ? pages.map((p, i) => {
      const name = p.title || (p.label ? "localhost" : new URL(p.url).hostname);
      const option = make("option", "", p.label ? `${name} · ${p.label}` : name); option.value = String(i); return option;
    }) : [make("option", "", "No pages yet")]));
  }
  history.value = String(index); history.disabled = !pages.length;
  button("browser-text-toggle").disabled = !view.screenshot;
  button("browser-text-toggle").setAttribute("aria-pressed", String(browserText));
  button("browser-text-toggle").textContent = browserText ? "Show page" : "Show page text";
  el("browser-page-text").hidden = !browserText || !view.screenshot;
  el("browser-page-text").textContent = view.text || "No readable text was captured from this page.";
  // The project's dev server is still running after a preview: show the real page, live, as an
  // editor's preview pane does. Captures remain in History; a public page the agent opened wins.
  const newest = pages[pages.length - 1];
  const live = !!liveServer?.running && browserIndex === null && !busy && !browserText && (!newest || !!newest.label);
  const frame = el("browser-live") as HTMLIFrameElement;
  frame.hidden = !live;
  setClass(el("browser-viewport"), "is-live", live);
  setClass(el("browser-viewport"), "is-mobile", live && browserDevice === "mobile");
  button("browser-live-stop").hidden = !liveServer?.running;
  if (!live) { if (frame.dataset.url) { frame.dataset.url = ""; frame.src = "about:blank"; } return; }
  const url = liveUrl();
  if (frame.dataset.url !== url) { frame.dataset.url = url; frame.src = url; }
  el("browser-empty").hidden = true; mount.hidden = true;
  if (document.activeElement !== address) address.value = liveAddress();
  el("browser-current-url").textContent = url;
  el("browser-title").textContent = "Your app · live";
  el("browser-lock").hidden = true;
  link.hidden = false; link.href = url; link.title = "Open in your browser";
  button("browser-external-empty").hidden = true;
  button("browser-reload").disabled = false; button("browser-reload").hidden = false;
  button("browser-back").disabled = true; button("browser-forward").disabled = true;
  el("browser-device").hidden = false;
  for (const option of el("browser-device").querySelectorAll<HTMLButtonElement>("button")) option.setAttribute("aria-pressed", String(option.dataset.device === browserDevice));
  el("browser-status").textContent = `Running ${(liveServer?.command ?? "the dev server").replace("{port}", String(liveServer?.port))} · edits reload here`;
  setClass(el("browser-status"), "browser-error", false);
}
// --- live preview: the project's running dev server ------------------------------------------
let liveServer: { running: boolean; port?: number; path?: string; command?: string } | null = null, livePath = "";
// The page and the app use different host names, so the app never receives Dikdik's sign-in
// cookie (cookies are shared across ports of one host, not across host names).
const liveHost = (): string => globalThis.location?.hostname === "localhost" ? "127.0.0.1" : "localhost";
const liveUrl = (): string => `http://${liveHost()}:${liveServer?.port}${livePath || liveServer?.path || "/"}`;
const liveAddress = (): string => { const path = livePath || liveServer?.path || "/"; return `localhost:${liveServer?.port}${path === "/" ? "" : path}`; };
async function refreshLive(): Promise<void> {
  try { liveServer = await api<NonNullable<typeof liveServer>>("/api/preview/live"); }
  catch { liveServer = null; }
  if (!liveServer?.running) livePath = "";
  renderBrowser();
}
/** An address on the running app ("/about", "localhost:5173/about"): the path to show, else null. */
function livePathOf(value: string): string | null {
  if (!liveServer?.running) return null;
  if (value.startsWith("/")) return value;
  const match = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)(\/.*)?$/i.exec(value);
  return match && Number(match[1]) === liveServer.port ? match[2] || "/" : null;
}
button("browser-live-stop").addEventListener("click", () => {
  void request<NonNullable<typeof liveServer>>("/api/preview/live/stop", "POST", {})
    .then(status => { liveServer = status; livePath = ""; renderBrowser(); message("Stopped the preview server."); })
    .catch(error => message(error instanceof Error ? error.message : "Could not stop the server", true));
});
select("browser-history").addEventListener("change", () => { browserIndex = Number(select("browser-history").value); renderBrowser(); });
select("browser-zoom").addEventListener("change", () => {
  const zoom = select("browser-zoom").value, mount = el("browser-snapshot");
  mount.style.width = zoom === "fit" ? "100%" : `${1440 * Number(zoom) / 100}px`;
  mount.style.flexShrink = "0";
});
button("browser-text-toggle").onclick = () => { browserText = !browserText; renderBrowser(); };
// The More menu closes like any menu: on a click elsewhere or Escape.
document.addEventListener?.("click", event => {
  const menu = document.querySelector?.<HTMLDetailsElement>(".browser-menu");
  if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
});
document.addEventListener?.("keydown", event => {
  const menu = document.querySelector?.<HTMLDetailsElement>(".browser-menu");
  if (event.key === "Escape" && menu?.open) { menu.open = false; menu.querySelector("summary")?.focus(); }
});
for (const option of el("browser-device").querySelectorAll<HTMLButtonElement>("button")) option.addEventListener("click", () => {
  browserDevice = option.dataset.device === "mobile" ? "mobile" : "desktop";
  const pages = browserHistory(browserEvents()), current = browserIndex !== null ? pages[browserIndex] : undefined;
  if (current?.label) { const match = previewCapture(pages, current.run, browserDevice); if (match >= 0) browserIndex = match; }
  renderBrowser();
});
button("browser-example").onclick = () => { void openPage("https://example.com/"); };
el("browser-viewport").addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.ctrlKey && event.key.toLowerCase() === "l") { event.preventDefault(); input("browser-url").focus(); input("browser-url").select(); }
});

async function loadPlan(task: string): Promise<void> {
  const epoch = viewEpoch;
  const plan = parsePlan(await api(`/api/tasks/${encodeURIComponent(task)}/planner`));
  if (task !== selected || epoch !== viewEpoch) return;
  currentPlan = plan; renderPlanner();
}
/** Every plan in the project, opened and built here without leaving the conversation on screen. */
let plans: PlanSummary[] = [], plansLoaded = false, plansTimer: ReturnType<typeof setTimeout> | undefined;
const plansOpen = new Set<string>();
let planBusy = "";
async function loadPlans(): Promise<void> {
  if (plansTimer !== undefined) { clearTimeout(plansTimer); plansTimer = undefined; }
  plans = parsePlans(await api('/api/plans'));
  plansLoaded = true;
  renderPlanner();
  // While a plan is being written or built, keep the list current.
  if (plans.some(plan => planStatus(plan).kind === 'running') && canvasTab === 'planner' && !el('canvas').hidden) {
    plansTimer = setTimeout(() => { void loadPlans().catch(() => undefined); }, 2000);
  }
}
function renderPlanner(): void {
  if (canvasTab !== 'planner' || el('canvas').hidden) return;
  const list = el('planner-list');
  el('planner-empty').hidden = plans.length > 0 || !plansLoaded || !el('planner-form').hidden;
  list.hidden = !plans.length;
  el('planner-count').textContent = plans.length ? String(plans.length) : '';
  // The plan of the conversation on screen opens by itself.
  const own = plans.find(plan => plan.task_id === selected || plan.planner_id === selected);
  if (own && !list.dataset.opened?.split(',').includes(own.task_id)) { plansOpen.add(own.task_id); list.dataset.opened = [list.dataset.opened ?? '', own.task_id].join(','); }
  list.replaceChildren(...plans.map(plan => {
    const status = planStatus(plan), open = plansOpen.has(plan.task_id), title = planTitle(plan);
    const item = make('li', 'plan-item');
    const row = make('button', 'plan-row'); row.type = 'button';
    row.setAttribute('aria-expanded', String(open));
    const badge = make('span', 'plan-status', status.label); badge.dataset.kind = status.kind;
    const meta = [plan.revision ? `Revision ${plan.revision}` : '', plan.updated ? when(plan.updated) : '', plan === own ? 'This conversation' : ''].filter(Boolean).join(' · ');
    row.append(icon('chevron'), make('span', 'plan-title', title), badge, make('span', 'plan-meta', meta));
    row.title = title;
    row.onclick = () => { if (plansOpen.has(plan.task_id)) plansOpen.delete(plan.task_id); else plansOpen.add(plan.task_id); renderPlanner(); };
    item.append(row);
    if (!open) return item;
    const body = make('div', 'plan-body');
    if (plan.content) { const content = richText(plan.content); content.classList.add('plan-content'); body.append(content); }
    else body.append(make('p', 'plan-waiting', status.kind === 'running' ? 'The planner is reading the project. The plan appears here when it is written.'
      : status.kind === 'failed' ? 'The planner stopped before writing a plan. Open its conversation to see why.' : 'No plan has been written yet.'));
    const actions = make('div', 'plan-actions');
    const action = (label: string, className: string, run: () => void | Promise<void>, disabled = false) => {
      const control = make('button', `small ${className}`, label); control.type = 'button'; control.disabled = disabled || !!planBusy;
      control.onclick = () => { void run(); };
      actions.append(control);
    };
    if (status.kind === 'ready') action(planBusy === plan.task_id ? 'Starting build…' : 'Build', 'primary', () => buildPlan(plan));
    action('Discuss plan', 'ghost', () => openConversation(plan.planner_id));
    if (plan.built_revision) action('Open build', 'ghost', () => openConversation(plan.task_id));
    body.append(actions);
    item.append(body);
    return item;
  }));
}
async function openConversation(task: string): Promise<void> {
  if (task === selected) return;
  selectTask(task); await loadHistory();
}
async function createPlan(objective: string): Promise<void> {
  const request = buildTaskRequest({ objective, mode: 'plan', verification: 'syntax', approveExecution: false, approveExternal: input('external').checked,
    edits: '[]', modelProfile: modelOverride?.id, agentProfile: (el('agent-profile') as HTMLSelectElement).value ?? '' });
  const created = await api<{ id: string }>('/api/tasks', request);
  await loadPlans();
  const plan = plans.find(item => item.planner_id === created.id);
  if (plan) { plansOpen.add(plan.task_id); renderPlanner(); }
  el('planner-note').textContent = 'Planning started.';
  void loadHistory().catch(() => undefined);
}
/** Build hands the reviewed revision to the code agent in the plan's own conversation. */
async function buildPlan(plan: PlanSummary): Promise<void> {
  if (planBusy) return;
  planBusy = plan.task_id; renderPlanner();
  try {
    const request = composerRequest('Execute the plan based on the PLAN.md file.', undefined, 'agent');
    await api(`/api/tasks/${plan.task_id}/planner/build`, { ...request, confirm: true, revision: plan.revision, planner_id: plan.planner_id });
    // From the plan's own chat, the build is the next step there; elsewhere the chat stays put.
    if (selected === plan.planner_id) await openConversation(plan.task_id);
    el('planner-note').textContent = `Building “${planTitle(plan)}”.`;
    message(`Building “${planTitle(plan)}”. Open build to follow it.`);
  } catch (error) { message(error instanceof Error ? error.message : 'Could not build this plan', true); }
  finally { planBusy = ''; await loadPlans().catch(() => renderPlanner()); }
}
function showPlanForm(show: boolean): void {
  el('planner-form').hidden = !show;
  button('planner-create').hidden = show;
  renderPlanner();
  if (show) textarea('planner-objective').focus();
}
el('planner-create').addEventListener('click', () => showPlanForm(true));
el('planner-cancel').addEventListener('click', () => { textarea('planner-objective').value = ''; showPlanForm(false); });
el('planner-form').addEventListener('submit', async event => {
  event.preventDefault();
  const objective = textarea('planner-objective').value.trim();
  if (!objective || button('planner-submit').disabled) return;
  button('planner-submit').disabled = true;
  try { await createPlan(objective); textarea('planner-objective').value = ''; showPlanForm(false); }
  catch (error) { message(error instanceof Error ? error.message : 'Could not start planning', true); }
  finally { button('planner-submit').disabled = false; }
});
textarea('planner-objective').addEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); el('planner-form').dispatchEvent(new Event('submit', { cancelable: true })); }
  if (event.key === 'Escape') button('planner-cancel').click();
});
function renderChecklist(): void {
  const view = taskChecklist(liveEvents), list = el('task-checklist');
  const done = view.tasks.filter(task => task.status === 'done').length;
  el('checklist-count').textContent = view.tasks.length ? `${done} of ${view.tasks.length} done` : '';
  el('checklist-progress').hidden = !view.tasks.length;
  el('checklist-bar').setAttribute('style', `width: ${view.tasks.length ? Math.round(done / view.tasks.length * 100) : 0}%`);
  el('checklist-empty').hidden = view.tasks.length > 0;
  el('checklist-empty-text').textContent = selected
    ? 'When the agent works through a multi-step task, its steps and progress show here.'
    : 'Open a conversation to see the steps its agent is working through.';
  const labels = { todo: 'To do', in_progress: 'In progress', done: 'Done' };
  list.replaceChildren(...view.tasks.map(task => {
    const row = make('li', 'checklist-step'); row.dataset.status = task.status;
    const marker = make('span', 'checklist-icon'); marker.setAttribute('aria-hidden', 'true');
    row.append(marker, make('span', 'checklist-title', task.title), make('span', 'sr-only', ` (${labels[task.status]})`));
    return row;
  }));
}

async function enterPlanning(): Promise<void> {
  if (!selected) { select('mode').value = 'plan'; syncMode(); syncComposer(); textarea('objective').focus(); return; }
  if (!isTerminal(selectedState)) throw new Error('Wait for the current turn before planning.');
  const plan = parsePlan(await api(`/api/tasks/${selected}/planner`, {}));
  if (!plan?.planner_id) throw new Error('Planner initialization failed.');
  select('mode').value = 'plan'; syncMode(); selectTask(plan.planner_id);
  await loadHistory(); await observe();
  message('Planning agent initialized');
}
async function enterCode(): Promise<void> {
  const target = parentTask || currentPlan?.task_id;
  select('mode').value = 'agent'; syncMode();
  if (target && target !== selected) { selectTask(target); await loadHistory(); await observe(); }
  syncComposer();
}
async function buildReviewedPlan(expectedRevision?: number, expectedPlanner?: string): Promise<void> {
  if (!selected || !currentPlan?.content) return message('There is no plan to build.', true);
  if (expectedRevision !== undefined && expectedRevision !== currentPlan.revision) return message('The plan changed. Review its latest revision in the Planner tab.', true);
  if (expectedPlanner !== undefined && expectedPlanner !== currentPlan.planner_id) return message('The planner changed. Review the current plan in the Planner tab.', true);
  try {
    const task = selected, revision = currentPlan.revision, planner_id = currentPlan.planner_id;
    select('mode').value = 'agent'; syncMode();
    const request = composerRequest('Execute the plan based on the PLAN.md file.');
    const result = await api<{ id: string }>(`/api/tasks/${task}/planner/build`, { ...request, confirm: true, revision, planner_id });
    selectTask(result.id); await loadHistory(); await observe();
  } catch (error) { message(error instanceof Error ? error.message : 'Could not build this plan', true); }
}

async function openPage(url: string): Promise<void> {
  browserScope++; browserTypedText = "";
  if (browserTypeTimer !== undefined) clearTimeout(browserTypeTimer);
  if (browserOpening && browserOpening.task === browserTask()) return;
  let task: string | null = null;
  try {
    // Without a conversation the page opens in a browser session of its own, shown here
    // without replacing the start screen.
    if (!selected && !browserSession) {
      const session = await api<{ id: string }>("/api/browser/sessions", { approve_browser: true, approve_execution: true });
      browserSession = toolSession(session.id, () => renderBrowser());
      if (el("canvas").hidden || canvasTab !== "browser") openCanvas("browser");
    }
    task = browserTask();
    if (!task) return;
    browserIndex = null; browserOpening = { task, url }; renderBrowser();
    // Typing an address and pressing Go is the user's own explicit request for this one page.
    const viewport = browserViewport();
    if (viewport) browserViewportKey = `${task}:${viewport.width}:${viewport.height}`;
    const capture = api(`/api/tasks/${task}/browser`, { url, viewport, approve_browser: true, approve_execution: true });
    await followBrowser(task, capture);
    browserOpening = null;
    await refreshBrowser(task);
  } catch (error) { message(error instanceof Error ? error.message : "Browser capture failed", true); }
  finally {
    if (browserOpening?.task === task) browserOpening = null;
    renderBrowser();
  }
}
el("browser-form").addEventListener("submit", event => {
  event.preventDefault();
  const onApp = livePathOf(input("browser-url").value.trim());
  if (onApp !== null) { livePath = onApp; browserIndex = null; input("browser-url").blur(); renderBrowser(); return; }
  let url = input("browser-url").value.trim();
  if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
  if (url) void openPage(url);
});
el("browser-back").addEventListener("click", () => {
  if (browserView(browserEvents()).interactive) { void browserAction("back", {}); return; }
  const count = browserHistory(browserEvents()).length;
  browserIndex = Math.max(0, (browserIndex ?? count - 1) - 1); renderBrowser();
});
el("browser-forward").addEventListener("click", () => {
  if (browserView(browserEvents()).interactive) { void browserAction("forward", {}); return; }
  const count = browserHistory(browserEvents()).length;
  const next = (browserIndex ?? count - 1) + 1;
  browserIndex = next >= count - 1 ? null : next; renderBrowser();
});
el("browser-reload").addEventListener("click", () => {
  const frame = el("browser-live") as HTMLIFrameElement;
  if (!frame.hidden && frame.dataset.url) { frame.src = frame.dataset.url; return; }
  if (browserView(browserEvents()).interactive) { void browserAction("reload", {}); return; } const url = el("browser-current-url").textContent ?? ""; if (url.startsWith("http")) void openPage(url); });
el("browser-stop").addEventListener("click", () => {
  const task = browserTask();
  if (task) void api(`/api/tasks/${task}/browser/stop`, {}).catch(error => message(String(error), true));
});

async function loadBrowserSettings(): Promise<void> {
  const info = await api<{ enabled: boolean; availability: string; launch_verified: boolean }>("/api/browser");
  input("browser-enabled").checked = info.enabled;
  el("browser-availability").textContent = info.availability === "interactive_ready"
    ? "Persistent Chromium browser in your workspace. Supports page reading, clicks, typing, forms and navigation."
    : info.availability === "host_ready"
    ? `Uses ${(info as { browser?: string }).browser ?? "the browser"} on this computer with a fresh, empty profile; pages can only reach public Internet addresses.`
    : "No browser available. Install Edge or Chrome.";
}
el("browser-enabled").addEventListener("change", async () => {
  try { await request("/api/browser", "PATCH", { enabled: input("browser-enabled").checked }); message("Browser setting saved."); }
  catch (error) { message(error instanceof Error ? error.message : "Could not save browser setting", true); await loadBrowserSettings(); }
});

function renderFileList(): void {
  const query = ((el("file-search") as HTMLInputElement).value ?? "").trim().toLowerCase();
  const changed = changedPaths();
  const added = [...fileStatuses()].filter(([, status]) => status === "added").map(([path]) => path);
  const all = [...new Set([...added, ...projectFiles, ...projectImages])].sort();
  const matches = all.filter(path => !query || path.toLowerCase().includes(query));
  if (!query) {
    el("file-list").replaceChildren(...treeRows(all, changed));
    if (!all.length) el("file-list").replaceChildren(make("p", "more", "No files"));
    return;
  }
  const nodes: HTMLElement[] = matches.slice(0, 400).map(path => {
    const item = make("button", "file-search-result");
    item.append(fileBadge(path), make("span", "", path));
    item.type = "button";
    item.title = path;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(path === openFile));
    if (changed.has(path)) item.dataset.changed = "true";
    item.onclick = () => { void showFile(path, changed.has(path) && selected ? "candidate" : "workspace"); };
    return item;
  });
  if (matches.length > 400) nodes.push(make("p", "more", `${matches.length - 400} more — refine the search`));
  if (!matches.length) nodes.push(make("p", "more", query ? "No matching files" : "No files"));
  el("file-list").replaceChildren(...nodes);
}
async function showFile(path: string, version: string): Promise<void> {
  if (projectImages.includes(path) && !changedPaths().has(path)) { showImage(path); return; }
  try {
    const query = `/api/files/content?path=${encodeURIComponent(path)}${version === "candidate" && selected ? `&task=${encodeURIComponent(selected)}` : ""}`;
    const data = await api<{ path: string; version: string; text: string; indexed?: boolean; truncated?: boolean; bytes?: number }>(query);
    openFile = path; fileVersion = data.version; fileText = data.text;
    fileReadNotice = data.truncated ? "Showing the first 4 MB. Open in VS Code for the full file." : "";
    rememberTab(path);
    for (const folder of parentFolders(path)) expandedDirs.add(folder);
    el("file-name").replaceChildren(...path.split("/").flatMap((part, index, parts) =>
      index < parts.length - 1 ? [make("span", "crumb", part), make("span", "crumb-sep", "›")] : [fileBadge(path), make("span", "crumb crumb-file", part)]));
    el("open-editor").hidden = false;
    const markdown = /\.(md|markdown)$/i.test(path);
    el("file-preview").hidden = !markdown;
    if (!markdown) filePreview = false;
    const doc = docKind(path);
    if (doc && version === "workspace") { void showDocViewer(path, doc); return; }
    showFilePreview();
    renderFileTabs();
    const language = detectLanguage(path, data.text);
    const mode = languageModes.get(path) ?? language.lang;
    const facts = fileFacts(data.text);
    const bytes = data.bytes ?? facts.bytes;
    const size = bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
    el("editor-status").replaceChildren(...[`${facts.lines} lines`, facts.indent, "UTF-8", facts.eol, size, language.label]
      .map((text, index) => make("span", index === 5 ? "status-lang" : "", text)));
    const modes = make("select", "language-mode"); modes.setAttribute("aria-label", "File language mode");
    const automatic = make("option", "", `Auto · ${language.label}`); automatic.value = "auto";
    const plain = make("option", "", "Plain Text"); plain.value = "";
    modes.append(automatic, plain, ...supportedLanguages().sort((a, b) => languageLabel(a).localeCompare(languageLabel(b))).map(id => {
      const option = make("option", "", languageLabel(id)); option.value = id; return option;
    }));
    modes.value = languageModes.has(path) ? mode : "auto";
    modes.onchange = () => {
      if (modes.value === "auto") languageModes.delete(path); else languageModes.set(path, modes.value);
      renderFileCode(data.text, modes.value === "auto" ? language.lang : modes.value);
    };
    el("editor-status").querySelector(".status-lang")?.replaceChildren(modes);
    el("editor-status").hidden = false;
    renderFileCode(data.text, mode);
    el("copy-file").hidden = !!data.truncated;
    const changed = changedPaths().has(path) && !!selected;
    el("file-version").hidden = !changed;
    for (const node of el("file-version").querySelectorAll<HTMLElement>("button")) node.setAttribute("aria-pressed", String(node.dataset.version === data.version));
    renderFileList();
  } catch (error) { message(error instanceof Error ? error.message : "Could not open the file", true); }
}

let fileReadNotice = "";
function renderFileCode(text: string, language: string): void {
  const preview = boundedFilePreview(text);
  const note = [fileReadNotice, preview.truncated ? "Preview shortened to keep the editor responsive. Open in VS Code to view every line." : ""].filter(Boolean).join(" ");
  el("file-read-note").textContent = note; el("file-read-note").hidden = !note;
  const lines = highlightLines(preview.text, language);
  if (lines.length > 1 && !lines[lines.length - 1]!.length) lines.pop();
  el("file-view").replaceChildren(...lines.map((line, index) => {
    const span = make("span", "ln"); span.append(...tokenNodes(line), document.createTextNode("\n"));
    span.dataset.n = String(index + 1); return span;
  }));
}

// --- document readers: orchestration only; rendering lives in ./doc-viewer --------
async function showDocViewer(path: string, kind: DocKind): Promise<void> {
  openFile = path; fileVersion = "workspace"; fileText = "";
  fileReadNotice = "";
  rememberTab(path);
  for (const folder of parentFolders(path)) expandedDirs.add(folder);
  el("file-name").replaceChildren(...path.split("/").flatMap((part, index, parts) =>
    index < parts.length - 1 ? [make("span", "crumb", part), make("span", "crumb-sep", "›")] : [fileBadge(path), make("span", "crumb crumb-file", part)]));
  el("open-editor").hidden = false;
  el("file-preview").hidden = true;
  filePreview = false;
  el("file-view").hidden = true;
  el("file-rendered").hidden = true;
  el("file-version").hidden = true;
  el("copy-file").hidden = false;
  el("editor-status").replaceChildren(make("span", "", `${DOC_KIND_LABELS[kind]} reader · workspace copy`));
  el("editor-status").hidden = false;
  const view = el("doc-view");
  view.hidden = false;
  docViewer.loading(view, make);
  renderFileTabs();
  renderFileList();
  askDrawer.reset();
  if (kind === "pdf") { docViewer.pdf(view, make, path); return; }
  try {
    const data = await api<Record<string, unknown>>(`/api/files/doc?path=${encodeURIComponent(path)}&rich=1`);
    const media = { media: (part: string) => `/api/files/doc?path=${encodeURIComponent(path)}&part=${encodeURIComponent(part)}` };
    if (kind === "docx") docViewer.word(view, make, data, media);
    else if (kind === "pptx") docViewer.slides(view, make, data, media);
    else docViewer.grid(view, make, data);
  } catch (error) {
    docViewer.error(view, make, error instanceof Error ? error.message : "This document could not be read.");
  }
}

interface GitInfo {
  repo: boolean; installed: boolean; branch?: string; ahead?: number | null;
  status?: { path: string; status: string; staged: boolean }[];
  commits?: { short: string; subject: string; author: string; time: number }[];
}
interface RemoteInfo {
  branch: string | null; branches: string[]; remotes: Record<string, string>; upstream: string | null;
  ahead: number | null; behind: number | null; gh: { installed: boolean; signed_in: boolean };
}
/** Branches, sync with the remote and pull requests, all with this computer's own Git sign-in. */
async function remoteBar(): Promise<HTMLElement> {
  const bar = make("section", "git-remote");
  let remote: RemoteInfo;
  try { remote = await api<RemoteInfo>("/api/git/remote"); }
  catch { bar.append(make("p", "muted", "Remote status unavailable.")); return bar; }
  const run = async (button: HTMLButtonElement, route: string, body: Record<string, unknown>, done: (value: Record<string, unknown>) => string) => {
    const label = button.textContent; button.disabled = true; button.textContent = "Working…";
    try { const value = await request<Record<string, unknown>>(route, "POST", body); message(done(value)); await loadGit(); }
    catch (error) { message(error instanceof Error ? error.message : "Git failed", true); button.disabled = false; button.textContent = label; }
  };
  const top = make("div", "git-remote-row");
  const picker = make("select") as HTMLSelectElement;
  picker.setAttribute("aria-label", "Branch");
  for (const name of remote.branches) { const option = make("option", "", name) as HTMLOptionElement; option.value = name; option.selected = name === remote.branch; picker.append(option); }
  picker.onchange = () => { void run(newBranch, "/api/git/branch", { name: picker.value }, () => `Switched to ${picker.value}.`); };
  const newBranch = make("button", "ghost small", "New branch") as HTMLButtonElement; newBranch.type = "button";
  newBranch.onclick = async () => {
    const name = await inputDialog("Create a branch", "Branch name (from the current commit)");
    if (name?.trim()) void run(newBranch, "/api/git/branch", { name: name.trim(), create: true }, () => `Created and switched to ${name.trim()}.`);
  };
  const where = remote.upstream ? `${remote.upstream} · ↑${remote.ahead ?? 0} ↓${remote.behind ?? 0}` : Object.keys(remote.remotes).length ? "Not pushed yet" : "No remote";
  top.append(picker, newBranch, make("span", "muted git-sync-state", where));
  const actions = make("div", "git-remote-row");
  const button = (text: string, title: string) => { const b = make("button", "small", text) as HTMLButtonElement; b.type = "button"; b.title = title; return b; };
  const fetchButton = button("Fetch", "Download what changed on the remote, without touching your files");
  fetchButton.onclick = () => { void run(fetchButton, "/api/git/fetch", {}, () => "Fetched."); };
  const pullButton = button("Pull", "Bring your branch up to date (fast-forward only; never creates a merge)");
  pullButton.disabled = !remote.upstream || !remote.behind;
  pullButton.onclick = () => { void run(pullButton, "/api/git/pull", {}, () => "Up to date with the remote."); };
  const pushButton = button(remote.upstream ? "Push" : "Publish branch", "Send your commits to the remote with this computer's Git sign-in");
  pushButton.disabled = !Object.keys(remote.remotes).length || (!!remote.upstream && !remote.ahead);
  pushButton.onclick = async () => {
    if (!await confirmDialog("Push commits", `Push ${remote.branch ?? "this branch"} to ${remote.upstream ?? "origin"}? Everyone with access to the repository will see these commits.`, "Push commits")) return;
    void run(pushButton, "/api/git/push", { approve_push: true }, () => "Pushed.");
  };
  const prButton = button("Create PR", remote.gh.installed ? (remote.gh.signed_in ? "Open a pull request for this branch with the GitHub CLI" : "Run `gh auth login` once to open pull requests") : "Install the GitHub CLI (gh) to open pull requests");
  prButton.disabled = !remote.gh.signed_in || !remote.upstream;
  prButton.onclick = async () => {
    const result = await formDialog({ title: "Create a pull request", description: `Open a pull request for ${remote.branch}. Your commits will be shared with the repository.`, fields: [{ name: "title", label: "Title", placeholder: "Leave blank to use your commits" }], submit: "Create pull request" });
    if (!result) return;
    const title = result.title ?? "";
    void run(prButton, "/api/git/pr", { approve: true, ...(title.trim() ? { title: title.trim(), body: "" } : {}) }, value => {
      if (typeof value.url === "string") globalThis.open(value.url, "_blank", "noopener,noreferrer");
      return value.existing ? `A pull request already exists: ${String(value.url ?? "")}` : `Opened ${String(value.url ?? "the pull request")}.`;
    });
  };
  actions.append(fetchButton, pullButton, pushButton, prButton);
  bar.append(top, actions);
  if (!remote.gh.signed_in) bar.append(make("p", "muted git-hint", remote.gh.installed ? "Pull requests: run `gh auth login` once in a terminal." : "Pull requests need the GitHub CLI (gh)."));
  return bar;
}
async function loadGit(): Promise<void> {
  const panel = el("git-panel");
  try {
    const info = await api<GitInfo>("/api/git");
    el("git-count").textContent = info.status?.length ? String(info.status.length) : "";
    if (!info.repo) {
      panel.replaceChildren(make("p", "muted", info.installed ? "This workspace is not a Git repository. Run git init in it to track and commit changes." : "Git is not installed on this machine."));
      return;
    }
    const head = make("div", "git-branch");
    head.append(icon("diff"), make("span", "", info.branch ?? ""), make("span", "muted", info.ahead ? `${info.ahead} commit${info.ahead === 1 ? "" : "s"} ahead of upstream` : ""));
    const statusBox = make("section");
    statusBox.append(make("h3", "", info.status?.length ? "Changed files" : "Working tree clean"));
    const list = make("div", "git-status");
    for (const entry of info.status ?? []) {
      const row = make("label");
      const box = make("input");
      box.type = "checkbox"; box.value = entry.path; box.checked = lastApplied.includes(entry.path);
      row.append(box, make("span", "", entry.path), make("span", `tag tag-${entry.status}`, entry.status));
      list.append(row);
    }
    statusBox.append(list);
    const form = make("form", "git-commit");
    const field = make("textarea");
    field.placeholder = "Commit message";
    field.setAttribute("aria-label", "Commit message");
    field.value = lastApplied.length && selected ? conversationLabel(lastTasks.find(t => t.id === selected) ?? { id: selected, state: "" }) : "";
    const commit = make("button", "primary small");
    commit.type = "submit";
    commit.append(icon("check"), make("span", "", "Commit selected"));
    form.append(field, commit);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const files = [...list.querySelectorAll<HTMLInputElement>("input:checked")].map(box => box.value);
      try {
        const made = await request<{ short: string }>("/api/git/commit", "POST", { message: field.value, files });
        lastApplied = [];
        message(`Committed ${made.short}.`);
        await loadGit();
      } catch (error) { message(error instanceof Error ? error.message : "Commit failed", true); }
    });
    const logBox = make("section");
    logBox.append(make("h3", "", "Recent commits"));
    const log = make("ol", "git-log");
    for (const entry of info.commits ?? []) {
      const row = make("li");
      row.append(make("code", "", entry.short), make("span", "", entry.subject), make("small", "", `${entry.author} · ${new Date(entry.time * 1000).toLocaleString()}`));
      log.append(row);
    }
    if (!info.commits?.length) log.append(make("li", "muted", "No commits yet"));
    logBox.append(log);
    panel.replaceChildren(head, await remoteBar(), ...(info.status?.length ? [statusBox, form] : [statusBox]), logBox);
  } catch (error) {
    panel.replaceChildren(make("p", "error", error instanceof Error ? error.message : "Git status unavailable"));
  }
}

function syncApplyBar(): void {
  const bar = el("apply-bar");
  bar.hidden = reviewDirect || !(selected && review.diff && isTerminal(selectedState));
  setClass(bar, "confirming", applyStep === "confirm");
  setClass(bar, "done", applyStep === "done");
  const count = review.files.length || 1;
  el("apply-note").textContent = applyStep === "confirm" ? `Write ${count} file${count === 1 ? "" : "s"} into ${projectName || "your workspace"}? Files you edited since are never overwritten.`
    : applyStep === "done" ? `Applied to ${projectName || "your workspace"}.` : "Changes live in an isolated copy until you apply them.";
  el("apply-label").textContent = applyStep === "confirm" ? "Confirm apply" : applyStep === "busy" ? "Applying…" : "Apply to workspace";
  (el("apply") as HTMLButtonElement).disabled = applyStep === "busy";
  el("apply").hidden = applyStep === "done";
  el("apply-cancel").hidden = applyStep !== "confirm";
  el("apply-commit").hidden = applyStep !== "done";
}
async function applyChanges(): Promise<void> {
  if (!selected || reviewDirect) return;
  if (applyStep !== "confirm") { applyStep = "confirm"; syncApplyBar(); return; }
  applyStep = "busy"; syncApplyBar();
  try {
    const done = await request<{ applied: string[]; unchanged: string[] }>(`/api/tasks/${encodeURIComponent(selected)}/apply`, "POST", { confirm: true });
    lastApplied = done.applied;
    applyStep = "done";
    message(done.applied.length ? `Applied ${done.applied.length} file${done.applied.length === 1 ? "" : "s"}.` : "Already applied; nothing to write.");
    watching = true;  // show the "applied" note in the conversation
    await Promise.all([project(), observe()]);
    void loadGit();
  } catch (error) {
    applyStep = "idle";
    message(error instanceof Error ? error.message : "Apply failed", true);
  }
  syncApplyBar();
}

// --- task lifecycle / polling ---------------------------------------------
function resetConversation(): void {
  browserScope++; browserTypedText = "";
  if (browserTypeTimer !== undefined) clearTimeout(browserTypeTimer);
  terminalHistoryIndex = -1; terminalDraft = ""; input("terminal-command").value = "";
  rendered = new Set(); pendingCalls = []; lastRole = ""; renderedDiff = ""; applyStep = "idle"; lastApplied = [];
  confirmCards.clear(); confirmDecisions.clear(); secretCards.clear(); taskRequest = null; stepGroup = null; showAllMessages = false;
  el("goal-banner").hidden = true; el("context-meter").hidden = true; el("pause").hidden = true; el("side-answer").hidden = true;
  el("message-stream").replaceChildren();
  el("review-controls").replaceChildren();
  el("diff").replaceChildren();
  el("review-note").textContent = "";
  liveEvents = [];
  currentPlan = null; parentTask = null; observedTaskMode = '';
  // Classic asks per task; Ask and Auto take it from the project's trust (Ask still asks per page).
  input("browser-approval").checked = runMode() !== "classic" && runMode() !== "plan" && projectTrusted;
  input("browser-url").value = "";
  browserIndex = null;
  renderTerminal();
  renderBrowser();
  renderPlanner(); renderChecklist();
  el("working").hidden = true;
  el("toggle-canvas").hidden = true;
  // Files, Terminal and Browser belong to the project, not the conversation: keep them open
  // (like an editor's side bar) so a new task's files can be watched as they are written.
  if (el("canvas").hidden || !PROJECT_PANELS.has(canvasTab)) setCanvas(false);
  else if (canvasTab === "files") renderFileList();
  button("cancel").disabled = true;
}
const PROJECT_PANELS = new Set(["files", "terminal", "browser"]);
function setUrl(task: string | null): void {
  const loc = globalThis.location;
  if (!loc || typeof globalThis.history?.replaceState !== "function") return;
  globalThis.history.replaceState(null, "", task ? `${loc.pathname}?task=${encodeURIComponent(task)}` : loc.pathname);
}
/** An empty conversation shows the message box in the middle of the welcome; an open one keeps it at the bottom. */
function placeComposer(): void {
  const main = document.getElementById("main"), composer = document.getElementById("composer"), slot = document.getElementById("welcome-composer");
  if (!main || !composer || !slot || typeof slot.append !== "function") return;
  const landing = !selected;
  setClass(main, "landing", landing);
  const home = landing ? slot : main;
  if (composer.parentElement === home) return;
  const focused = typeof composer.contains === "function" && composer.contains(document.activeElement) ? document.activeElement : null;
  home.append(composer);
  if (focused instanceof HTMLElement) focused.focus();
  if (landing) el("welcome-hello").textContent = timeGreeting(new Date().getHours());
}
function syncComposer(): void {
  placeComposer();
  textarea('objective').placeholder = isChat() ? (selected ? "Reply to Dikdik…" : "How can I help you today?")
    : select('mode').value === 'plan' ? "Let\u2019s work on a plan" : selected ? "Reply to Dikdik\u2026" : "Ask Dikdik to build, fix or change something\u2026";
  el("task-actions").hidden = !selected;
  syncSend();
}
function syncSend(): void {
  const running = !!selected && !!selectedState && !isTerminal(selectedState);
  const stopping = running && stoppingTasks.has(selected!);
  button('start').hidden = running && !textarea('objective').value.trim();
  button('start').title = running ? 'Send · Dikdik reads it at its next step without stopping' : '';
  button('cancel').hidden = !running;
  button('cancel').disabled = !running || stopping;
  button('cancel').setAttribute('aria-label', stopping ? 'Stopping response' : 'Stop response');
  button('cancel').setAttribute('aria-busy', String(stopping));
  button('cancel').title = stopping ? 'Stopping response…' : 'Stop response';
  button('start').disabled = submitting || (!textarea('objective').value.trim() && !attached.length) || !el("model-banner").hidden;
  textarea('objective').required = !attached.length;  // attachments alone are a message
}
function selectTask(id: string): void {
  composerSize.reset();
  pendingFolder = null;
  stopStream();
  viewEpoch++;
  selected = id; watching = true; selectedState = "";
  liveChanges.clear(); liveFilesPending.clear();
  resetConversation();
  const summary = lastTasks.find(task => task.id === id);
  el("chat-title").textContent = summary ? conversationLabel(summary) : "Loading…";
  setState("");
  markCurrent();
  closeSidebarDrawer();
  setUrl(id);
  syncComposer();
  void composerDrafts.select(id);
  void observe();
}
function newTask(): void {
  composerSize.reset();
  stopStream();
  viewEpoch++;
  selected = null; watching = false; reviewTask = null; reviewKey = ""; selectedState = "";
  resetConversation();
  el("chat-title").textContent = isChat() ? "New chat" : "New task";
  setTitle("");
  setState("");
  markCurrent();
  closeSidebarDrawer();
  setUrl(null);
  syncComposer();
  void composerDrafts.select('home');
  textarea("objective").focus?.();
}
function setTitle(title: string): void {
  if (globalThis.document && "title" in document) document.title = title ? `${title} · Dikdik` : "Dikdik";
}
function setState(state: string): void {
  const pill = el("task-state");
  pill.textContent = state;
  pill.className = state ? `state-pill state-${state}` : "state-pill";
  el("state-button").hidden = !state;
  if (selected) {
    const row = [...el("history").querySelectorAll<HTMLElement>(".conv-item")].find(node => node.dataset.id === selected);
    if (row) {
      const existing = row.querySelector(".conv-spiral-loader");
      const active = state === "running" || state === "queued" || (!isTerminal(state) && !!state);
      if (active && !existing) {
        row.querySelector(".conv-mark")?.remove();
        row.prepend(runningMark(state));
      } else if (!active && existing) {
        existing.remove();
      }
      setClass(row, "conv-running", active);
    }
  }
}

let messageTimer: ReturnType<typeof setTimeout> | undefined;
function message(value: string, error = false): void {
  const m = el("message");
  if (messageTimer !== undefined) clearTimeout(messageTimer);
  m.textContent = value;
  if (/\bVS Code\b/.test(value)) m.prepend(vscodeLogo());
  m.className = error ? "error" : "";
  m.hidden = false;
  messageTimer = setTimeout(() => { m.hidden = true; }, error ? 7000 : 3500);
}

class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly data?: unknown) { super(message); }
}
async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const init: RequestInit = { method, headers, credentials: "same-origin" };
  if (body !== undefined) init.body = JSON.stringify(body);
  const response = await fetch(path, init); // dikdik-scan: ignore[REL101] same-origin API; the server bounds long commands (up to 300 s)
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = typeof data === "object" && data !== null && "error" in data && typeof data.error === "string" ? data.error : "Request failed";
    throw new RequestError(detail, response.status, data);
  }
  return data as T;
}
const api = <T>(path: string, body?: unknown): Promise<T> => request<T>(path, body === undefined ? "GET" : "POST", body);
// --- chat widgets factory: needs api/richText/fileBadge/message, all defined above or hoisted ---
const chatWidgets = createChatWidgets({ richText, fileBadge, api, message });
renderEvidenceCard = chatWidgets.renderEvidenceCard;
evidenceBlocks = chatWidgets.evidenceBlocks;
// --- Ask about this file: created here (after `api`) so the factory can close over it. ---
const askDrawer = createAskDrawer({
  make, api, richText,
  view: () => el("file-ask-drawer"),
  log: () => el("file-ask-log"),
  form: () => el("file-ask-form"),
  input: () => input("file-ask-input"),
  sendButton: () => button("file-ask-send"),
  toggle: () => el("file-ask"),
  openFile: () => openFile,
  selectedTask: () => selected,
  loadHistory,
});
askDrawer.mount();
const composerDrafts = new ComposerDrafts(request, (content, status) => {
  if (content !== null) textarea('objective').value = content;
  const labels = { loading: 'Loading draft…', saving: 'Saving draft…', saved: 'Draft saved', unsaved: 'Draft not saved. Keep this tab open.', conflict: 'This draft changed in another tab. Choose which version to keep.' };
  el('draft-status').textContent = labels[status.state];
  el('draft-status-row').hidden = status.state === 'saved' && !textarea('objective').value;
  el('draft-use-saved').hidden = status.state !== 'conflict'; el('draft-keep-local').hidden = status.state !== 'conflict';
  el('draft-retry').hidden = status.state !== 'unsaved'; el('draft-conflict').hidden = status.state !== 'conflict';
  el('draft-remote').textContent = status.remote ?? '';
  autosize();
});
el('draft-use-saved').addEventListener('click', () => { void composerDrafts.resolve('server'); });
el('draft-keep-local').addEventListener('click', () => { void composerDrafts.resolve('local'); });
el('draft-retry').addEventListener('click', () => { void composerDrafts.resolve('local'); });
globalThis.addEventListener?.('beforeunload', event => { if (composerDrafts.hasUnsaved()) { event.preventDefault(); (event as BeforeUnloadEvent).returnValue = ''; } });

// The composer names the model the next task will use, or says what's missing.
interface ModelChoice extends ModelProfile {}
async function modelChoices(): Promise<ModelChoice[]> {
  const [profiles, connections] = await Promise.all([
    api<ModelChoice[]>("/api/profiles"),
    api<{ id: string; endpoint: string }[]>("/api/connections").catch(() => []),
  ]);
  return profiles.map(profile => ({ ...profile, endpoint: profile.endpoint || connections.find(c => c.id === profile.connection_id)?.endpoint || "" }));
}
async function loadModel(): Promise<void> {
  const chosen = modelOverride?.id ?? null;
  const info = await api<ActiveModel>("/api/model" + (chosen ? `?profile=${encodeURIComponent(chosen)}` : ""));
  if (chosen !== (modelOverride?.id ?? null)) return;
  const pill = el("model-pill");
  setClass(pill, "unset", !info.configured);
  modelReady = info.configured;
  el("model-label").textContent = modelOverride ? modelOverride.name : info.configured ? info.model ?? "Model" : "Choose model";
  el("model-banner-note").textContent = !info.configured && info.problem && info.source === "profile" ? info.problem : "Nemotron 3.5 Lightning is the default free developer model. Connect your NVIDIA API key to start.";
  setClass(pill, "override", modelOverride !== null);
  let mark = el("model-symbol");
  if (!mark) { mark = make("span"); mark.id = "model-symbol"; pill.prepend(mark); }
  mark.replaceChildren(dikdikLogo());
  pill.title = info.configured
    ? info.source === "profile" ? `${info.model} · ${info.provider_name} (profile “${info.profile}”). Change it in Settings → Models.` : `${info.model} from server environment variables`
    : info.problem ?? "No model is set up";
  syncModelBanner(); syncSend();
}

async function project(): Promise<void> {
  const data = await api<Project>("/api/project");
  projectName = data.name;
  projectFiles = [...data.files, ...(data.large_files ?? [])].map(file => file.path);
  lastPythonTests = data.python_tests;
  projectFileSet = new Set(projectFiles);
  projectImages = Array.isArray((data as Project & { images?: unknown }).images) ? ((data as Project & { images: unknown[] }).images).filter((p): p is string => typeof p === "string") : [];
  if (!tabsRestored) { tabsRestored = true; restoreTabs(); }
  if (!terminalsRestored) { terminalsRestored = true; void restoreTerminals().catch(() => undefined); }
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const summary = `${plural(projectFiles.length, "file")} · ${plural(data.python_tests.length, "test")}`;
  el("project-picker-name").textContent = data.name;
  el("topbar-project-name").textContent = data.name;
  // The welcome screen names the project and what it is made of.
  el("welcome-project").textContent = data.name;
  el("welcome-meta").textContent = projectFiles.length ? [...projectStack(projectFiles).slice(0, 3), plural(projectFiles.length, "file")].join(" · ") : "Empty folder";
  el("explorer-project").textContent = data.name;
  el("explorer-project").title = [data.name, ...projectStack(projectFiles)].join(" · ");
  el("topbar-project").title = `${data.name} · ${summary}. Switch, open, clone or create a project`;
  projectTrusted = (data as Project & { trusted?: boolean }).trusted === true;
  applyRunMode();
  el("settings-project").textContent = data.name;
  el("settings-indexer").textContent = (data as Project & { indexer?: string }).indexer === "rust" ? "Rust (native, parallel)" : "Python (run scripts/build_native.py for the faster Rust indexer)";
  el("settings-inventory").textContent = `${data.files.length} text files · ${data.python_tests.length} potential Python tests · ${data.manifests.length} manifests`;
  setSshSession(data.ssh_session ?? null);
  refreshWelcomeSuggestions();
}

let lastTasks: TaskSummary[] = [];
let lastPythonTests: string[] = [];
function markCurrent(): void {
  for (const item of el("history").children) {
    const control = item as HTMLElement;
    control.setAttribute("aria-current", String(control.dataset?.id === selected));
  }
}
function taskRow(task: TaskSummary): HTMLElement {
  const row = taskRowBase(task);
  const tags = task.tags ?? [];
  if (tags.length) {
    const chip = make("span", "conv-tag", tags[0] ?? "");
    if (tags.length > 1) chip.textContent += ` +${tags.length - 1}`;
    row.insertBefore(chip, row.querySelector(".conv-more"));
    row.title += ` · ${tags.join(", ")}`;
  }
  return row;
}
/** A running conversation's mark: the same ring spinner as a running step in the chat. */
function runningMark(state: string): HTMLElement {
  const mark = make("span", `conv-state conv-spiral-loader state-${state}`);
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", state === "queued" ? "Queued" : "Running");
  mark.append(make("span", "conv-ring"));
  return mark;
}
function isTaskActive(task: TaskSummary): boolean {
  if (task.state === "running" || task.state === "queued") return true;
  if (task.id === selected && selectedState && !isTerminal(selectedState)) return true;
  return false;
}
function taskRowBase(task: TaskSummary): HTMLElement {
  // A div with button semantics, so the row can hold its own actions button.
  const item = make("div", "conv-item");
  item.setAttribute("role", "button");
  item.tabIndex = 0;
  item.dataset.id = task.id;
  const name = conversationLabel(task);
  const label = make("span", "conv-obj", name);
  item.title = `${name} — ${task.state}`;
  if (isTaskActive(task)) {
    item.append(runningMark(task.state));
    setClass(item, "conv-running", true);
  } else {
    // Only what needs a look gets a mark: a run waiting for you, or one that failed.
    const kind = statusKind(task.state);
    const mark = make("span", `conv-mark${kind ? ` conv-mark-${kind}` : ""}`);
    if (kind) { mark.setAttribute("role", "img"); mark.setAttribute("aria-label", kind === "failed" ? "Failed" : "Needs you"); }
    else mark.setAttribute("aria-hidden", "true");
    item.append(mark);
  }
  item.append(label);
  if (task.pinned) { const pin = make("span", "conv-pin"); pin.append(icon("pin")); pin.setAttribute("aria-label", "Pinned"); item.append(pin); }
  const when = task.updated ?? task.created;
  if (when) { const age = make("span", "conv-age", shortAge(when, Date.now() / 1000)); age.setAttribute("aria-hidden", "true"); item.append(age); }
  const more = make("button", "ghost icon conv-more");
  more.type = "button";
  more.setAttribute("aria-label", `Actions for ${name}`);
  more.append(icon("more"));
  more.addEventListener("click", event => { event.stopPropagation(); openTaskMenu(task.id, more); });
  item.append(more);
  item.setAttribute("aria-current", String(task.id === selected));
  item.onclick = () => { selectTask(task.id); };
  item.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.target === item && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); item.click(); }
  });
  return item;
}
function collapsedFolders(): Set<string> {
  try { return new Set(JSON.parse(storageGet("dikdik.folders.collapsed") ?? "[]") as string[]); } catch { return new Set(); }
}
function renderHistory(): void {
  const query = ((el("task-search") as HTMLInputElement).value ?? "").trim();
  // Sort, date and status filters earn their space once there is something to filter (or one is set).
  const filtering = (select("task-sort").value || "recent") !== "recent" || (select("task-since").value || "0") !== "0" || (select("task-scope").value || "all") !== "all";
  el("list-tools").hidden = !filtersOpen && !filtering;
  el("filter-toggle").setAttribute("aria-pressed", String(filtersOpen || filtering));
  const chatTab = isChat();
  const listed = lastTasks.filter(task => isChatConversation(task) === chatTab);
  const view = organiseTasks(listed, {
    query, tag: activeTag, sort: (select("task-sort").value || "recent") as TaskSort, sinceDays: Number(select("task-since").value) || 0,
    showArchived, selected, now: Date.now() / 1000, scope: (select("task-scope").value || "all") as TaskScope,
  });
  if (activeTag && !view.tags.includes(activeTag)) activeTag = "";
  folderOptions = view.folderNames;
  const closed = collapsedFolders();
  const nodes: HTMLElement[] = [];
  if (view.pinned.length) nodes.push(make("p", "list-head", "Pinned"), ...view.pinned.map(taskRow));
  for (const folder of view.folders) {
    const shut = closed.has(folder.name) && !folder.tasks.some(task => task.id === selected) && !query;
    const head = make("button", "folder-head"); head.type = "button";
    head.setAttribute("aria-expanded", String(!shut));
    head.append(icon("chevron"), icon("folder"), make("span", "folder-name", folder.name), make("span", "folder-count", String(folder.tasks.length)));
    head.onclick = () => {
      const next = collapsedFolders();
      if (next.has(folder.name)) next.delete(folder.name); else next.add(folder.name);
      storageSet("dikdik.folders.collapsed", JSON.stringify([...next]));
      renderHistory();
    };
    const add = make("button", "ghost icon folder-new"); add.type = "button";
    add.setAttribute("aria-label", `New task in ${folder.name}`); add.title = `New task in ${folder.name}`;
    add.append(icon("plus"));
    add.onclick = () => { newTask(); pendingFolder = folder.name; message(`Your next task goes in “${folder.name}”.`); };
    const row = make("div", "folder-row");
    row.append(head, add);
    nodes.push(row);
    if (!shut) nodes.push(...folder.tasks.map(taskRow));
  }
  const rest = view.recent.slice(0, listLimit);
  const byDate = (select("task-sort").value || "recent") === "recent" && !query;
  if (byDate) {
    for (const group of groupByDate(rest, Date.now() / 1000)) nodes.push(make("p", "list-head", group.label), ...group.tasks.map(taskRow));
  } else {
    if (rest.length && (view.pinned.length || view.folders.length)) nodes.push(make("p", "list-head", showArchived ? "All" : "Recent"));
    nodes.push(...rest.map(taskRow));
  }
  if (view.recent.length > listLimit) {
    const more = make("button", "ghost small show-archived", `Show more (${view.recent.length - listLimit})`); more.type = "button";
    more.onclick = () => { listLimit += 40; renderHistory(); };
    nodes.push(more);
  }
  if (view.older) {
    const older = make("button", "ghost small show-archived", `${view.older} older hidden · show all`); older.type = "button";
    older.onclick = () => { select("task-since").value = "0"; renderHistory(); };
    nodes.push(older);
  }
  if (!nodes.length) nodes.push(make("div", "conv-empty", query || activeTag ? (chatTab ? "No matching chats" : "No matching tasks")
    : chatTab ? "No chats yet. Ask anything — attach a document, a dataset or a PDF." : "No tasks yet in this project"));
  el("history").replaceChildren(...nodes);
  renderWelcomeRecent();
  el("recent-head").hidden = byDate || view.pinned.length > 0 || view.folders.length > 0;
  const chips = el("tag-chips");
  chips.hidden = !view.tags.length;
  chips.replaceChildren(...view.tags.map(tag => {
    const chip = make("button", "tag-chip", tag); chip.type = "button";
    chip.setAttribute("aria-pressed", String(tag === activeTag));
    chip.onclick = () => { activeTag = activeTag === tag ? "" : tag; renderHistory(); };
    return chip;
  }));
  el("show-archived").hidden = view.archived === 0;
  el("show-archived").textContent = showArchived ? "Hide archived" : `Show archived (${view.archived})`;
  el("delete-archived").hidden = !showArchived || view.archived === 0;
  if (!deletingArchived) el("delete-archived").textContent = `Delete all archived (${view.archived})`;
}
let deletingArchived = false;
async function loadHistory(): Promise<void> {
  lastTasks = await api<TaskSummary[]>("/api/tasks");
  renderHistory();
}
/** The welcome screen's "Pick up where you left off": the latest few conversations. */
function renderWelcomeRecent(): void {
  const now = Date.now() / 1000;
  const recent = lastTasks.filter(task => !task.session && !task.archived && isChatConversation(task) === isChat())
    .sort((a, b) => (b.updated ?? b.created ?? 0) - (a.updated ?? a.created ?? 0)).slice(0, 4);
  el("welcome-recent-section").hidden = recent.length === 0;
  el("welcome-recent").replaceChildren(...recent.map(task => {
    const row = make("button", "recent-row"); row.type = "button";
    const kind = isTaskActive(task) ? "running" : statusKind(task.state);
    const mark = make("span", `conv-mark${kind ? ` conv-mark-${kind}` : ""}`); mark.setAttribute("aria-hidden", "true");
    const when = task.updated ?? task.created;
    row.append(mark, make("span", "recent-title", conversationLabel(task)), make("span", "recent-age", when ? shortAge(when, now) : ""));
    row.title = `${conversationLabel(task)} — ${task.state}`;
    row.onclick = () => selectTask(task.id);
    return row;
  }));
}

// --- task actions menu ----------------------------------------------------
let menuTask: string | null = null, confirmingDelete = false;
function closeTaskMenu(): void { el("task-menu").hidden = true; menuTask = null; confirmingDelete = false; }
function openTaskMenu(task: string, anchor: HTMLElement): void {
  const info = lastTasks.find(item => item.id === task);
  const menu = el("task-menu");
  menuTask = task; confirmingDelete = false;
  for (const node of menu.querySelectorAll<HTMLButtonElement>("button")) {
    const action = node.dataset.action;
    const label = node.querySelector("span");
    if (label && action === "pin") label.textContent = info?.pinned ? "Unpin" : "Pin";
    if (label && action === "archive") label.textContent = info?.archived ? "Unarchive" : "Archive";
    if (label && action === "delete") label.textContent = "Delete";
  }
  const box = anchor.getBoundingClientRect();
  menu.hidden = false;
  const width = menu.offsetWidth, height = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(box.right - width, innerWidth - width - 8))}px`;
  menu.style.top = `${box.bottom + height + 8 > innerHeight ? Math.max(8, box.top - height - 4) : box.bottom + 4}px`;
  menu.querySelector<HTMLButtonElement>("button")?.focus();
}
async function patchTask(task: string, changes: Record<string, unknown>): Promise<void> {
  await request(`/api/tasks/${encodeURIComponent(task)}`, "PATCH", changes);
  await loadHistory();
  if (task === selected && "title" in changes) el("chat-title").textContent = conversationLabel(lastTasks.find(item => item.id === task) ?? { id: task, state: "" });
}
function startRename(task: string): void {
  const row = [...el("history").querySelectorAll<HTMLElement>(".conv-item")].find(node => node.dataset.id === task);
  const info = lastTasks.find(item => item.id === task);
  if (!row || !info) return;
  const field = make("input", "conv-rename");
  field.value = conversationLabel(info);
  field.setAttribute("aria-label", "Task name");
  row.replaceChildren(field);
  field.focus(); field.select();
  let done = false;
  const finish = async (save: boolean): Promise<void> => {
    if (done) return;
    done = true;
    try { if (save && field.value.trim() !== conversationLabel(info)) await patchTask(task, { title: field.value }); else renderHistory(); }
    catch (error) { message(error instanceof Error ? error.message : "Rename failed", true); renderHistory(); }
  };
  field.addEventListener("click", event => event.stopPropagation());
  field.addEventListener("keydown", (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === "Enter") void finish(true);
    if (event.key === "Escape") void finish(false);
  });
  field.addEventListener("blur", () => { void finish(true); });
}
function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = make("a");
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportTask(task: string): Promise<void> {
  const data = await api<Task>("/api/tasks/" + encodeURIComponent(task));
  const title = conversationLabel({ ...data, objective: data.request.objective, title: lastTasks.find(item => item.id === task)?.title ?? "" });
  const diff = typeof data.result?.diff === "string" ? data.result.diff : "";
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "task";
  download(`dikdik-${slug}.md`, transcriptMarkdown(title, eventsToChat(data.events as TaskEvent[], data.request.objective), diff), "text/markdown");
}
async function runMenuAction(action: string): Promise<void> {
  const task = menuTask;
  if (!task) return;
  const info = lastTasks.find(item => item.id === task);
  try {
    if (action === "rename") { closeTaskMenu(); startRename(task); }
    else if (action === "pin") { closeTaskMenu(); await patchTask(task, { pinned: !info?.pinned }); }
    else if (action === "archive") { closeTaskMenu(); await patchTask(task, { archived: !info?.archived }); message(info?.archived ? "Task restored." : "Task archived."); }
    else if (action === "export") { closeTaskMenu(); await exportTask(task); }
    else if (action === "fork") { closeTaskMenu(); await forkTask(task); }
    else if (action === "organise") { closeTaskMenu(); openMeta(task); }
    else if (action === "download") { closeTaskMenu(); await downloadTask(task); }
    else if (action === "info") { closeTaskMenu(); await showAgentInfo(); }
    else if (action === "usage") {
      closeTaskMenu();
      if (task !== selected) { selectTask(task); await observe(); }
      openCanvas("usage");
    }
    else if (action === "delete") {
      if (!confirmingDelete) {
        confirmingDelete = true;
        const label = el("task-menu").querySelector<HTMLElement>("[data-action=delete] span");
        if (label) label.textContent = info && !isTerminal(info.state) ? "Click again to stop and delete" : "Click again to delete";
        return;
      }
      closeTaskMenu();
      message(info && !isTerminal(info.state) ? "Stopping and deleting conversation…" : "Deleting conversation…");
      await request(`/api/tasks/${encodeURIComponent(task)}`, "DELETE");
      if (task === selected) newTask();
      await loadHistory();
      message("Task deleted.");
    }
  } catch (error) { message(error instanceof Error ? error.message : "Action failed", true); }
}

// --- live stream: events as they are stored, the reply as it is written ------
let live: EventSource | null = null, liveTask: string | null = null, liveEvents: TaskEvent[] = [], liveObjective = "", liveSeq = 0;
let pendingReply = "";
const replyPaint = frameBatch(() => showLiveReply(pendingReply));
const terminalPaint = frameBatch(renderTerminal);
const streamPaint = frameBatch(() => {
  lastMessages = eventsToChat(liveEvents, liveObjective);
  renderMessageStream(lastMessages);
  renderRunState();
});
// The reply is typed onto the screen (typewriter.ts). When the finished message arrives, it is
// held, with any events after it, until the typing has caught up; then the message takes over.
let typer: Typewriter | null = null;
let heldEvents: TaskEvent[] = [], heldEnd = false, heldReply: string | null = null;
const typingMotion = () => !(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
function stopStream(): void {
  replyPaint.cancel(); streamPaint.cancel(); terminalPaint.cancel(); pendingReply = "";
  live?.close();
  live = null; liveTask = null;
  heldEvents = []; heldEnd = false; heldReply = null;
  showLiveReply("");
}
let liveThought = "", thinkTimer: ReturnType<typeof setInterval> | null = null;
/** While a model call is in flight, an open block counts the seconds and shows any thinking that streams in. */
function renderLiveThinking(): void {
  const pending = selected && selectedState && !isTerminal(selectedState) ? pendingModelCall(liveEvents) : null;
  const existing = document.getElementById?.("live-thinking");
  if (!pending || document.getElementById?.("live-reply")) {
    existing?.remove?.();
    if (thinkTimer) { clearInterval(thinkTimer); thinkTimer = null; }
    if (!pending) liveThought = "";
    return;
  }
  const li = existing ?? make("li", "msg msg-system msg-live-thinking");
  if (!existing) {
    li.id = "live-thinking";
    const block = make("div", "think-block thinking-now");
    const summary = make("div", "think-head");
    summary.append(make("span", "think-pulse"), make("span", "think-title", "Thinking…"), make("span", "think-summary", ""));
    block.append(summary, make("div", "think-live"));
    li.append(block);
  }
  const seconds = Math.max(0, Date.now() / 1000 - pending.since);
  const title = li.querySelector(".think-title"), summary = li.querySelector(".think-summary"), body = li.querySelector<HTMLElement>(".think-live");
  if (title) title.textContent = thinkingLabel(seconds, true);
  if (summary) summary.textContent = liveThought ? thinkingSummary(liveThought.slice(-600).split(/\n\n/).pop() ?? "") : "";
  if (body) { body.textContent = liveThought.slice(-1500); body.hidden = !liveThought; }
  const stream = el("message-stream");
  if (stream.lastElementChild !== li) stream.append(li);
  if (!thinkTimer) thinkTimer = setInterval(renderLiveThinking, 1000);
}
let runPlanOpen: boolean | null = null;
/** The agent's task_tracker list, pinned above the conversation while its run is active. */
function renderRunPlan(): void {
  const box = el("run-plan");
  const view = selected ? taskChecklist(liveEvents) : { used: false, tasks: [] as ChecklistItem[] };
  const active = !!selected && !!selectedState && !isTerminal(selectedState);
  box.hidden = !active || !view.tasks.length;
  if (box.hidden) { box.replaceChildren(); return; }
  if (runPlanOpen === null) runPlanOpen = !wide("(max-width: 760px)");
  const done = view.tasks.filter(task => task.status === "done").length;
  const current = view.tasks.find(task => task.status === "in_progress") ?? view.tasks.find(task => task.status === "todo");
  const details = make("details", "run-plan-box") as HTMLDetailsElement;
  details.open = runPlanOpen;
  details.addEventListener("toggle", () => { runPlanOpen = details.open; });
  const summary = make("summary");
  const chevron = icon("chevron"); chevron.setAttribute("class", "i run-plan-chevron");
  summary.append(icon("list"), make("span", "run-plan-title", "Plan"), make("span", "run-plan-count", `${done} of ${view.tasks.length} done`),
    make("span", "run-plan-current", current && !details.open ? current.title : ""), chevron);
  const bar = make("span", "run-plan-bar"); const fill = make("span"); fill.setAttribute("style", `width: ${Math.round(done / view.tasks.length * 100)}%`); bar.append(fill);
  const labels = { todo: "To do", in_progress: "In progress", done: "Done" };
  const list = make("ol", "task-checklist run-plan-list");
  list.append(...view.tasks.map(task => {
    const row = make("li", "checklist-step"); row.dataset.status = task.status;
    const marker = make("span", "checklist-icon"); marker.setAttribute("aria-hidden", "true");
    row.append(marker, make("span", "checklist-title", task.title), make("span", "sr-only", ` (${labels[task.status]})`));
    return row;
  }));
  details.append(summary, bar, list);
  box.replaceChildren(details);
}
function showLiveReply(text: string, onShown?: () => void): void {
  const existing = document.getElementById?.("live-reply");
  if (!text) {
    typer?.stop(); typer = null;
    existing?.remove?.();
    if (existing) el("working-label").textContent = "Working";
    return;
  }
  document.getElementById?.("live-thinking")?.remove?.();
  const li = existing ?? make("li", "msg msg-assistant msg-live");
  if (!existing || !typer) {
    li.id = "live-reply";
    const avatar = make("img", "avatar"); avatar.src = "/icon.svg"; avatar.alt = "";
    const body = make("div"), reply = make("div", "live-text");
    body.append(make("div", "msg-label", "Dikdik"), reply);
    li.replaceChildren(avatar, body);
    typer?.stop();
    typer = new Typewriter(reply, value => richText(value), typingMotion, followTyping);
  }
  if (onShown) typer!.finish(text, onShown); else typer!.set(text);
  if (!li.isConnected) el("message-stream").append(li);  // keep it last
  el("working-label").textContent = "Writing";
}
/** Keep the newest text in view while it is typed, unless the reader has scrolled up. */
function followTyping(paint: () => void): void {
  const thread = el("thread"), stick = nearBottom(thread);
  paint();
  if (stick) thread.scrollTop = thread.scrollHeight;
}
/** The typing caught up with the finished message: show it, then everything that came after it. */
function releaseHeld(id: string): void {
  if (heldReply === null) return;
  heldReply = null;
  const events = heldEvents, ended = heldEnd;
  heldEvents = []; heldEnd = false;
  showLiveReply("");
  for (const record of events) handleStreamEvent(id, record);
  if (ended) endStream();
}
function startStream(id: string): void {
  // The stream rides on the session cookie; a pasted token keeps 1-second polling instead.
  if (typeof globalThis.EventSource !== "function" || token || liveTask === id) return;
  stopStream();
  liveTask = id;
  const source = new EventSource(`/api/tasks/${encodeURIComponent(id)}/stream?after=${liveSeq}`);
  live = source;
  source.addEventListener("task", event => {
    if (id !== selected) return stopStream();
    const record = JSON.parse((event as MessageEvent).data) as TaskEvent;
    if (record.seq <= liveSeq) return;  // a reconnect replays from the start
    liveSeq = record.seq;
    if (heldReply !== null) { heldEvents.push(record); return; }
    const content = record.kind === "agent_message" && typeof record.data?.content === "string" ? record.data.content as string : "";
    if (content.trim() && typingMotion() && !globalThis.document?.hidden) {
      // Type the finished message out (continuing what streamed in), then show it.
      replyPaint.cancel(); pendingReply = "";
      heldReply = content; heldEvents = [record];
      showLiveReply(content, () => releaseHeld(id));
      return;
    }
    handleStreamEvent(id, record);
  });
  source.addEventListener("delta", event => {
    if (id !== selected) return stopStream();
    pendingReply = (JSON.parse((event as MessageEvent).data) as { text: string }).text;
    if (heldReply === null) replyPaint.schedule();
  });
  source.addEventListener("thinking", event => {
    if (id !== selected) return stopStream();
    const text = (JSON.parse((event as MessageEvent).data) as { text?: unknown }).text;
    liveThought = typeof text === "string" ? text : "";
    renderLiveThinking();
  });
  source.addEventListener("end", () => { if (heldReply !== null) heldEnd = true; else endStream(); });
  source.onerror = () => { if (source.readyState === EventSource.CLOSED || liveTask !== id) { typer?.flush(); stopStream(); watching = true; } };
}
function endStream(): void {
  streamPaint.flush();
  terminalPaint.flush();
  stopStream();
  watching = true;
  void observe();  // pick up the final result, diff and history
}
function handleStreamEvent(id: string, record: TaskEvent): void {
    liveEvents.push(record);
    if (record.kind === "agent_message" || record.kind === "agent_tool") { replyPaint.cancel(); pendingReply = ""; showLiveReply(""); }
    followAgentFiles(record);
    streamPaint.schedule();
    if (record.kind === "terminal_command" || record.kind === "terminal_output" || isTerminal(record.kind)) terminalPaint.schedule();
    if (record.kind === "browser_started") autoOpenBrowser([record]);
    if (record.kind === "browser_started" || record.kind === "browser_result") renderBrowser();
    if (record.kind === "live_preview") { livePath = ""; void refreshLive(); }
    if (record.kind === 'plan_updated') { void loadPlan(id); void loadPlans().catch(() => undefined); }
    if (record.kind === 'task_tracker') { renderChecklist(); renderRunPlan(); }
    if (record.kind === "agent_model" && record.data?.phase === "start") liveThought = "";
    if ((record.kind === "agent_model" || record.kind === "running") && canvasTab === "usage" && !el("canvas").hidden) renderUsage();
    if (record.kind === "running" || isTerminal(record.kind)) {
      setState(record.kind);
      selectedState = record.kind;
      renderPlanner();
      void loadHistory();
      if (isTerminal(record.kind)) { chime(); void refreshFiles(); }
    }
    if (record.kind === "running") { el("working").hidden = false; el("working-label").textContent = "Working"; button("cancel").disabled = false; }
    else if (isTerminal(record.kind)) { el("working").hidden = true; button("cancel").disabled = true; }
}

async function observe(force = false): Promise<void> {
  if (force) { viewEpoch++; watching = true; }
  if (polling) { observeQueued = true; return; }
  if (!selected || !watching || liveTask === selected) return;
  polling = true;
  const id = selected, epoch = viewEpoch;
  try {
    const task = await api<Task>("/api/tasks/" + id);
    if (id !== selected || epoch !== viewEpoch) return;
    liveEvents = [...task.events] as TaskEvent[];
    liveObjective = task.request.objective;
    liveSeq = liveEvents.reduce((max, event) => Math.max(max, event.seq ?? 0), 0);
    el("chat-title").textContent = conversationLabel({ ...task, objective: task.request.objective, title: lastTasks.find(item => item.id === id)?.title ?? "" });
    setTitle(el("chat-title").textContent ?? "");
    setState(task.state);
    selectedState = task.state;
    parentTask = typeof task.request.parent_task === 'string' ? task.request.parent_task : null;
    taskRequest = task.request;
    if (!observedTaskMode) {
      if (task.request.mode === 'plan') select('mode').value = 'plan';
      else if (select('mode').value === 'plan') select('mode').value = 'agent';
      observedTaskMode = task.request.mode || 'unknown'; syncMode(); syncComposer();
      // Opening a conversation shows its own tab (a chat from search, a notification or a link).
      const openKind = task.request.mode === 'chat' ? 'chat' : 'code';
      if (openKind !== conversationMode.kind()) conversationMode.set(openKind, false); else applyConversationMode();
    }
    renderTerminal();
    autoOpenBrowser(liveEvents);
    renderBrowser();
    if (canvasTab === "usage") renderUsage();
    renderChecklist();
    // A plan is secondary to the conversation. Its request must never hold up
    // the first message paint or prevent the event stream from connecting.
    void loadPlan(id).catch(() => undefined);
    button("cancel").disabled = isTerminal(task.state);
    const messages = eventsToChat(task.events as TaskEvent[], task.request.objective);
    lastMessages = messages;
    renderMessageStream(messages);
    el("working").hidden = isTerminal(task.state);
    el("working-label").textContent = task.state === "queued" ? "Queued" : "Working";
    renderRunState();
    renderReview(task.id, task.state, task.result);
    syncApplyBar();
    const known = lastTasks.find(item => item.id === id);
    if (isTerminal(task.state) || (known && known.state !== task.state)) await loadHistory();
    if (id !== selected || epoch !== viewEpoch) return;
    const toolsRunning = runningTerminalCommands(liveEvents).length > 0 || browserView(liveEvents).status === "running" || browserOpening?.task === id;
    if (isTerminal(task.state) && !toolsRunning) { watching = false; maybeTitle(id, task.state); }
    else startStream(id);
  } catch (error) {
    if (error instanceof Error) message(error.message, true);
  } finally { polling = false; if (observeQueued) { observeQueued = false; void observe(); } }
}

// --- sign-in and panels ---------------------------------------------------
function twoPanes(...loaders: (() => Promise<void>)[]): () => Promise<void> {
  return async () => { await Promise.all(loaders.map(load => load())); };
}
let refreshPanels: Record<string, () => Promise<void>> = {};

async function connect(): Promise<void> {
  // The project's file list fills in when it arrives: a large project must not hold the workspace back.
  void project().catch(error => {
    if (!(error instanceof RequestError && error.status === 401)) message(error instanceof Error ? error.message : String(error), true);
  });
  await loadHistory();
  void refreshSsh();
  void loadModel().catch(() => undefined);
  void loadAgents().catch(() => undefined);
  el("boot").hidden = true;
  el("connect-view").hidden = true;
  el("workspace").hidden = false;
  if (!connected) {
    connected = true;
    Object.assign(refreshPanels, {  // keeps the loaders registered at start-up (Platform, ACP, Apps)
      models: twoPanes(providersPane(el("panel-providers"), { ...paneDeps, takeProvider: () => { const id = pendingProvider; pendingProvider = null; return id; } }),
        modelsPane(el("panel-profiles"), paneDeps)),
      research: researchPane(el("panel-research"), paneDeps),
      secrets: keysPane(el("panel-secrets"), paneDeps),
      skills: skillsPane(el("panel-skills"), { ...paneDeps, useSkill }),
      memory: memoryPane(el("panel-memory"), paneDeps),
      plugins: pluginsPane(el("panel-plugins"), { ...paneDeps, startTask: startWithPrompt }),
      mcp: mcpPane(el("panel-mcp"), paneDeps),
    });
  }
  textarea("objective").focus?.();
  const linked = globalThis.location ? new URLSearchParams(globalThis.location.search).get("task") : null;
  if (linked && !selected && lastTasks.some(task => task.id === linked)) selectTask(linked);
  else await composerDrafts.select(selected ?? 'home');
  void observe();
  void loadAppSettings().catch(() => undefined);
  void loadExposedSecrets();
  routeSettings();
}
function showSignIn(): void {
  el("boot").hidden = true;
  el("workspace").hidden = true;
  el("connect-view").hidden = false;
}
async function startSession(value: string): Promise<boolean> {
  try { await request<{ signed_in: boolean }>("/api/session", "POST", { token: value }); return true; }
  catch (error) { message(error instanceof Error ? error.message : "Sign-in failed", true); return false; }
}
async function boot(): Promise<void> {
  applyConversationMode();
  const loc = globalThis.location;
  const match = loc ? /^#token=([\w-]+)$/.exec(loc.hash) : null;
  if (match && loc) {
    globalThis.history?.replaceState(null, "", loc.pathname + loc.search);  // keep the secret out of the address bar
    await startSession(match[1] ?? "");
  } else {
    // Local mode: try to auto-sign-in without a token (CSRF-protected by SameSite).
    try { await request<{ signed_in: boolean }>("/api/session/local", "POST", {}); }
    catch { /* remote mode or not local: the sign-in page handles it */ }
  }
  try { await connect(); }
  catch (error) {
    if (error instanceof RequestError && error.status === 401) showSignIn();
    else { showSignIn(); message(error instanceof Error ? error.message : "Dikdik is not reachable", true); }
  }
}

el("connect-form").addEventListener("submit", async event => {
  event.preventDefault();
  const value = input("token").value.trim().replace(/^.*#token=/, "");
  token = value;
  try {
    await startSession(value);  // remembered by the browser from now on
    await connect();
    input("token").value = "";
    message("Signed in. This browser will stay signed in.");
  } catch (error) { token = ""; message(error instanceof Error ? error.message : "Connection failed", true); }
});

// --- layout: sidebar, canvas, settings ------------------------------------
function setSidebarCollapsed(collapsed: boolean): void {
  setClass(el("workspace"), "sidebar-collapsed", collapsed);
  el("show-sidebar").hidden = true;  // the title bar's own button toggles the sidebar
  const label = collapsed ? "Show sidebar" : "Hide sidebar";
  el("toggle-sidebar").setAttribute("aria-label", label); el("toggle-sidebar").title = label;
  storageSet("dikdik.sidebar", collapsed ? "collapsed" : "open");
}
function closeSidebarDrawer(): void { setClass(el("workspace"), "sidebar-open", false); }
/** Where the sidebar opens as a drawer over the page: a phone, or a narrow window with a panel open. */
function sidebarIsDrawer(): boolean {
  return wide("(max-width: 760px)") || (wide("(max-width: 1100px)") && !el("canvas").hidden);
}
function toggleSidebar(): void {
  const app = el("workspace");
  if (sidebarIsDrawer()) setClass(app, "sidebar-open", !app.className.includes("sidebar-open"));
  else setSidebarCollapsed(!app.className.includes("sidebar-collapsed"));
}
el("toggle-sidebar").addEventListener("click", toggleSidebar);
el("show-sidebar").addEventListener("click", () => setSidebarCollapsed(false));
el("toggle-sidebar-mobile").addEventListener("click", () => setClass(el("workspace"), "sidebar-open", true));
el("scrim").addEventListener("click", closeSidebarDrawer);
if (storageGet("dikdik.sidebar") === "collapsed") setSidebarCollapsed(true);

el("toggle-canvas").addEventListener("click", () => {
  if (el("canvas").hidden === true || canvasTab !== "changes") openCanvas("changes"); else setCanvas(false);
});
// Terminal, Browser and Files in the title bar: each opens its panel, or closes it when it is showing.
for (const id of ["open-terminal", "open-browser", "open-files"]) {
  el(id).addEventListener("click", () => {
    const panel = el(id).dataset?.panel ?? "files";
    if (!el("canvas").hidden && (canvasTab === panel || panel === "files" && canvasTab === "git")) setCanvas(false);
    else openCanvas(panel);
  });
}

// --- the desktop window's own title bar ---------------------------------------------
// In the Windows desktop app the title bar above is the window's title bar: WebView2 treats it
// as the drag region (CSS app-region), and these buttons call the app's only window functions.
interface WindowControlsApi {
  window_state(): Promise<{ custom_title_bar: boolean; maximized: boolean }>;
  minimize(): Promise<void>; toggle_maximize(): Promise<boolean>; close(): Promise<void>;
}
function windowApi(): WindowControlsApi | null {
  const api = (globalThis as { pywebview?: { api?: Partial<WindowControlsApi> } }).pywebview?.api;
  return api && typeof api.window_state === "function" ? api as WindowControlsApi : null;
}
let windowChromeReady = false;
async function setupWindowChrome(): Promise<void> {
  const api = windowApi();
  if (!api || windowChromeReady) return;
  let state;
  try { state = await api.window_state(); } catch { return; }
  if (!state?.custom_title_bar) return;
  windowChromeReady = true;
  document.documentElement.classList.add("custom-chrome");
  el("window-controls").hidden = false;
  const showMaximized = (maximized: boolean): void => {
    setClass(el("window-controls"), "is-maximized", maximized);
    const label = maximized ? "Restore" : "Maximize";
    el("window-maximize").setAttribute("aria-label", label); el("window-maximize").title = label;
  };
  showMaximized(state.maximized);
  el("window-minimize").addEventListener("click", () => { void api.minimize(); });
  el("window-maximize").addEventListener("click", () => { void api.toggle_maximize().then(showMaximized); });
  el("window-close").addEventListener("click", () => { void api.close(); });
  // Snap, a double-click on the title bar or the keyboard can change the size too.
  let pending: ReturnType<typeof setTimeout> | undefined;
  globalThis.addEventListener?.("resize", () => {
    if (pending !== undefined) clearTimeout(pending);
    pending = setTimeout(() => { void api.window_state().then(next => showMaximized(next.maximized)).catch(() => {}); }, 120);
  });
}
globalThis.addEventListener?.("pywebviewready", () => { void setupWindowChrome(); });
void setupWindowChrome();
el("apply").addEventListener("click", () => { void applyChanges(); });
el("apply-cancel").addEventListener("click", () => { applyStep = "idle"; syncApplyBar(); });
el("apply-commit").addEventListener("click", () => openCanvas("git"));
el("file-search").addEventListener("input", renderFileList);
el("copy-file").addEventListener("click", () => { void copyText(fileText, el("copy-file") as HTMLButtonElement); });
if (typeof el("canvas").querySelectorAll === "function") {
  for (const tab of el("canvas").querySelectorAll<HTMLElement>(".canvas-tab")) tab.addEventListener("click", () => openCanvas(tab.dataset.tab ?? "changes"));
  for (const node of el("file-version").querySelectorAll<HTMLElement>("button")) node.addEventListener("click", () => { if (openFile) void showFile(openFile, node.dataset.version ?? "workspace"); });
}
el("close-canvas").addEventListener("click", () => setCanvas(false));
el("copy-diff").addEventListener("click", () => { void copyText(renderedDiff, el("copy-diff") as HTMLButtonElement); });
el("review-prev").addEventListener("click", () => stepReviewFile(-1));
el("review-next").addEventListener("click", () => stepReviewFile(1));
el("new-task").addEventListener("click", newTask);
el("task-search").addEventListener("input", renderHistory);
el("filter-toggle").addEventListener("click", () => { filtersOpen = !filtersOpen; renderHistory(); });
el("show-archived").addEventListener("click", () => { showArchived = !showArchived; renderHistory(); });
el("task-actions").addEventListener("click", () => { if (selected) openTaskMenu(selected, el("task-actions")); });
if (typeof el("task-menu").querySelectorAll === "function") {
  for (const node of el("task-menu").querySelectorAll<HTMLButtonElement>("button")) node.addEventListener("click", () => { void runMenuAction(node.dataset.action ?? ""); });
}
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", event => {
    const menu = el("task-menu");
    if (!menu.hidden && event.target instanceof Node && !menu.contains(event.target) && !(event.target as HTMLElement).closest?.(".conv-more, #task-actions")) closeTaskMenu();
  });
}
el("thread").addEventListener("scroll", () => {
  setClass(el("main"), "scrolled", el("thread").scrollTop > 4);
});

function applyTheme(theme: string): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  if (theme === "light" || theme === "dark") root.dataset.theme = theme;
  else delete root.dataset.theme;
  refreshFileIcons();
  announceTheme();
}
const themeSelect = el("theme") as HTMLSelectElement;
const savedTheme = storageGet("dikdik.theme") ?? "system";
applyTheme(savedTheme);
themeSelect.value = savedTheme;
themeSelect.addEventListener("change", () => {
  storageSet("dikdik.theme", themeSelect.value);
  applyTheme(themeSelect.value);
});

const PANE_TITLES: Record<string, string> = { general: "General", models: "Models", research: "Web research", agents: "Agents", secrets: "API keys", skills: "Skills", memory: "Memory", plugins: "Plugins", mcp: "MCP servers", automations: "Automations", platform: "Platform", acp: "ACP agents", apps: "Apps", git: "Git" };

// --- automations ----------------------------------------------------------
let automations: Automation[] = [];
function syncAutoForm(): void {
  const kind = (el("auto-kind") as HTMLSelectElement).value;
  const daily = kind === "daily";
  el("auto-daily").hidden = !daily;
  el("auto-minutes").hidden = kind !== "interval";
  el("auto-cron").hidden = kind !== "cron";
  el("auto-timezone").hidden = kind !== "cron";
  el("auto-event-repo").hidden = kind !== "event";
  el("auto-event-ref").hidden = kind !== "event";
  const agent = (el("auto-mode") as HTMLSelectElement).value === "agent";
  const picker = el("auto-profile") as HTMLSelectElement;
  picker.hidden = !agent || !agentProfiles.length;
  if (picker.options && picker.options.length !== agentProfiles.length + 1) {
    const first = make("option", "", "Default agent");
    first.value = "";
    picker.replaceChildren(first, ...agentProfiles.map(profile => { const option = make("option", "", profile.name); option.value = profile.id; return option; }));
  }
}
function fillAutoForm(auto: Automation | null): void {
  const field = (id: string) => el(id) as HTMLInputElement;
  field("auto-id").value = auto?.id ?? "";
  field("auto-name").value = auto?.name ?? "";
  (el("auto-objective") as HTMLTextAreaElement).value = auto?.objective ?? "";
  const kind = !auto || "daily_at" in auto.schedule ? "daily" : "interval_seconds" in auto.schedule ? "interval" : "cron" in auto.schedule ? "cron" : "event";
  (el("auto-kind") as HTMLSelectElement).value = kind;
  field("auto-daily").value = auto && "daily_at" in auto.schedule ? auto.schedule.daily_at : "07:00";
  field("auto-minutes").value = auto && "interval_seconds" in auto.schedule ? String(Math.round(auto.schedule.interval_seconds / 60)) : "60";
  field("auto-cron").value = auto && "cron" in auto.schedule ? auto.schedule.cron : "0 9 * * 1-5";
  field("auto-timezone").value = auto && "cron" in auto.schedule ? auto.schedule.timezone : "local";
  field("auto-event-repo").value = auto && "event" in auto.schedule ? auto.schedule.event.repository : ".";
  field("auto-event-ref").value = auto && "event" in auto.schedule ? auto.schedule.event.ref : "HEAD";
  (el("auto-repositories") as HTMLTextAreaElement).value = auto?.repositories.join("\n") ?? "";
  field("auto-timeout").value = String(auto?.timeout_seconds ?? 1800);
  (el("auto-mode") as HTMLSelectElement).value = auto?.run?.mode ?? "agent";
  syncAutoForm();
  (el("auto-profile") as HTMLSelectElement).value = auto?.run?.agent_profile ?? "";
  field("auto-external").checked = auto?.run?.approve_external ?? false;
  el("auto-save").textContent = auto ? "Save changes" : "Add automation";
  el("auto-cancel").hidden = !auto;
}
async function loadAutomations(): Promise<void> {
  try {
    automations = parseAutomations(await api<unknown>("/api/automations"));
  } catch (error) { message(error instanceof Error ? error.message : "Could not load automations", true); return; }
  syncAutoForm();
  renderAutomations();
}
function renderAutomations(): void {
  const query = (el("auto-search") as HTMLInputElement).value.trim().toLowerCase();
  const filter = (el("auto-filter") as HTMLSelectElement).value;
  const sort = (el("auto-sort") as HTMLSelectElement).value;
  const visible = automations.filter(auto => (!query || `${auto.name} ${auto.objective}`.toLowerCase().includes(query)) &&
    (filter === "all" || filter === "enabled" && auto.enabled || filter === "disabled" && !auto.enabled || filter === "failed" && (!!auto.failures || auto.last_state === "needs_setup")));
  visible.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "next" ? Number(a.next_run ?? Infinity) - Number(b.next_run ?? Infinity) : b.updated - a.updated);
  el("auto-stats").replaceChildren(
    make("span", "auto-stat", `${automations.length} total`), make("span", "auto-stat", `${automations.filter(item => item.enabled).length} enabled`),
    make("span", "auto-stat", `${automations.filter(item => item.failures || item.last_state === "needs_setup").length} need attention`));
  el("auto-list").replaceChildren(...visible.map(auto => {
    const row = make("li", "m4-row");
    const head = make("p", "m4-title");
    const state = auto.last_state ?? "";
    head.append(make("span", "m4-strong", auto.name));
    if (state) head.append(make("span", `auto-state state-${state}`, state === "needs_setup" ? "needs setup" : state));
    const next = typeof auto.next_run === "number" ? new Date(auto.next_run * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
    const how = auto.run ? `${auto.run.mode === "agent" ? "Agent" : "Single proposal"} · syntax check` : "Edit to choose a mode and approvals";
    row.append(head, make("span", "m4-meta", `${describeSchedule(auto.schedule)}${auto.enabled && next ? ` · next ${next}` : ""} · ${how}${auto.failures ? ` · ${auto.failures} failed in a row` : ""}`));
    row.append(make("p", "m4-objective", auto.objective));
    const actions = make("span", "m4-actions");
    const toggle = make("input");
    toggle.type = "checkbox"; toggle.checked = auto.enabled;
    toggle.setAttribute("aria-label", `Enable ${auto.name}`);
    toggle.onchange = async () => {
      try { await request(`/api/automations/${auto.id}`, "PATCH", { enabled: toggle.checked }); await loadAutomations(); }
      catch (error) { toggle.checked = !toggle.checked; message(error instanceof Error ? error.message : "Could not update", true); }
    };
    const enabled = make("label", "check");
    enabled.append(toggle, make("span", "", "On"));
    const runNow = make("button", "secondary", "Run now");
    runNow.type = "button";
    runNow.onclick = async () => {
      try {
        const started = await request<{ task_id: string }>(`/api/automations/${auto.id}/run`, "POST", {});
        (el("settings") as HTMLDialogElement).close?.();
        await loadHistory();
        selectTask(started.task_id);
      } catch (error) { message(error instanceof Error ? error.message : "Could not start a run", true); }
    };
    const edit = make("button", "secondary", "Edit");
    edit.type = "button";
    edit.onclick = () => fillAutoForm(auto);
    const runsButton = make("button", "secondary", "Runs");
    runsButton.type = "button";
    const runs = make("ol", "auto-runs");
    runsButton.onclick = async () => {
      if (runs.childElementCount) { runs.replaceChildren(); return; }
      try {
        const list = parseRunSummaries(await api<unknown>(`/api/automations/${auto.id}/runs`));
        runs.replaceChildren(...(list.length ? list.slice(0, 20).map(run => {
          const item = make("li");
          const open = make("button");
          open.type = "button";
          open.append(make("span", `auto-state state-${run.state}`, run.state), make("span", "", run.created ? new Date(run.created * 1000).toLocaleString() : run.id.slice(0, 8)));
          open.onclick = () => { (el("settings") as HTMLDialogElement).close?.(); selectTask(run.id); };
          const logs = make("button", "ghost", "Logs");
          logs.type = "button";
          logs.onclick = async event => {
            event.stopPropagation();
            try {
              const detail = await api<Record<string, unknown>>(`/api/automations/${auto.id}/runs/${run.id}`);
              const pre = make("pre", "auto-log", JSON.stringify(detail, null, 2));
              const old = item.querySelector(".auto-log"); if (old) old.remove(); else item.append(pre);
            } catch (error) { message(error instanceof Error ? error.message : "Could not load run logs", true); }
          };
          item.append(open, logs);
          return item;
        }) : [make("li", "hint", "No runs yet.")]));
      } catch (error) { message(error instanceof Error ? error.message : "Could not load runs", true); }
    };
    const remove = make("button", "secondary", "Delete");
    remove.type = "button";
    remove.onclick = async () => {
      try { await request(`/api/automations/${auto.id}`, "DELETE"); await loadAutomations(); } catch (error) { message(error instanceof Error ? error.message : "Delete failed", true); }
    };
    const exportButton = make("button", "secondary", "Export");
    exportButton.type = "button";
    exportButton.onclick = async () => {
      try {
        const payload = await api<unknown>(`/api/automations/${auto.id}/export`);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
        link.download = `${auto.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "automation"}.json`; link.click(); URL.revokeObjectURL(link.href);
      } catch (error) { message(error instanceof Error ? error.message : "Could not export", true); }
    };
    actions.append(enabled, runNow, edit, runsButton, exportButton, remove);
    row.append(actions, runs);
    return row;
  }));
  if (!visible.length) el("auto-list").replaceChildren(make("li", "hint", automations.length ? "No automations match this view." : "No automations yet."));
}
for (const id of ["auto-kind", "auto-mode"]) el(id).addEventListener("change", syncAutoForm);
for (const id of ["auto-search", "auto-filter", "auto-sort"]) el(id).addEventListener(id === "auto-search" ? "input" : "change", renderAutomations);
el("auto-cancel").addEventListener("click", () => fillAutoForm(null));
function autoFormBody(source?: "custom" | "template") {
  const field = (id: string) => el(id) as HTMLInputElement;
  return buildAutomation({
    name: field("auto-name").value, objective: (el("auto-objective") as HTMLTextAreaElement).value,
    scheduleKind: (el("auto-kind") as HTMLSelectElement).value as "daily" | "interval" | "cron" | "event",
    intervalMinutes: field("auto-minutes").value, dailyAt: field("auto-daily").value,
    cron: field("auto-cron").value, timezone: field("auto-timezone").value,
    eventRepository: field("auto-event-repo").value, eventRef: field("auto-event-ref").value,
    repositories: (el("auto-repositories") as HTMLTextAreaElement).value, timeoutSeconds: field("auto-timeout").value,
    mode: (el("auto-mode") as HTMLSelectElement).value, verification: "syntax",
    approveExternal: field("auto-external").checked, approveExecution: false,
    agentProfile: (el("auto-profile") as HTMLSelectElement).value, ...(source ? { source } : {}),
  });
}
el("auto-form").addEventListener("submit", async event => {
  event.preventDefault();
  const field = (id: string) => el(id) as HTMLInputElement;
  try {
    const body = autoFormBody();
    const id = field("auto-id").value;
    await request(id ? `/api/automations/${id}` : "/api/automations", id ? "PATCH" : "POST", body);
    message(id ? "Automation saved." : "Automation added.");
    fillAutoForm(null);
    await loadAutomations();
  } catch (error) { message(error instanceof Error ? error.message : "Could not save the automation", true); }
});
el("auto-draft").addEventListener("click", async () => {
  try {
    const body = autoFormBody();
    await request("/api/automations/drafts", "POST", { name: body.name, spec: body });
    message("Automation draft saved.");
  } catch (error) { message(error instanceof Error ? error.message : "Could not save the draft", true); }
});
el("auto-templates").addEventListener("click", async () => {
  const list = el("auto-template-list");
  if (!list.hidden) { list.hidden = true; return; }
  try {
    const templates = await api<unknown>("/api/automations/templates");
    if (!Array.isArray(templates)) throw new Error("Template response is invalid.");
    list.replaceChildren(...templates.flatMap(value => {
      if (typeof value !== "object" || value === null) return [];
      const item = value as Record<string, unknown>, spec = item.spec as Record<string, unknown> | undefined;
      if (!spec || typeof item.name !== "string") return [];
      const card = make("article", "auto-template"); card.append(make("h4", "", item.name), make("p", "hint", typeof item.description === "string" ? item.description : ""));
      const use = make("button", "secondary small", "Use template"); use.type = "button";
      use.onclick = () => {
        fillAutoForm(null);
        (el("auto-name") as HTMLInputElement).value = typeof spec.name === "string" ? spec.name : "";
        (el("auto-objective") as HTMLTextAreaElement).value = typeof spec.objective === "string" ? spec.objective : "";
        const schedule = spec.schedule as Record<string, unknown> | undefined;
        if (schedule?.daily_at) (el("auto-kind") as HTMLSelectElement).value = "daily", (el("auto-daily") as HTMLInputElement).value = String(schedule.daily_at);
        else if (schedule?.cron) (el("auto-kind") as HTMLSelectElement).value = "cron", (el("auto-cron") as HTMLInputElement).value = String(schedule.cron), (el("auto-timezone") as HTMLInputElement).value = String(schedule.timezone ?? "local");
        else if (schedule?.event) { const event = schedule.event as Record<string, unknown>; (el("auto-kind") as HTMLSelectElement).value = "event"; (el("auto-event-repo") as HTMLInputElement).value = String(event.repository ?? "."); (el("auto-event-ref") as HTMLInputElement).value = String(event.ref ?? "HEAD"); }
        else if (schedule?.interval_seconds) (el("auto-kind") as HTMLSelectElement).value = "interval", (el("auto-minutes") as HTMLInputElement).value = String(Number(schedule.interval_seconds) / 60);
        (el("auto-timeout") as HTMLInputElement).value = String(spec.timeout_seconds ?? 1800); syncAutoForm(); list.hidden = true;
      };
      card.append(use); return [card];
    })); list.hidden = false;
  } catch (error) { message(error instanceof Error ? error.message : "Could not load templates", true); }
});
function autoGitBody(): Record<string, string> {
  const value = (id: string) => (el(id) as HTMLInputElement).value.trim();
  return { repository: value("auto-git-repository"), directory: value("auto-git-directory"), branch: value("auto-git-branch"), remote: value("auto-git-remote") };
}
async function loadAutoGit(preview = false): Promise<void> {
  const raw = await api<unknown>(preview ? "/api/automations/git-sync/status" : "/api/automations/git-sync");
  if (typeof raw !== "object" || raw === null) throw new Error("Git sync response is invalid.");
  const data = raw as Record<string, unknown>;
  for (const [id, key] of [["auto-git-repository", "repository"], ["auto-git-directory", "directory"], ["auto-git-branch", "branch"], ["auto-git-remote", "remote"]] as const) {
    if (typeof data[key] === "string") (el(id) as HTMLInputElement).value = data[key];
  }
  const status = el("auto-git-status");
  if (preview) {
    const pending = typeof data.pending === "number" ? data.pending : 0;
    const changed = Array.isArray(data.changed) ? data.changed.length : 0, deleted = Array.isArray(data.deleted) ? data.deleted.length : 0;
    status.textContent = pending ? `${pending} pending · ${changed} changed · ${deleted} deleted` : "Everything is in sync.";
  } else status.textContent = data.configured === true ? "Configuration saved. Preview to inspect pending files." : "Save this configuration to preview pending files.";
}
el("auto-git").addEventListener("click", async () => {
  const panel = el("auto-git-form"); panel.hidden = !panel.hidden;
  if (!panel.hidden) try { await loadAutoGit(); } catch (error) { message(error instanceof Error ? error.message : "Could not load Git sync", true); }
});
el("auto-git-form").addEventListener("submit", async event => {
  event.preventDefault();
  try { await request("/api/automations/git-sync", "PATCH", autoGitBody()); message("Git sync configuration saved."); await loadAutoGit(true); }
  catch (error) { message(error instanceof Error ? error.message : "Could not save Git sync", true); }
});
el("auto-git-preview").addEventListener("click", async () => {
  try { await loadAutoGit(true); } catch (error) { message(error instanceof Error ? error.message : "Could not preview Git sync", true); }
});
el("auto-git-sync").addEventListener("click", async () => {
  const approval = el("auto-git-push") as HTMLInputElement;
  try {
    const result = await request<Record<string, unknown>>("/api/automations/git-sync/sync", "POST", { approve_push: approval.checked });
    message(result.pushed === true ? "Automation sync committed and pushed." : result.committed === true ? "Automation sync committed locally." : "Automation definitions already matched Git.");
    await loadAutoGit(true);
  } catch (error) { message(error instanceof Error ? error.message : "Automation Git sync failed", true); }
  finally { approval.checked = false; }
});
el("auto-import").addEventListener("click", () => (el("auto-import-file") as HTMLInputElement).click());
el("auto-import-file").addEventListener("change", async () => {
  const input = el("auto-import-file") as HTMLInputElement, file = input.files?.[0]; if (!file) return;
  try { await request("/api/automations/import", "POST", JSON.parse(await file.text())); message("Automation imported disabled for review."); await loadAutomations(); }
  catch (error) { message(error instanceof Error ? error.message : "Could not import", true); }
  finally { input.value = ""; }
});

function showPane(name: string): void {
  if (name === "general") void loadBrowserSettings().catch(error => message(error instanceof Error ? error.message : "Could not load browser setting", true));
  const dialog = el("settings");
  for (const tab of dialog.querySelectorAll<HTMLElement>(".settings-tab")) tab.setAttribute("aria-selected", String(tab.dataset.pane === name));
  for (const pane of dialog.querySelectorAll<HTMLElement>(".settings-pane")) pane.hidden = pane.dataset.pane !== name;
  el("settings-pane-title").textContent = PANE_TITLES[name] ?? "Settings";
  settingsHash(name);
  if (name === "automations") { void loadAutomations(); void loadAgents().catch(() => undefined); }
  if (name === "agents") { void loadAgents().catch(() => undefined); void loadAgentModels().catch(() => undefined); }
  void refreshPanels[name]?.();
}
function openSettings(pane: string, hub = false): void {
  const dialog = el("settings") as HTMLDialogElement;
  settingsHub(hub && wide("(max-width: 760px)"));
  if (typeof dialog.showModal === "function" && !dialog.open) dialog.showModal();
  showPane(pane);
  closeSidebarDrawer();
  void loadAppSettings().catch(() => undefined);
}
el("open-settings").addEventListener("click", () => openSettings("general", true));
el("model-pill").addEventListener("click", event => { event.stopPropagation(); void openModelMenu(); });
// Profiles or keys may have changed while settings were open.
el("settings").addEventListener("close", () => { settingsHash(null); });
el("settings").addEventListener("close", () => { void loadModel().catch(() => undefined); void loadAgents().catch(() => undefined); void ensureLists(true); });
el("skill-form").addEventListener("submit", async event => {
  event.preventDefault();
  try {
    await request("/api/skills", "POST", {
      name: (el("skill-name") as HTMLInputElement).value, scope: (el("skill-scope") as HTMLSelectElement).value,
      description: (el("skill-description") as HTMLInputElement).value, content: (el("skill-content") as HTMLTextAreaElement).value,
    });
    for (const id of ["skill-name", "skill-description", "skill-content"]) (el(id) as HTMLInputElement).value = "";
    message("Skill added. The agent will read it from the next task.");
    await refreshPanels.skills?.();
  } catch (error) { message(error instanceof Error ? error.message : "Could not add the skill", true); }
});
el("close-settings").addEventListener("click", () => (el("settings") as HTMLDialogElement).close());
if (typeof el("settings").querySelectorAll === "function") {
  for (const tab of el("settings").querySelectorAll<HTMLElement>(".settings-tab")) tab.addEventListener("click", () => { settingsHub(false); showPane(tab.dataset.pane ?? "general"); });
}

if (typeof document.addEventListener === "function") {
  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && select('mode').value === 'plan' && !textarea('objective').value.trim()) { event.preventDefault(); void buildReviewedPlan(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); togglePalette(); }
    else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") { event.preventDefault(); newTask(); }
    else if (event.key === "Escape" && !el("task-menu").hidden) closeTaskMenu();
    else if (event.key === "Escape" && !el("canvas").hidden && !(el("settings") as HTMLDialogElement).open) setCanvas(false);
  });
}

// --- composer / task submission -------------------------------------------
function autosize(): void {
  syncSend();
  const area = textarea("objective");
  if (!area.style) return;
  const maximum = composerMaximum(globalThis.innerHeight || 900, Math.max(0, (el('task-form').offsetHeight || 0) - (area.offsetHeight || 0)));
  area.style.maxHeight = `${maximum}px`;
  area.style.height = "auto";
  const height = composerSize.fit(area.value, area.scrollHeight, maximum);
  area.style.height = `${height}px`;
  el('composer-resize').setAttribute('aria-valuenow', String(Math.round(height)));
  el('composer-resize').setAttribute('aria-valuemax', String(Math.round(maximum)));
}
let composerDrag: { pointer: number; y: number; height: number } | null = null;
const composerGrip = el('composer-resize');
function resizeComposer(height: number): void {
  const area = textarea('objective');
  const maximum = composerMaximum(globalThis.innerHeight || 900, Math.max(0, el('task-form').offsetHeight - area.offsetHeight));
  composerSize.resize(height, maximum); autosize();
}
composerGrip.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || textarea('objective').disabled) return;
  event.preventDefault();
  composerDrag = { pointer: event.pointerId, y: event.clientY, height: textarea('objective').getBoundingClientRect().height };
  composerGrip.setPointerCapture(event.pointerId); composerGrip.blur();
});
composerGrip.addEventListener('pointermove', event => {
  if (composerDrag?.pointer !== event.pointerId) return;
  resizeComposer(composerDrag.height + composerDrag.y - event.clientY);
});
function endComposerDrag(event: PointerEvent): void {
  if (composerDrag?.pointer !== event.pointerId) return;
  composerDrag = null;
  if (composerGrip.hasPointerCapture(event.pointerId)) composerGrip.releasePointerCapture(event.pointerId);
}
composerGrip.addEventListener('pointerup', endComposerDrag);
composerGrip.addEventListener('pointercancel', endComposerDrag);
composerGrip.addEventListener('lostpointercapture', () => { composerDrag = null; });
composerGrip.addEventListener('keydown', event => {
  if (textarea('objective').disabled) return;
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    event.preventDefault(); resizeComposer(textarea('objective').getBoundingClientRect().height + (event.key === 'ArrowUp' ? 24 : -24));
  } else if (event.key === 'Home') { event.preventDefault(); composerSize.reset(); autosize(); }
});
composerGrip.addEventListener('dblclick', () => { composerSize.reset(); autosize(); });
globalThis.addEventListener?.('resize', autosize);
el('draft-conflict').addEventListener('toggle', autosize);
// --- Chat vs Code: state and selector wiring live in ./conversation-mode ------------
const conversationMode = createConversationMode({
  select, input, el, setClass, applyRunMode, syncComposer, newTask, message,
  selectedKind: () => {
    if (!selected) return null;
    if (observedTaskMode) return observedTaskMode === 'chat' ? 'chat' : 'code';
    const summary = lastTasks.find(task => task.id === selected);
    return summary && isChatConversation(summary) ? 'chat' : 'code';
  },
  refresh: () => { renderHistory(); refreshWelcomeSuggestions(); if (!selected) el("chat-title").textContent = conversationMode.isChat() ? "New chat" : "New task"; },
});
const isChat = conversationMode.isChat;
function setOptions(open: boolean): void {
  el("options-panel").hidden = !open;
  el("options-toggle").setAttribute("aria-expanded", String(open));
  autosize();
}
function syncMode(): void {
  const mode = parseMode(select("mode").value);
  const policy = modePolicy(mode, parseVerification(select("verification").value));
  (el("offline-fields") as HTMLElement).hidden = !policy.showEdits;
  textarea("edits").disabled = !policy.showEdits;
  (el("model-fields") as HTMLElement).hidden = !policy.requiresExternal;
  (el("model-hint") as HTMLElement).hidden = mode !== "model";
  (el("agent-hint") as HTMLElement).hidden = mode !== "agent";
  if (mode === 'plan') { el('agent-hint').hidden = false; el('agent-hint').textContent = 'The planner can inspect files and write a private PLAN.md for review. It cannot execute tools or modify repository files.'; }
  (el("external-field") as HTMLElement).hidden = !policy.requiresExternal;
  input("external").disabled = !policy.requiresExternal;
  input("external").required = policy.requiresExternal && runMode() === "classic";  // else the trust question answers it
  select("verification").value = policy.verification;
  select("verification").disabled = policy.locksVerification;
  el("browser-field").hidden = mode !== "agent";
  input("browser-approval").disabled = mode !== "agent";
  const execution = policy.requiresExecution || (mode === "agent" && input("browser-approval").checked);
  el("secrets-field").hidden = !(mode === "agent" && execution && exposedSecrets > 0);
  input("secrets-approval").disabled = el("secrets-field").hidden === true;
  (el("execution-field") as HTMLElement).hidden = !execution;
  input("execution").disabled = !execution;
  input("execution").required = execution && runMode() === "classic";
  el("execution-field").title = "Runs approved commands and tests on this computer, in the project folder.";
  el("model-pill").hidden = !policy.requiresExternal;
  syncModelBanner();
  el("agent-profile-pill").hidden = !['agent','plan'].includes(mode) || !agentProfiles.length;
  if (policy.showEdits) setOptions(true);
  syncComposer();
  autosize();
}
select("mode").addEventListener("change", syncMode);
select("verification").addEventListener("change", syncMode);
el("browser-approval").addEventListener("change", syncMode);
el("options-toggle").addEventListener("click", () => setOptions(el("options-panel").hidden === true));
syncMode();
function applyConversationMode(): void { conversationMode.apply(); }
conversationMode.mount();

textarea("objective").addEventListener("input", () => { autosize(); syncSend(); composerDrafts.update(textarea('objective').value); renderSlash(); });
textarea("objective").addEventListener("keydown", (event: KeyboardEvent) => {
  if (slashKey(event)) return;
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && select('mode').value === 'plan' && !textarea('objective').value.trim()) { event.preventDefault(); void buildReviewedPlan(); return; }
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    const form = el("task-form") as HTMLFormElement;
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  }
});
if (typeof document.querySelectorAll === "function") {
  // Delegate clicks: the welcome suggestions are rendered dynamically, so
  // listen on the container and match .suggestion by closest().
  const suggestionsContainer = document.getElementById("welcome-suggestions");
  if (suggestionsContainer) {
    suggestionsContainer.addEventListener("click", event => {
      const clicked = event.target instanceof Element ? event.target.closest(".suggestion") : null;
      if (clicked instanceof HTMLButtonElement && clicked.dataset.prompt) {
        textarea("objective").value = clicked.dataset.prompt;
        composerDrafts.update(textarea('objective').value);
        autosize();
        textarea("objective").focus();
      }
    });
  }
}

// --- animated welcome greeting + adaptive suggestions (imported from ./welcome) ---
const greetingEl = document.getElementById("welcome-greeting");
if (greetingEl) startGreeting(greetingEl);

function refreshWelcomeSuggestions(): void {
  const container = document.getElementById("welcome-suggestions");
  if (!container) return;
  const facts = factsFromFiles(projectName, projectFiles, lastPythonTests);
  const suggestions = isChat() ? chatSuggestions() : suggestionsFor(facts);
  renderSuggestions(container, suggestions, prompt => {
    textarea("objective").value = prompt;
    composerDrafts.update(textarea('objective').value);
    autosize();
    textarea("objective").focus();
  });
}

// --- how Dikdik works in this project: Ask, Auto, Plan or the classic copy-then-Apply ----
type RunMode = "ask" | "auto" | "plan" | "classic";
let projectTrusted = false;
function runMode(): RunMode {
  const value = select("run-mode").value;
  return value === "ask" || value === "plan" || value === "classic" ? value : "auto";
}
const FOOTNOTES: Record<RunMode, string> = {
  ask: "Dikdik edits files in this folder and asks before running commands. Undo any turn.",
  auto: "Dikdik completes the task and runs checks without tool approval prompts. Undo any turn.",
  plan: "Plan only: Dikdik reads and plans, and changes nothing.",
  classic: "Dikdik works on an isolated copy. Your files change only when you apply.",
};
/** Ask/Auto/Plan set the classic controls underneath, so one request builder serves all four. */
function applyRunMode(): void {
  const mode = runMode();
  try { localStorage.setItem("dikdik.runMode.v2", mode); } catch { void 0; }
  document.body?.classList?.toggle("run-simple", mode !== "classic");
  select("run-mode").title = FOOTNOTES[mode];
  if (mode === "classic") return;
  select("mode").value = mode === "plan" ? "plan" : "agent";
  select("verification").value = mode === "plan" ? "syntax" : "local";
  input("external").checked = projectTrusted;
  input("execution").checked = projectTrusted && mode !== "plan";
  input("browser-approval").checked = projectTrusted && mode !== "plan";  // Ask mode still asks before each page
  syncMode();
}
/** The first message in a project asks once whether Dikdik may work in this folder. */
async function ensureTrusted(forceLocal = false): Promise<void> {
  if (isChat()) return;  // chat conversations are read-only; no trust needed
  if ((!forceLocal && runMode() === "classic") || projectTrusted) return;
  const yes = await confirmDialog(`Trust “${projectName}”?`, `Dikdik will read this folder, send what it reads to your model provider, `
    + `edit its files and run commands here (asking first as your permission mode says). You can undo each turn.`, "Trust this project");
  if (!yes) throw new Error("Dikdik only works in folders you trust. Choose Classic to work on an isolated copy instead.");
  await request("/api/projects/trust", "POST", { trusted: true });
  projectTrusted = true;
  applyRunMode();
}
select("run-mode").addEventListener("change", applyRunMode);
try {
  // The old UI persisted its implicit Ask default on startup. Migrate that once;
  // subsequent explicit choices, including Ask, remain authoritative.
  const saved = localStorage.getItem("dikdik.runMode.v2");
  const legacy = localStorage.getItem("dikdik.runMode");
  const mode = saved ?? (legacy === "plan" || legacy === "classic" ? legacy : "auto");
  select("run-mode").value = ["ask", "auto", "plan", "classic"].includes(mode) ? mode : "auto";
} catch { void 0; }

function composerRequest(text: string, goalMaxTurns?: number, mode?: Mode) {
  const openMode = selected && observedTaskMode && observedTaskMode !== "unknown" ? observedTaskMode : "";
  if (mode) { /* explicit mode wins */ }
  else if (openMode === "chat") mode = "chat";
  else if (isChat() && !selected) mode = "chat";
  if (mode === "chat") {
    // Chat mode: research, analysis, files, and commands in the chat's own folder.
    // Commands are always available in a chat; each one asks the user first.
    return buildTaskRequest({
      objective: text, mode: "chat", verification: "local",
      approveExecution: true, approveExternal: true, edits: "", approveSecrets: false,
      approveBrowser: false,
      modelProfile: modelOverride?.id, attachments: attached.map(file => file.id),
    });
  }
  const simple = runMode();
  return buildTaskRequest({
    confirmation: confirmationForRunMode(simple),
    modelProfile: modelOverride?.id, attachments: attached.map(file => file.id), goalMaxTurns,
    objective: text, mode: mode ?? parseMode(select("mode").value),
    edits: textarea("edits").value, verification: parseVerification(select("verification").value),
    approveExecution: input("execution").checked, approveExternal: input("external").checked,
    approveBrowser: input("browser-approval").checked,
    agentProfile: (el("agent-profile") as HTMLSelectElement).value ?? "",
    approveSecrets: input("secrets-approval").checked,
  });
}

// --- agent profiles -------------------------------------------------------
async function loadAgents(): Promise<void> {
  agentProfiles = await api<AgentProfile[]>("/api/agent-profiles");
  const picker = el("agent-profile") as HTMLSelectElement;
  const current = picker.value;
  picker.replaceChildren(make("option", "", "Default agent"), ...agentProfiles.map(profile => {
    const option = make("option", "", profile.name);
    option.value = profile.id;
    return option;
  }));
  (picker.firstChild as HTMLOptionElement | null)?.setAttribute("value", "");
  picker.value = agentProfiles.some(profile => profile.id === current) ? current : "";
  el("agent-profile-pill").hidden = parseMode(select("mode").value) !== "agent" || !agentProfiles.length;
  renderAgentList();
}
function renderAgentList(): void {
  const list = el("agent-list");
  if (typeof list.replaceChildren !== "function") return;
  list.replaceChildren(...agentProfiles.map(profile => {
    const row = make("li", "m4-row");
    const head = make("p", "m4-title");
    head.append(make("span", "m4-strong", profile.name));
    const tools = [profile.allow_shell && "shell", profile.allow_browser && "browser", profile.use_mcp && "MCP", profile.use_skills && "skills"].filter(Boolean).join(", ") || "no extra tools";
    const limits = [profile.max_model_calls && `${profile.max_model_calls} model calls`, profile.deadline_seconds && `${profile.deadline_seconds}s`].filter(Boolean).join(" · ");
    row.append(head, make("span", "m4-meta", `${tools}${limits ? " · " + limits : ""}`));
    if (profile.instructions) row.append(make("p", "m4-objective", profile.instructions));
    const actions = make("span", "m4-actions");
    const edit = make("button", "secondary", "Edit");
    edit.type = "button";
    edit.onclick = () => fillAgentForm(profile);
    const remove = make("button", "secondary", "Delete");
    remove.type = "button";
    remove.onclick = async () => {
      try { await request(`/api/agent-profiles/${profile.id}`, "DELETE"); await loadAgents(); } catch (error) { message(error instanceof Error ? error.message : "Delete failed", true); }
    };
    actions.append(edit, remove);
    row.append(actions);
    return row;
  }));
  if (!agentProfiles.length) list.replaceChildren(make("li", "hint", "No agent profiles yet. The default agent uses your default model and every tool your approvals allow."));
}
function fillAgentForm(profile: AgentProfile | null): void {
  const field = (id: string) => el(id) as HTMLInputElement;
  field("agent-id").value = profile?.id ?? "";
  field("agent-name").value = profile?.name ?? "";
  (el("agent-instructions") as HTMLTextAreaElement).value = profile?.instructions ?? "";
  (el("agent-model") as HTMLSelectElement).value = profile?.model_profile_id ?? "";
  field("agent-steps").value = profile?.max_model_calls ? String(profile.max_model_calls) : "";
  field("agent-minutes").value = profile?.deadline_seconds ? String(profile.deadline_seconds) : "";
  field("agent-shell").checked = profile?.allow_shell ?? true;
  field("agent-browser").checked = profile?.allow_browser ?? true;
  field("agent-mcp").checked = profile?.use_mcp ?? true;
  field("agent-skills").checked = profile?.use_skills ?? true;
  field("agent-critic").checked = profile?.critic ?? false;
  field("agent-memory").checked = profile?.memory ?? false;
  field("agent-secrets").value = profile?.secret_refs == null ? "" : profile.secret_refs.length ? profile.secret_refs.join(", ") : "none";
  el("agent-save").textContent = profile ? "Save changes" : "Add agent";
  el("agent-cancel").hidden = !profile;
}
async function loadAgentModels(): Promise<void> {
  const models = await api<{ id: string; name: string; model: string }[]>("/api/profiles");
  const picker = el("agent-model") as HTMLSelectElement;
  const current = picker.value;
  const first = make("option", "", "Default model profile");
  first.value = "";
  picker.replaceChildren(first, ...models.map(model => { const option = make("option", "", `${model.name} (${model.model})`); option.value = model.id; return option; }));
  picker.value = current;
}
el("agent-cancel").addEventListener("click", () => fillAgentForm(null));
el("agent-form").addEventListener("submit", async event => {
  event.preventDefault();
  const field = (id: string) => el(id) as HTMLInputElement;
  const number = (id: string) => field(id).value.trim() ? Number(field(id).value) : null;
  const body = {
    name: field("agent-name").value, instructions: (el("agent-instructions") as HTMLTextAreaElement).value,
    model_profile_id: (el("agent-model") as HTMLSelectElement).value || null,
    max_model_calls: number("agent-steps"), deadline_seconds: number("agent-minutes"),
    allow_shell: field("agent-shell").checked, allow_browser: field("agent-browser").checked, use_mcp: field("agent-mcp").checked, use_skills: field("agent-skills").checked,
    critic: field("agent-critic").checked, memory: field("agent-memory").checked, secret_refs: secretRefsField(field("agent-secrets").value),
  };
  const id = field("agent-id").value;
  try {
    await request(id ? `/api/agent-profiles/${id}` : "/api/agent-profiles", id ? "PATCH" : "POST", body);
    message(id ? "Agent profile saved." : "Agent profile added. Pick it in the composer.");
    fillAgentForm(null);
    await loadAgents();
  } catch (error) { message(error instanceof Error ? error.message : "Could not save the agent profile", true); }
});
/** A follow-up on the open task; queued by the server if that task is still running. */
async function sendMessage(text: string, goalMaxTurns?: number): Promise<boolean> {
  if (!selected) return false;
  const task = selected;
  try {
    const reply = await api<{ queued: boolean }>(`/api/tasks/${encodeURIComponent(task)}/messages`, composerRequest(text, goalMaxTurns));
    clearAttachments();
    if (task === selected) watching = true;
    if (reply.queued) message("Sent. Dikdik reads it at its next step; with files or a goal it waits for this run to finish.");
  } catch (error) { message(error instanceof Error ? error.message : "Message failed", true); return false; }
  // Acceptance releases the composer immediately. History, the task snapshot
  // and draft persistence do not sit on the message submission path.
  if (task === selected) void observe(true);
  void loadHistory().catch(() => message('Message sent. Refresh to load the latest conversation.', true));
  return true;
}

el("task-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (submitting || (!textarea('objective').value.trim() && !attached.length)) return;
  hideSlash();
  submitting = true; syncSend(); textarea('objective').disabled = true;
  const originalScope = composerDrafts.scope, originalText = textarea('objective').value;
  try {
    let text = textarea("objective").value;
    let goalTurns: number | undefined;
    const slash = parseSlash(text);
    const command = slash && (slash.name === "plan" || slash.name === "code") ? slash : null;
    if (command) {
      if (command.name === 'plan') await enterPlanning(); else await enterCode();
      text = command.arg; textarea('objective').value = text;
      if (!text) { await composerDrafts.sent(originalScope, originalText); return; }
    } else if (slash) {
      const done = await runSlash(slash.name, slash.arg);
      if (done === true) { await composerDrafts.sent(originalScope, originalText); return; }
      if (done === false) return;  // the command explained what is missing; keep the text
      ({ text, turns: goalTurns } = done);
    }
    if (!text.trim() && attached.length) text = attached.length === 1 ? `Take a look at the attached file “${attached[0]?.name ?? "file"}”.` : "Take a look at the attached files.";
    if (selected && select('mode').value === 'plan' && observedTaskMode !== 'plan' && command?.name !== 'plan') await enterPlanning();
    await ensureTrusted();
    if (selected) {
      composerRequest(text, goalTurns);  // validate before clearing the field
      if (await sendMessage(text, goalTurns)) void composerDrafts.sent(originalScope, originalText);
      return;
    }
    const task = await api<TaskSummary>("/api/tasks", composerRequest(text, goalTurns));
    clearAttachments();
    if (pendingFolder) { const folder = pendingFolder; pendingFolder = null; await patchTask(task.id, { folder }).catch(() => undefined); }
    void composerDrafts.sent(originalScope, originalText);
    selectTask(task.id);
    void loadHistory().catch(() => undefined);
  } catch (error) { message(error instanceof Error ? error.message : "Task failed", true); }
  finally { submitting = false; textarea('objective').disabled = false; composerDrafts.display(); autosize(); syncSend(); }
});

// --- run control: slash commands, attachments, pause/resume, goals, forks ------
async function ensureLists(force = false): Promise<void> {
  if (!force && (modelProfiles.length || skillNames.length)) return;
  const [models, skills] = await Promise.all([
    api<{ id: string; name: string; model: string }[]>("/api/profiles").catch(() => []),
    request<unknown>("/api/skills", "GET").catch(() => []),
  ]);
  modelProfiles = Array.isArray(models) ? models : [];
  skillNames = (Array.isArray(skills) ? skills : []).flatMap(item => {
    const skill = item as { name?: unknown; enabled?: unknown };
    return typeof skill.name === "string" && skill.enabled !== false && /^[a-z0-9_-]{1,64}$/i.test(skill.name) ? [skill.name] : [];
  });
}
function modelMatches(value: string): SlashCommand[] {
  const typed = (/^\/model\s+(.*)$/i.exec(value)?.[1] ?? "").toLowerCase();
  return [{ name: "default", hint: "", description: "Your default model profile" },
    ...modelProfiles.map(profile => ({ name: profile.name, hint: profile.model, description: "" }))]
    .filter(item => item.name.toLowerCase().startsWith(typed)).slice(0, 12);
}
function hideSlash(): void { el("slash-menu").hidden = true; slashItems = []; }
function renderSlash(): void {
  const value = textarea("objective").value;
  if (!value.startsWith("/")) { hideSlash(); return; }
  void ensureLists().then(() => { if (textarea("objective").value === value) drawSlash(value); });
  drawSlash(value);
}
function drawSlash(value: string): void {
  slashModels = /^\/model\s/i.test(value) && !/\n/.test(value);
  slashItems = slashModels ? modelMatches(value) : slashMatches(value, skillNames);
  const menu = el("slash-menu");
  if (!slashItems.length) { hideSlash(); return; }
  slashIndex = Math.min(slashIndex, slashItems.length - 1);
  menu.replaceChildren(...slashItems.map((item, index) => {
    const row = make("li", "slash-item");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(index === slashIndex));
    row.append(make("span", "slash-name", slashModels ? item.name : `/${item.name}`));
    if (item.hint) row.append(make("span", "slash-hint", item.hint));
    if (item.description) row.append(make("span", "slash-desc", item.description));
    row.addEventListener("mousedown", event => { event.preventDefault(); chooseSlash(index); });
    return row;
  }));
  menu.hidden = false;
}
function chooseSlash(index: number): void {
  const item = slashItems[index];
  if (!item) return;
  const field = textarea("objective");
  hideSlash();
  if (slashModels || ["condense", "fork"].includes(item.name)) {
    field.value = slashModels ? `/model ${item.name}` : `/${item.name}`;
    const form = el("task-form") as HTMLFormElement;
    if (typeof form.requestSubmit === "function") form.requestSubmit();
    else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    return;
  }
  field.value = `/${item.name} `;
  composerDrafts.update(field.value);
  field.focus?.();
  syncSend();
  if (item.name === "model") renderSlash();
}
/** Arrow keys, Enter/Tab and Escape drive the open command menu. */
function slashKey(event: KeyboardEvent): boolean {
  if (el("slash-menu").hidden || !slashItems.length) return false;
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    slashIndex = (slashIndex + (event.key === "ArrowDown" ? 1 : slashItems.length - 1)) % slashItems.length;
    drawSlash(textarea("objective").value);
  } else if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") chooseSlash(slashIndex);
  else if (event.key === "Escape") hideSlash();
  else return false;
  event.preventDefault();
  return true;
}
/** Runs a composer command. true: done, clear the field; false: keep the text; otherwise send this text. */
async function runSlash(name: string, arg: string): Promise<boolean | { text: string; turns?: number }> {
  if (name === "btw") {
    if (!arg) { message("Ask your question after /btw.", true); return false; }
    await askSide(arg);
    return true;
  }
  if (name === "goal") {
    const goal = parseGoal(arg);
    if (select("mode").value !== "agent") { select("mode").value = "agent"; syncMode(); }
    return { text: goal.goal, turns: goal.turns };
  }
  if (name === "model") {
    await ensureLists(true);
    if (!arg) { textarea("objective").value = "/model "; drawSlash("/model "); return false; }
    if (arg.toLowerCase() === "default") modelOverride = null;
    else {
      const wanted = arg.toLowerCase();
      const found = modelProfiles.find(profile => profile.name.toLowerCase() === wanted) ?? modelProfiles.find(profile => profile.name.toLowerCase().startsWith(wanted));
      if (!found) { message(`No model profile is called “${arg}”. Add one in Settings → Models.`, true); return false; }
      modelOverride = { id: found.id, name: found.name };
    }
    message(modelOverride ? `Using ${modelOverride.name} for your next messages in this tab.` : "Back to your default model.");
    await loadModel().catch(() => undefined);
    return true;
  }
  if (name === "condense") { await condenseNow(); return true; }
  if (name === "fork") {
    if (!selected) { message("Open a conversation to fork it.", true); return false; }
    await forkTask(selected);
    return true;
  }
  if (skillNames.includes(name)) return { text: `Use the “${name}” skill for this request.${arg ? "\n\n" + arg : ""}` };
  message(`Unknown command /${name}. Type / to see the commands.`, true);
  return false;
}
function needsSharing(what: string): void {
  if (!selected) throw new Error(`Open a conversation first; ${what} works from its history.`);
  if (!input("external").checked) throw new Error(`Turn on “Share code with model” to ${what}.`);
}
async function askSide(question: string): Promise<void> {
  needsSharing("ask a side question");
  const task = selected!;
  el("side-answer").hidden = false;
  el("side-question").textContent = question;
  el("side-body").replaceChildren(make("p", "hint", "Thinking…"));
  try {
    const reply = await api<{ answer: string }>(`/api/tasks/${encodeURIComponent(task)}/ask`, { question, approve_external: true });
    if (task === selected) el("side-body").replaceChildren(richText(reply.answer));
  } catch (error) { el("side-answer").hidden = true; throw error; }
}
async function condenseNow(): Promise<void> {
  needsSharing("condense the conversation");
  const task = selected!;
  message("Condensing older turns…");
  await api(`/api/tasks/${encodeURIComponent(task)}/condense`, { approve_external: true });
  message("Condensed. Older turns now travel as a summary.");
  if (task === selected) await observe(true);
}
async function branchFromMessage(task: string, seq: number): Promise<void> {
  const reply = await api<{ id: string }>(`/api/tasks/${encodeURIComponent(task)}/fork`, { message_seq: seq });
  await loadHistory();
  selectTask(reply.id);
  await observe();
  message("Branched into a new conversation. The original is unchanged.");
}
async function forkTask(task: string, upto?: number): Promise<void> {
  const reply = await api<{ id: string }>(`/api/tasks/${encodeURIComponent(task)}/fork`, upto === undefined ? {} : { upto_seq: upto });
  await loadHistory();
  selectTask(reply.id);
  await observe();
  message("Forked into a new conversation. The original is unchanged.");
}
async function resumeTask(): Promise<void> {
  if (!selected || !taskRequest) return;
  const r = taskRequest, task = selected;
  const chosen = modelOverride?.id ?? r.model_profile;
  const confirmation = r.mode === "chat" ? r.confirmation : confirmationForRunMode(runMode()) ?? r.confirmation;
  const body = {
    verification: r.verification, approve_external: r.approve_external === true, approve_execution: r.approve_execution === true,
    ...(r.approve_browser ? { approve_browser: true } : {}), ...(r.agent_profile ? { agent_profile: r.agent_profile } : {}),
    ...(confirmation ? { confirmation } : {}), ...(chosen ? { model_profile: chosen } : {}),
  };
  try {
    await api(`/api/tasks/${encodeURIComponent(task)}/resume`, body);
    watching = true;
    await observe(true);
  } catch (error) {
    const text = error instanceof Error ? error.message : "Resume failed";
    if (/no saved agent state/i.test(text)) { await sendMessage("Continue where you left off. Finish the original request."); return; }
    message(text, true);
  }
}
const GOAL_LABELS: Record<string, string> = { achieved: "Goal achieved", capped: "Goal stopped at its turn limit", stopped: "Goal stopped", error: "Goal check failed" };
function renderRunState(): void {
  if (selected && isTerminal(selectedState)) stoppingTasks.delete(selected);
  syncSend();
  if (selected && stoppingTasks.has(selected) && !isTerminal(selectedState)) el('working-label').textContent = 'Stopping…';
  const usage = selected ? contextUsage(liveEvents) : null;
  const meter = el("context-meter");
  const spent = selected ? turnCost(liveEvents) : null;
  meter.hidden = !usage && !spent?.total;
  const pct = usage ? Math.round(usage.ratio * 100) : 0;
  el("context-label").textContent = [usage ? `${pct}%` : "", spent?.total ? `${compactTokens(spent.total)} tok` : ""].filter(Boolean).join(" · ");
  el("context-fill").style?.setProperty?.("--fill", `${pct}%`);
  setClass(meter, "context-high", !!usage && usage.ratio >= 0.8);
  meter.title = [
    usage ? `Context: ${pct}% of the window at the last model call (${Math.round(usage.bytes / 1024)} of ${Math.round(usage.limit / 1024)} KB).` : "Context: not reported yet.",
    spent ? `This turn: ${turnCostText(spent) || "no tokens reported"}.` : "",
    "Click to condense older turns.",
  ].filter(Boolean).join("\n");
  renderLiveThinking();
  renderRunPlan();
  const goal = selected ? goalState(liveEvents) : null;
  el("goal-banner").hidden = !goal;
  if (goal) {
    const label = goal.status === "active" ? `Goal · turn ${Math.min(goal.turns + 1, goal.maxTurns)} of ${goal.maxTurns}` : `${GOAL_LABELS[goal.status] ?? "Goal"} · ${goal.turns}/${goal.maxTurns}`;
    el("goal-text").textContent = `${label}: ${goal.objective}`;
    el("goal-text").title = goal.reason;
    el("goal-stop").hidden = goal.status !== "active";
    el("goal-resume").hidden = goal.status === "active" || goal.status === "achieved";
  }
  el("pause").hidden = !selected || !selectedState || isTerminal(selectedState) || (taskRequest?.mode !== "agent" && taskRequest?.mode !== "chat");
  renderCommandProgress();
}
async function readBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const TEXT_TYPES: Record<string, string> = { md: "text/markdown", py: "text/x-python", ts: "text/plain", tsx: "text/plain", rs: "text/plain", toml: "text/plain", yml: "text/plain", yaml: "text/plain", log: "text/plain", sh: "text/plain", sql: "text/plain", go: "text/plain" };
async function uploadFiles(files: File[]): Promise<void> {
  for (const file of files) {
    if (attached.length >= 10) { message("Attach up to 10 files per message.", true); break; }
    if (file.size > 10 * 1024 * 1024) { message(`${file.name} is larger than 10 MB.`, true); continue; }
    const extension = (file.name.split(".").pop() ?? "").toLowerCase();
    const type = file.type || TEXT_TYPES[extension] || "text/plain";
    try {
      const data = await readBase64(file);
      const meta = await api<AttachmentMeta>("/api/attachments", { name: file.name || "pasted.png", type, data });
      attached.push({ ...meta, preview: meta.type.startsWith("image/") ? `data:${meta.type};base64,${data}` : "" });
    } catch (error) { message(error instanceof Error ? `${file.name}: ${error.message}` : "Upload failed", true); }
  }
  renderTray(); syncSend(); autosize();
}
function renderTray(): void {
  const tray = el("attachment-tray");
  tray.hidden = !attached.length;
  tray.replaceChildren(...attached.map(file => {
    const chip = make("span", file.preview ? "tray-item tray-image" : "tray-item");
    if (file.preview) { const image = make("img"); image.src = file.preview; image.alt = ""; chip.append(image); }
    else chip.append(fileIcon(file.name));
    chip.append(make("span", "tray-name", file.name));
    const remove = make("button", "ghost icon tray-remove"); remove.type = "button";
    remove.setAttribute("aria-label", `Remove ${file.name}`); remove.title = "Remove";
    remove.append(icon("x"));
    remove.onclick = () => { attached = attached.filter(item => item.id !== file.id); renderTray(); syncSend(); autosize(); };
    chip.append(remove);
    return chip;
  }));
}
function clearAttachments(): void { attached = []; renderTray(); syncSend(); }
el("attach").addEventListener("click", () => input("attach-input").click());
input("attach-input").addEventListener("change", () => {
  const files = [...(input("attach-input").files ?? [])];
  input("attach-input").value = "";
  void uploadFiles(files);
});
textarea("objective").addEventListener("paste", (event: ClipboardEvent) => {
  const files = [...(event.clipboardData?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  void uploadFiles(files);
});
textarea("objective").addEventListener("blur", () => setTimeout(hideSlash, 120));
el("task-form").addEventListener("dragover", (event: DragEvent) => {
  if (!event.dataTransfer?.types?.includes("Files")) return;
  event.preventDefault();
  setClass(el("task-form"), "dropping", true);
});
el("task-form").addEventListener("dragleave", () => setClass(el("task-form"), "dropping", false));
el("task-form").addEventListener("drop", (event: DragEvent) => {
  setClass(el("task-form"), "dropping", false);
  const files = [...(event.dataTransfer?.files ?? [])];
  if (!files.length) return;
  event.preventDefault();
  void uploadFiles(files);
});
el("context-meter").addEventListener("click", () => { void condenseNow().catch(error => message(error instanceof Error ? error.message : "Condense failed", true)); });
el("side-close").addEventListener("click", () => { el("side-answer").hidden = true; });
button("pause").onclick = async () => {
  if (!selected) return;
  try {
    const data = await api<{ requested: boolean }>(`/api/tasks/${encodeURIComponent(selected)}/pause`, {});
    message(data.requested ? "Pausing after the current step…" : "This run has already stopped.");
  } catch (error) { message(error instanceof Error ? error.message : "Pause failed", true); }
};
for (const [id, action] of [["goal-stop", "stop"], ["goal-resume", "resume"]] as const) {
  el(id).addEventListener("click", async () => {
    if (!selected) return;
    try { await api(`/api/tasks/${encodeURIComponent(selected)}/goal/${action}`, {}); await observe(true); }
    catch (error) { message(error instanceof Error ? error.message : "Goal update failed", true); }
  });
}
// General settings: when to ask before tools run, and the automatic condenser.
async function loadAppSettings(): Promise<void> {
  const settings = await api<NonNullable<typeof appSettings>>("/api/settings/app");
  appSettings = settings;
  select("confirmation-policy").value = settings.confirmation;
  input("condenser").checked = settings.condenser;
  input("sounds").checked = settings.sounds === true;
  select("notification-mode").value = settings.notifications ?? "background";
  input("notification-previews").checked = settings.notification_previews === true;
  input("notification-previews").disabled = settings.notifications === "off";
  input("update-checks").checked = settings.update_checks !== false;
  void loadNotificationStatus();
  if (settings.update_checks !== false) void loadUpdateCheck();
  else if (!updateInfo) { const status = updateEl("update-status-text"); if (status) status.textContent = "Automatic checks are off. Use Check now to look for a release."; }
  input("git-name").value = settings.git_name ?? "";
  input("git-email").value = settings.git_email ?? "";
  syncGitSave();
  const picker = select("title-model");
  const profiles = await api<{ id: string; name: string; model: string }[]>("/api/profiles").catch(() => []);
  picker.replaceChildren(...[["auto", "The conversation’s model"], ["off", "Off — use my first message"], ...profiles.map(p => [p.id, `${p.name} (${p.model})`])].map(([value, label]) => {
    const option = make("option", "", label); option.value = value ?? ""; return option;
  }));
  picker.value = settings.title_model ?? "auto";
  if (picker.value !== (settings.title_model ?? "auto")) picker.value = "auto";  // its profile was deleted
  const imagePicker = select("image-model");
  imagePicker.replaceChildren(...[["auto", "Automatic — a configured model that can see"], ["off", "On-device text only (OCR)"], ...profiles.map(p => [p.id, `${p.name} (${p.model})`])].map(([value, label]) => {
    const option = make("option", "", label); option.value = value ?? ""; return option;
  }));
  imagePicker.value = (settings as { image_model?: string }).image_model ?? "auto";
  if (imagePicker.value !== ((settings as { image_model?: string }).image_model ?? "auto")) imagePicker.value = "auto";
}
/** Save is enabled only while the fields differ from what is stored. */
function syncGitSave(): void {
  const changed = input("git-name").value.trim() !== (appSettings?.git_name ?? "") || input("git-email").value.trim() !== (appSettings?.git_email ?? "");
  button("git-save").disabled = !changed;
}
async function saveAppSetting(change: Record<string, unknown>): Promise<void> {
  try { appSettings = await request<NonNullable<typeof appSettings>>("/api/settings/app", "PATCH", change); message("Saved."); }
  catch (error) { message(error instanceof Error ? error.message : "Could not save", true); void loadAppSettings().catch(() => undefined); }
}
select("confirmation-policy").addEventListener("change", () => { void saveAppSetting({ confirmation: select("confirmation-policy").value }); });
select("notification-mode").addEventListener("change", () => {
  input("notification-previews").disabled = select("notification-mode").value === "off";
  void saveAppSetting({ notifications: select("notification-mode").value });
});
input("notification-previews").addEventListener("change", () => { void saveAppSetting({ notification_previews: input("notification-previews").checked }); });
input("update-checks").addEventListener("change", () => {
  const on = input("update-checks").checked;
  void saveAppSetting({ update_checks: on });
  if (on) void loadUpdateCheck(true);
});
async function loadNotificationStatus(): Promise<void> {
  try {
    const status = await api<{ desktop: boolean; ready: boolean; available: boolean; permission: string; error: string }>("/api/desktop/notifications");
    nativeNotifications = status.desktop === true;
    button("notification-test").disabled = !status.available || !status.ready;
    el("notification-status").textContent = status.error || (!status.desktop ? "Open the desktop application to use native notifications." : !status.ready ? "Native notifications are starting. Reopen Settings in a moment." : status.permission === "allowed" ? "Ready. Your operating system controls banners, sounds and Do Not Disturb." : "Notification permission has not been granted. Send a test to request it.");
  } catch { button("notification-test").disabled = true; el("notification-status").textContent = "Desktop notification status is unavailable."; }
}
button("notification-test").addEventListener("click", async () => {
  button("notification-test").disabled = true;
  try {
    const reply = await api<{ sent: boolean; error?: string }>("/api/desktop/notifications/test", {});
    message(reply.sent ? "Test sent to your system notification center." : reply.error || "The notification could not be sent.", !reply.sent);
  } catch (error) { message(error instanceof Error ? error.message : "Could not send test notification", true); }
  finally { await loadNotificationStatus(); }
});
globalThis.addEventListener?.("dikdik-open-notification", event => {
  const detail = (event as CustomEvent).detail as { task?: unknown; project?: unknown } | null;
  if (!detail || typeof detail.task !== "string" || !/^[a-f0-9]{32}$/.test(detail.task) || typeof detail.project !== "string" || detail.project.length > 1000) return;
  void (async () => {
    try {
      await composerDrafts.flush();
      if (composerDrafts.hasUnsaved()) { message("Save or resolve your draft before opening this notification.", true); return; }
      const projects = await api<{ current: { path: string } }>("/api/projects");
      if (detail.project !== "chat:" && projects.current.path !== detail.project) {
        await request("/api/projects/open", "POST", { path: detail.project });
        globalThis.location.assign(`${globalThis.location.pathname}?task=${encodeURIComponent(String(detail.task))}`);
      } else selectTask(String(detail.task));
    } catch (error) { message(error instanceof Error ? error.message : "Could not open the notification task", true); }
  })();
});
input("condenser").addEventListener("change", () => { void saveAppSetting({ condenser: input("condenser").checked }); });

// --- files: tree, tabs, Markdown preview, open from chat, resizable panel -------
function fileBadge(path: string): HTMLElement { return fileIcon(path, detectLanguage(path).lang); }
async function openInEditor(path: string, line?: number): Promise<void> {
  try { await request("/api/files/open-in-editor", "POST", { path, ...(line ? { line } : {}) }); message(path === "." ? "Opened the project in VS Code." : `Opened ${path} in VS Code.`); }
  catch (error) { message(error instanceof Error ? error.message : "Could not open VS Code", true); }
}
el("explorer-collapse").addEventListener("click", () => { expandedDirs.clear(); renderFileList(); });
el("open-editor").addEventListener("click", () => {
  if (!openFile) return;
  const view = el("file-view"), first = [...view.querySelectorAll<HTMLElement>(".ln")].find(line => line.offsetTop >= view.scrollTop);
  void openInEditor(openFile, Number(first?.dataset.n ?? 1));
});
el("project-open-editor").addEventListener("click", () => { void openInEditor("."); });
el("files-open-project").addEventListener("click", () => { void openInEditor("."); });
el("files-toggle-explorer").addEventListener("click", () => {
  const pane = el("files-toggle-explorer").closest(".files-pane") as HTMLElement | null;
  const hidden = pane?.classList.toggle("explorer-hidden") ?? false;
  el("files-toggle-explorer").setAttribute("aria-pressed", String(!hidden));
});
function treeRows(paths: string[], changed: Set<string>): HTMLElement[] {
  const statuses = fileStatuses();
  const changedDirs = new Set([...statuses.keys()].flatMap(parentFolders));
  return fileTree(paths, expandedDirs).map(row => {
    const item = make("button", row.dir ? "tree-row tree-dir" : "tree-row");
    item.type = "button";
    item.title = row.path;
    item.style?.setProperty?.("--depth", String(row.depth));
    item.setAttribute("role", "treeitem");
      item.setAttribute("aria-level", String(row.depth + 1));
    if (row.dir) {
      item.setAttribute("aria-expanded", String(row.open));
      const chevron = icon("chevron"); chevron.setAttribute("class", "i tree-chevron");
      const folder = folderIcon(row.path, row.open);
      item.append(chevron, folder, make("span", "tree-name", row.name));
      if (changedDirs.has(row.path)) item.dataset.status = "contains";
      item.onclick = () => { if (expandedDirs.has(row.path)) expandedDirs.delete(row.path); else expandedDirs.add(row.path); renderFileList(); };
    } else {
      item.setAttribute("aria-selected", String(row.path === openFile));
      item.append(fileBadge(row.path), make("span", "tree-name", row.name));
      const status = statuses.get(row.path);
      if (status) { item.dataset.status = status; item.title = `${row.path} · ${fileStatusLabel(status)}`; }
      item.onclick = () => { void showFile(row.path, changed.has(row.path) && selected ? "candidate" : "workspace"); };
    }
    return item;
  });
}
function renderFileTabs(): void {
  const strip = el("file-tabs");
  strip.hidden = !openTabs.length;
  const ordered = [...openTabs.filter(tab => pinnedTabs.has(tab)), ...openTabs.filter(tab => !pinnedTabs.has(tab))];
  strip.replaceChildren(...ordered.map(path => {
    const tab = make("span", pinnedTabs.has(path) ? "file-tab pinned" : "file-tab");
    tab.setAttribute("aria-selected", String(path === openFile));
    const pin = make("button", "ghost icon file-tab-pin"); pin.type = "button";
    pin.setAttribute("aria-label", pinnedTabs.has(path) ? `Unpin ${path}` : `Pin ${path}`);
    pin.setAttribute("aria-pressed", String(pinnedTabs.has(path)));
    pin.title = pinnedTabs.has(path) ? "Unpin" : "Pin (kept open)";
    pin.append(icon("pin"));
    pin.onclick = () => { if (pinnedTabs.has(path)) pinnedTabs.delete(path); else pinnedTabs.add(path); saveTabs(); renderFileTabs(); };
    const open = make("button", "file-tab-name", path.split("/").pop() ?? path); open.type = "button"; open.title = path;
    open.setAttribute("role", "tab");
    open.onclick = () => { void showFile(path, changedPaths().has(path) && selected ? "candidate" : "workspace"); };
    const close = make("button", "ghost icon file-tab-close"); close.type = "button";
    close.setAttribute("aria-label", `Close ${path}`); close.append(icon("x"));
    close.onclick = () => {
      openTabs = openTabs.filter(item => item !== path);
      pinnedTabs.delete(path);
      saveTabs();
      if (path === openFile) {
        const next = openTabs[openTabs.length - 1];
        if (next) void showFile(next, changedPaths().has(next) && selected ? "candidate" : "workspace");
        else { openFile = null; fileText = ""; el("file-read-note").hidden = true; el("file-name").textContent = "Choose a file"; el("file-view").replaceChildren(); el("copy-file").hidden = true; el("file-preview").hidden = true; el("editor-status").hidden = true; el("open-editor").hidden = true; filePreview = false; showFilePreview(); renderFileList(); }
      }
      renderFileTabs();
    };
    tab.append(fileBadge(path.split("/").pop() ?? path), open, pin, close);
    return tab;
  }));
}
function showFilePreview(): void {
  el("doc-view").hidden = true;
  el("file-ask-drawer").hidden = true;
  el("file-view").hidden = filePreview;
  el("file-rendered").hidden = !filePreview;
  el("file-preview").setAttribute("aria-pressed", String(filePreview));
  if (filePreview) el("file-rendered").replaceChildren(richText(fileText));
}
el("file-preview").addEventListener("click", () => { filePreview = !filePreview; showFilePreview(); });
async function openFileFromChat(path: string, line?: number): Promise<void> {
  openCanvas("files");
  await showFile(path, changedPaths().has(path) && selected ? "candidate" : "workspace");
  if (!line) return;
  for (const span of el("file-view").querySelectorAll<HTMLElement>(".ln")) {
    const hit = span.dataset.n === String(line);
    setClass(span, "ln-hit", hit);
    if (hit) span.scrollIntoView?.({ block: "center" });
  }
}
/** After a run ends the workspace may have changed (Apply); refresh the inventory and the open file. */
async function refreshFiles(): Promise<void> {
  await project().catch(() => undefined);
  if (canvasTab !== "files" || el("canvas").hidden) return;
  renderFileList();
  if (openFile) await showFile(openFile, fileVersion);
}
const canvasGrip = el("canvas-resize");
let canvasDrag: number | null = null;
function setCanvasWidth(width: number | null): void {
  const canvas = el("canvas");
  if (width === null) { canvas.style?.removeProperty?.("width"); storageSet("dikdik.canvas.width", ""); return; }
  const clamped = Math.round(Math.max(320, Math.min(width, (globalThis.innerWidth || 1440) * 0.72)));
  canvas.style?.setProperty?.("width", `${clamped}px`);
  storageSet("dikdik.canvas.width", String(clamped));
}
{
  const saved = Number(storageGet("dikdik.canvas.width"));
  if (saved > 0) setCanvasWidth(saved);
}
canvasGrip.addEventListener("pointerdown", (event: PointerEvent) => { canvasDrag = event.pointerId; canvasGrip.setPointerCapture?.(event.pointerId); event.preventDefault(); });
canvasGrip.addEventListener("pointermove", (event: PointerEvent) => { if (canvasDrag === event.pointerId) setCanvasWidth((globalThis.innerWidth || 1440) - event.clientX); });
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) canvasGrip.addEventListener(name, () => { canvasDrag = null; });
canvasGrip.addEventListener("keydown", (event: KeyboardEvent) => {
  const width = el("canvas").getBoundingClientRect?.().width ?? 560;
  if (event.key === "ArrowLeft") setCanvasWidth(width + 32);
  else if (event.key === "ArrowRight") setCanvasWidth(width - 32);
  else if (event.key === "Home") setCanvasWidth(null);
  else return;
  event.preventDefault();
});
canvasGrip.addEventListener("dblclick", () => setCanvasWidth(null));

// --- command menu (Ctrl+K) ---------------------------------------------------------
interface Command { label: string; keywords?: string; hint?: string; icon: string; run: () => void }
const PANEL_TITLES: Record<string, string> = { changes: "Changes", files: "Files", terminal: "Terminal", browser: "Browser", planner: "Planner", tasklist: "Task List", usage: "Usage", git: "Git" };
let paletteItems: Command[] = [], paletteIndex = 0;
function paletteCommands(): Command[] {
  const task = selected;
  const actions: Command[] = [{ label: "New task", hint: "Ctrl ⇧ O", icon: "plus", keywords: "conversation start", run: newTask },
    { label: "Rescan project files", icon: "refresh", keywords: "refresh inventory reload files", run: () => { void rescanProject(); } }];
  if (task) {
    actions.push(
      { label: "Rename this conversation", icon: "pencil", run: () => startRename(task) },
      { label: "Folder and tags…", icon: "tag", keywords: "organise move label", run: () => openMeta(task) },
      { label: "Fork this conversation", icon: "branch", keywords: "copy branch", run: () => { void forkTask(task).catch(error => message(String(error), true)); } },
      { label: "Condense the conversation", icon: "list", keywords: "summarise compact context", run: () => { void condenseNow().catch(error => message(error instanceof Error ? error.message : String(error), true)); } },
      { label: "Export transcript (Markdown)", icon: "download", run: () => { void exportTask(task); } },
      { label: "Download conversation data (.zip)", icon: "download", run: () => { void downloadTask(task); } },
    );
    if (!el("pause").hidden) actions.push({ label: "Pause after this step", icon: "pause", run: () => button("pause").click() });
  }
  actions.push(
    { label: "Skills, hooks and tools", icon: "info", keywords: "agent capabilities subagents", run: () => { void showAgentInfo(); } },
    ...Object.entries(PANEL_TITLES).map(([tab, title]) => ({ label: `Open ${title} panel`, icon: "sidebar", keywords: "canvas tab", run: () => openCanvas(tab) })),
    ...Object.entries(PANE_TITLES).map(([pane, title]) => ({ label: `Settings: ${title}`, icon: "gear", keywords: "preferences options configure", run: () => openSettings(pane) })),
    { label: el("workspace").className.includes("sidebar-collapsed") ? "Show sidebar" : "Hide sidebar", icon: "sidebar", run: () => button("toggle-sidebar").click() },
    { label: showArchived ? "Hide archived conversations" : "Show archived conversations", icon: "archive", run: () => button("show-archived").click() },
    ...["system", "light", "dark"].map(theme => ({ label: `Appearance: ${theme[0]!.toUpperCase()}${theme.slice(1)}`, icon: "sun", keywords: "theme dark mode", run: () => { themeSelect.value = theme; themeSelect.dispatchEvent(new Event("change")); } })),
  );
  const conversations = lastTasks.filter(item => item.id !== task && !item.session).map(item => ({
    label: conversationLabel(item), keywords: `${item.folder ?? ""} ${(item.tags ?? []).join(" ")} conversation`,
    hint: item.folder || (item.archived ? "Archived" : ""), icon: "list",
    run: () => { selectTask(item.id); },
  }));
  return [...actions, ...conversations];
}
function renderPalette(): void {
  const query = input("palette-input").value;
  const all = paletteCommands();
  paletteItems = query.trim() ? rankCommands(query, all) : all.slice(0, 40);
  paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
  const list = el("palette-list");
  list.replaceChildren(...paletteItems.map((item, index) => {
    const row = make("li", "palette-item");
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(index === paletteIndex));
    row.append(icon(item.icon), make("span", "palette-label", item.label));
    if (item.hint) row.append(make("span", "palette-hint", item.hint));
    row.addEventListener("mousedown", event => { event.preventDefault(); runPalette(index); });
    return row;
  }));
  if (!paletteItems.length) list.replaceChildren(make("li", "palette-empty", "Nothing matches"));
  list.children[paletteIndex]?.scrollIntoView?.({ block: "nearest" });
}
function runPalette(index: number): void {
  const item = paletteItems[index];
  if (!item) return;
  (el("palette") as HTMLDialogElement).close();
  item.run();
}
function togglePalette(): void {
  const dialog = el("palette") as HTMLDialogElement;
  if (dialog.open) { dialog.close(); return; }
  if (typeof dialog.showModal !== "function") return;
  input("palette-input").value = "";
  paletteIndex = 0;
  renderPalette();
  dialog.showModal();
  input("palette-input").focus();
}
input("palette-input").addEventListener("input", () => { paletteIndex = 0; renderPalette(); });
input("palette-input").addEventListener("keydown", (event: KeyboardEvent) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!paletteItems.length) return;
    paletteIndex = (paletteIndex + (event.key === "ArrowDown" ? 1 : paletteItems.length - 1)) % paletteItems.length;
    renderPalette();
  } else if (event.key === "Enter") { event.preventDefault(); runPalette(paletteIndex); }
});
el("palette").addEventListener("click", event => { if (event.target === el("palette")) (el("palette") as HTMLDialogElement).close(); });
el("open-palette").addEventListener("click", togglePalette);

// --- folders, tags, archive clean-up --------------------------------------------------
let metaTask: string | null = null;
function openMeta(task: string): void {
  const info = lastTasks.find(item => item.id === task);
  const dialog = el("meta-dialog") as HTMLDialogElement;
  metaTask = task;
  input("meta-folder").value = info?.folder ?? "";
  input("meta-tags").value = (info?.tags ?? []).join(", ");
  el("meta-error").hidden = true;
  el("folder-options").replaceChildren(...folderOptions.map(name => { const option = make("option"); option.value = name; return option; }));
  el("meta-title").textContent = `Folder and tags · ${info ? conversationLabel(info) : "conversation"}`;
  if (typeof dialog.showModal === "function") dialog.showModal();
  input("meta-folder").focus();
}
el("meta-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!metaTask) return;
  try {
    const tags = parseTags(input("meta-tags").value);
    await patchTask(metaTask, { folder: input("meta-folder").value.trim() || null, tags });
    (el("meta-dialog") as HTMLDialogElement).close();
    message("Saved.");
  } catch (error) {
    el("meta-error").textContent = error instanceof Error ? error.message : "Could not save";
    el("meta-error").hidden = false;
  }
});
el("meta-cancel").addEventListener("click", () => (el("meta-dialog") as HTMLDialogElement).close());
select("task-sort").addEventListener("change", () => { storageSet("dikdik.list.sort", select("task-sort").value); renderHistory(); });
select("task-since").addEventListener("change", () => { storageSet("dikdik.list.since", select("task-since").value); renderHistory(); });
select("task-sort").value = storageGet("dikdik.list.sort") || "recent";
select("task-since").value = storageGet("dikdik.list.since") || "0";
el("delete-archived").addEventListener("click", async () => {
  const archived = lastTasks.filter(task => task.archived && task.id !== selected);
  if (!deletingArchived) {
    deletingArchived = true;
    el("delete-archived").textContent = `Click again to delete ${archived.length} for good`;
    setTimeout(() => { deletingArchived = false; renderHistory(); }, 4000);
    return;
  }
  deletingArchived = false;
  let failed = 0;
  for (const task of archived) {
    try { await request(`/api/tasks/${encodeURIComponent(task.id)}`, "DELETE"); } catch { failed++; }
  }
  await loadHistory();
  message(failed ? `Deleted ${archived.length - failed}; ${failed} could not be deleted.` : `Deleted ${archived.length} archived conversations.`, failed > 0);
});

// --- conversation data, agent info ------------------------------------------------------
async function downloadTask(task: string): Promise<void> {
  const headers: Record<string, string> = token ? { Authorization: "Bearer " + token } : {};
  const response = await fetch(`/api/tasks/${encodeURIComponent(task)}/download`, { headers, credentials: "same-origin" }); // dikdik-scan: ignore[REL101] user-started download of any size
  if (!response.ok) { message("Could not download this conversation", true); return; }
  const url = URL.createObjectURL(await response.blob());
  const info = lastTasks.find(item => item.id === task);
  const link = make("a");
  link.href = url;
  link.download = `dikdik-${(info ? conversationLabel(info) : "conversation").replace(/[^\w-]+/g, "-").slice(0, 40)}-${task.slice(0, 8)}.zip`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
interface AgentInfo {
  tools: { name: string; description: string }[];
  skills: { name: string; description: string; scope: string; enabled: boolean }[];
  subagents: { name: string; description: string; source: string }[];
  hooks: { id: string; event: string; priority: number; timeout_seconds: number; source: string; tool?: string; pattern?: string; message?: string; decision?: string }[];
}
async function showAgentInfo(): Promise<void> {
  const info = await api<AgentInfo>("/api/agent-info");
  const section = (title: string, rows: [string, string][], empty: string) => {
    const box = make("section", "info-section");
    box.append(make("h4", "", title));
    if (!rows.length) box.append(make("p", "hint", empty));
    const list = make("dl", "info-list");
    for (const [name, text] of rows) list.append(make("dt", "", name), make("dd", "", text));
    if (rows.length) box.append(list);
    return box;
  };
  el("info-body").replaceChildren(
    section("Tools", info.tools.map(tool => [tool.name, tool.description]), "No tools."),
    section("Skills", info.skills.map(skill => [skill.name, `${skill.description || "No description"} · ${skill.scope}${skill.enabled ? "" : " · off"}`]), "No skills. Add them in Settings → Skills."),
    section("Subagents", info.subagents.map(agent => [agent.name, `${agent.description} · ${agent.source}`]), "Only the built-in explorer."),
    section("Hooks", info.hooks.map(hook => [hook.id, `${hook.event} · ${hook.source} · priority ${hook.priority} · ${hook.timeout_seconds}s${hook.tool ? ` · ${hook.tool}` : ""}${hook.pattern ? ` · ${hook.pattern}` : ""} · ${hook.message || hook.decision || "Host policy"}`]), "No hooks. Add lifecycle rules to .dikdik/hooks.json in the workspace."),
  );
  const dialog = el("info-dialog") as HTMLDialogElement;
  if (typeof dialog.showModal === "function") dialog.showModal();
}
el("info-close").addEventListener("click", () => (el("info-dialog") as HTMLDialogElement).close());

// --- the missing-model banner -------------------------------------------------------
function fillComposer(text: string): void {
  textarea("objective").value = text;
  composerDrafts.update(text);
  autosize();
  textarea("objective").focus?.();
}
function syncModelBanner(): void {
  const needsModel = parseMode(select("mode").value) !== "offline";
  el("model-banner").hidden = modelReady || !needsModel;
}
// The card's main button opens the same model menu as the composer's model button.
el("model-banner-setup").addEventListener("click", event => { event.stopPropagation(); (el("model-pill") as HTMLButtonElement).click(); });
/** A provider chosen from the composer opens straight on its panel in Settings → Models. */
let pendingProvider: string | null = null;
for (const chip of document.querySelectorAll?.<HTMLButtonElement>(".model-chip") ?? []) {
  chip.prepend(providerIcon(chip.dataset.provider ?? ""));
  chip.addEventListener("click", () => { pendingProvider = chip.dataset.provider ?? null; openSettings("models"); });
}

// --- settings routes, Git identity, sounds -----------------------------------------------
function settingsHash(pane: string | null): void {
  const loc = globalThis.location;
  if (!loc || typeof globalThis.history?.replaceState !== "function") return;
  const wanted = pane ? `#settings/${pane}` : "";
  if (loc.hash !== wanted && (pane || loc.hash.startsWith("#settings"))) globalThis.history.replaceState(null, "", loc.pathname + loc.search + wanted);
}
/** `#settings/<pane>` opens that settings page; an unknown page falls back to General. */
function routeSettings(): void {
  const match = /^#settings(?:\/([\w-]*))?$/.exec(globalThis.location?.hash ?? "");
  if (!match) return;
  const pane = match[1] ?? "";
  if (pane && !(pane in PANE_TITLES)) message(`There is no “${pane}” settings page; showing General.`, true);
  openSettings(pane in PANE_TITLES ? pane : "general");
}
el("git-identity").addEventListener("submit", event => {
  event.preventDefault();
  button("git-save").disabled = true;
  button("git-save").textContent = "Saving…";
  void saveAppSetting({ git_name: input("git-name").value.trim(), git_email: input("git-email").value.trim() })
    .finally(() => { button("git-save").textContent = "Save"; syncGitSave(); });
});
input("git-name").addEventListener("input", syncGitSave);
input("git-email").addEventListener("input", syncGitSave);
select("title-model").addEventListener("change", () => { void saveAppSetting({ title_model: select("title-model").value }); });
select("image-model").addEventListener("change", () => { void saveAppSetting({ image_model: select("image-model").value }); });
// Drawing style: kept in this browser; drawings already on screen follow the change.
{
  const picker = document.getElementById("board-style") as HTMLSelectElement | null;
  if (picker) {
    picker.value = boardStyle();
    picker.addEventListener("change", () => { setBoardStyle(picker.value as BoardStyle); message("Drawing style saved."); });
    document.addEventListener?.("dikdik-board-style", event => { picker.value = (event as CustomEvent<BoardStyle>).detail; });
  }
}
// Copying from a reply gives formulas as LaTeX and leaves out toolbar labels.
document.addEventListener?.("copy", event => {
  const selection = window.getSelection?.();
  const anchor = selection?.anchorNode;
  const inside = anchor && (anchor.nodeType === 1 ? anchor as Element : anchor.parentElement)?.closest(".prose");
  if (selection && inside && event.clipboardData && copyWithTex(selection, event.clipboardData)) event.preventDefault();
});
/** After the first finished turn of an untitled conversation, ask the server for a short title once. */
function maybeTitle(task: string, state: string): void {
  if (state !== "completed" || titled.has(task)) return;
  const info = lastTasks.find(item => item.id === task);
  if (!info || info.title) return;
  titled.add(task);
  void api<{ title: string }>(`/api/tasks/${encodeURIComponent(task)}/title`, {}).then(async reply => {
    if (!reply.title) return;
    await loadHistory();
    if (task === selected) { el("chat-title").textContent = reply.title; setTitle(reply.title); }
  }).catch(() => undefined);
}
// Phone-width settings: a hub of sections first, then the section with a Back button.
function settingsHub(on: boolean): void { setClass(el("settings"), "hub", on); }
el("settings-back").addEventListener("click", () => settingsHub(true));
input("sounds").addEventListener("change", () => { void saveAppSetting({ sounds: input("sounds").checked }); });
function chime(): void {
  if (nativeNotifications) return; // The native host owns sounds, including background tasks.
  if (!appSettings?.sounds || (globalThis.document?.hasFocus?.() && !document.hidden)) return;
  const Context = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (!Context) return;
  const audio = new Context();
  [660, 880].forEach((pitch, index) => {
    const tone = audio.createOscillator(), gain = audio.createGain();
    tone.frequency.value = pitch;
    gain.gain.setValueAtTime(0.0001, audio.currentTime + index * 0.16);
    gain.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + index * 0.16 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + index * 0.16 + 0.3);
    tone.connect(gain).connect(audio.destination);
    tone.start(audio.currentTime + index * 0.16);
    tone.stop(audio.currentTime + index * 0.16 + 0.32);
  });
  setTimeout(() => { void audio.close(); }, 1000);
}

// --- models: settings panes, the model picker on the pill, command secrets ----------------
const paneDeps = {
  request: <T>(path: string, method: string, body?: unknown) => request<T>(path, method, body),
  make, message, navigate: (page: string, provider?: string) => {
    if (provider) el("panel-providers").dataset.selectedProvider = provider;
    openSettings(page);
  },
  changed: () => { void loadModel().catch(() => undefined); void loadExposedSecrets(); void ensureLists(true); },
};
/** A plugin's starting message, ready in the composer of a new task (sent only when the user presses Send). */
function startWithPrompt(prompt: string): void {
  (el("settings") as HTMLDialogElement).close();
  newTask();
  fillComposer(prompt);
}
/** "Use skill": a new task with the skill's slash command ready in the composer. */
function useSkill(name: string): void {
  (el("settings") as HTMLDialogElement).close();
  newTask();
  fillComposer(`/${name} `);
  void ensureLists(true);
}
/** Agent-profile command secrets: blank → every exposed key (null), "none" → [], else the listed names. */
function secretRefsField(text: string): string[] | null {
  const value = text.trim();
  if (!value) return null;
  if (value.toLowerCase() === "none") return [];
  return [...new Set(value.split(",").map(item => item.trim()).filter(Boolean))];
}
async function loadExposedSecrets(): Promise<void> {
  try {
    const keys = await api<{ env: string }[]>("/api/secrets");
    exposedSecrets = keys.filter(key => key.env).length;
  } catch { exposedSecrets = 0; }
  syncMode();
}
const chatModelPicker = modelPicker(el("model-menu"), el("model-pill"), {
  ...paneDeps, profiles: modelChoices, selected: () => modelOverride?.id ?? null,
  pick: choice => { modelOverride = choice; void loadModel().catch(() => undefined); },
  manage: provider => {
    if (provider) el("panel-providers").dataset.selectedProvider = provider;
    openSettings("models");
  },
});
function closeModelMenu(): void { chatModelPicker.close(); }
async function openModelMenu(): Promise<void> { await chatModelPicker.open(); }
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", event => {
    const menu = el("model-menu");
    if (!menu.hidden && event.target instanceof Node && !menu.contains(event.target)) closeModelMenu();
  });
  document.addEventListener("keydown", (event: KeyboardEvent) => { if (event.key === "Escape" && !el("model-menu").hidden) closeModelMenu(); });
}

// --- image lightbox and approval shortcuts ------------------------------------------
function openLightbox(src: string, name: string): void {
  const dialog = el("lightbox") as HTMLDialogElement;
  const image = el("lightbox-image") as HTMLImageElement;
  image.src = src; image.alt = name;
  el("lightbox-name").textContent = name;
  if (typeof dialog.showModal === "function") dialog.showModal();
}
el("lightbox-close").addEventListener("click", () => (el("lightbox") as HTMLDialogElement).close());
el("lightbox").addEventListener("click", event => { if (event.target === el("lightbox")) (el("lightbox") as HTMLDialogElement).close(); });
/** Ctrl/Cmd+Enter allows and Shift+Ctrl/Cmd+Backspace rejects the newest open approval, from anywhere. */
function approvalShortcut(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || !confirmDecisions.size) return false;
  const allow = event.key === "Enter" && !event.shiftKey, reject = event.key === "Backspace" && event.shiftKey;
  if (!allow && !reject) return false;
  const newest = [...confirmDecisions.values()].pop();
  event.preventDefault();
  event.stopPropagation();
  newest?.(allow);
  return true;
}
if (typeof document.addEventListener === "function") document.addEventListener("keydown", approvalShortcut, true);

// --- changes view modes, workspace images, tabs that stay -----------------------------
function splitTable(diff: string): HTMLElement {
  const table = make("table", "split-table");
  const body = make("tbody");
  for (const row of splitDiff(diff)) {
    const tr = make("tr");
    if (row.kind !== "pair") {
      const cell = make("td", `split-${row.kind}`, row.text); cell.colSpan = 4;
      tr.append(cell);
    } else {
      for (const side of [row.left, row.right]) {
        tr.append(make("td", "split-n", side ? String(side.n) : ""), make("td", side ? `split-code split-${side.kind}` : "split-code split-empty", side?.text ?? ""));
      }
    }
    body.append(tr);
  }
  table.append(body);
  return table;
}
async function showNewVersion(path: string | null, status: string): Promise<void> {
  const box = el("diff-new");
  const key = `${selected}:${path}:${renderedDiff.length}`;
  if (diffNewKey === key) return;
  diffNewKey = key;
  if (!path) { box.replaceChildren(make("p", "canvas-empty", "Pick a file above to see its new version.")); return; }
  if (status === "deleted") { box.replaceChildren(make("p", "canvas-empty", "This file was deleted. Its previous contents are in the Diff view.")); return; }
  try {
    const data = await api<{ text: string }>(`/api/files/content?path=${encodeURIComponent(path)}${selected ? `&task=${encodeURIComponent(selected)}` : ""}`);
    if (diffNewKey !== key) return;
    box.replaceChildren(/\.(md|markdown)$/i.test(path) ? richText(data.text) : codeBlock(data.text, languageFor(path)));
  } catch (error) { box.replaceChildren(make("p", "canvas-empty", error instanceof Error ? error.message : "Could not load the new version")); }
}
if (typeof document.querySelectorAll === "function") {
  for (const node of el("diff-mode").querySelectorAll<HTMLElement>("button")) node.addEventListener("click", () => {
    diffMode = node.dataset.mode ?? "diff";
    storageSet("dikdik.diffMode", diffMode);
    showReviewSelection();
  });
}
diffMode = ["diff", "split", "new"].includes(storageGet("dikdik.diffMode") ?? "") ? storageGet("dikdik.diffMode")! : "diff";
function showImage(path: string): void {
  el("file-read-note").hidden = true;
  openFile = path; fileText = ""; filePreview = false;
  rememberTab(path);
  for (const folder of parentFolders(path)) expandedDirs.add(folder);
  el("file-name").textContent = path;
  el("file-preview").hidden = true; el("copy-file").hidden = true; el("file-version").hidden = true;
  el("file-view").hidden = true;
  const image = make("img", "file-image"); image.src = `/api/files/image?path=${encodeURIComponent(path)}`; image.alt = path;
  el("file-rendered").replaceChildren(image);
  el("file-rendered").hidden = false;
  renderFileTabs(); renderFileList();
}
/** Open files survive reloads (per project); pinned ones are never pushed out by newer tabs. */
function rememberTab(path: string): void {
  openTabs = [...openTabs.filter(tab => tab !== path), path];
  while (openTabs.filter(tab => !pinnedTabs.has(tab)).length > 8) {
    const oldest = openTabs.find(tab => !pinnedTabs.has(tab));
    openTabs = openTabs.filter(tab => tab !== oldest);
  }
  saveTabs();
}
function saveTabs(): void {
  storageSet(`dikdik.tabs.${projectName}`, JSON.stringify({ tabs: openTabs, pinned: [...pinnedTabs] }));
}
function restoreTabs(): void {
  try {
    const saved = JSON.parse(storageGet(`dikdik.tabs.${projectName}`) ?? "{}") as { tabs?: unknown; pinned?: unknown };
    const known = new Set([...projectFiles, ...projectImages]);
    openTabs = Array.isArray(saved.tabs) ? saved.tabs.filter((tab): tab is string => typeof tab === "string" && known.has(tab)) : [];
    pinnedTabs = new Set(Array.isArray(saved.pinned) ? saved.pinned.filter((tab): tab is string => typeof tab === "string" && openTabs.includes(tab)) : []);
  } catch { openTabs = []; pinnedTabs = new Set(); }
  renderFileTabs();
}
const treeGrip = el("tree-resize");
let treeDrag: { pointer: number; x: number; width: number } | null = null;
function setExplorerWidth(width: number | null): void {
  const grid = treeGrip.parentElement;
  if (width === null) { grid?.style?.removeProperty?.("--explorer-width"); storageSet("dikdik.explorer.width", ""); return; }
  const available = grid?.getBoundingClientRect?.().width || 600;
  const clamped = Math.round(Math.max(140, Math.min(width, Math.min(340, available * 0.55))));
  grid?.style?.setProperty?.("--explorer-width", `${clamped}px`);
  treeGrip.setAttribute("aria-valuenow", String(clamped));
  storageSet("dikdik.explorer.width", String(clamped));
}
{
  const saved = Number(storageGet("dikdik.explorer.width"));
  if (saved > 0) setExplorerWidth(saved);
}
treeGrip.addEventListener("pointerdown", (event: PointerEvent) => {
  treeDrag = { pointer: event.pointerId, x: event.clientX, width: treeGrip.previousElementSibling?.getBoundingClientRect?.().width ?? 190 };
  treeGrip.setPointerCapture?.(event.pointerId); event.preventDefault();
});
treeGrip.addEventListener("pointermove", (event: PointerEvent) => { if (treeDrag?.pointer === event.pointerId) setExplorerWidth(treeDrag.width + event.clientX - treeDrag.x); });
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) treeGrip.addEventListener(name, () => { treeDrag = null; });
treeGrip.addEventListener("keydown", (event: KeyboardEvent) => {
  const width = treeGrip.previousElementSibling?.getBoundingClientRect?.().width ?? 190;
  if (event.key === "ArrowRight") setExplorerWidth(width + 16);
  else if (event.key === "ArrowLeft") setExplorerWidth(width - 16);
  else if (event.key === "Home") setExplorerWidth(null);
  else return;
  event.preventDefault();
});

// --- collapsed rail, status filter and the status menu ----------------------------------
el("rail-expand").addEventListener("click", () => { if (sidebarIsDrawer()) setClass(el("workspace"), "sidebar-open", true); else setSidebarCollapsed(false); });
el("rail-new").addEventListener("click", newTask);
el("rail-palette").addEventListener("click", togglePalette);
el("rail-settings").addEventListener("click", () => openSettings("general", true));
select("task-scope").addEventListener("change", () => { storageSet("dikdik.list.scope", select("task-scope").value); renderHistory(); });
select("task-scope").value = storageGet("dikdik.list.scope") || "all";
const STATE_TEXT: Record<string, string> = {
  queued: "Waiting to start.", running: "Working now.", completed: "Finished. Review the result or send a follow-up.",
  paused: "Stopped. Resume continues from the exact step.", failed: "Failed. Resume or send a follow-up to try again.",
  blocked: "Blocked by a check or a missing approval.", cancelled: "Cancelled.", interrupted: "Interrupted by a restart.",
};
function closeStateMenu(): void { el("state-menu").hidden = true; }
function openStateMenu(): void {
  const menu = el("state-menu");
  if (!menu.hidden || !selected || !selectedState) { closeStateMenu(); return; }
  const item = (label: string, iconName: string, run: () => void) => {
    const node = make("button"); node.type = "button"; node.setAttribute("role", "menuitem");
    node.append(icon(iconName), make("span", "", label));
    node.onclick = () => { closeStateMenu(); run(); };
    return node;
  };
  const items: HTMLElement[] = [make("p", "menu-note", STATE_TEXT[selectedState] ?? selectedState)];
  if (!isTerminal(selectedState)) {
    if (!el("pause").hidden) items.push(item("Pause after this step", "pause", () => button("pause").click()));
    items.push(item("Stop the current action", "stop", () => { void stopResponse(); }));
  } else if ((taskRequest?.mode === "agent" || taskRequest?.mode === "chat") && isResumable(selectedState)) {
    items.push(item("Resume", "play", () => { void resumeTask(); }));
  }
  items.push(item("Display usage", "chart", () => openCanvas("usage")));
  if (isTerminal(selectedState)) items.push(item("Fork this conversation", "branch", () => { if (selected) void forkTask(selected).catch(error => message(String(error), true)); }));
  menu.replaceChildren(...items);
  const box = el("state-button").getBoundingClientRect();
  menu.hidden = false;
  menu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${box.bottom + 4}px`;
  menu.querySelector<HTMLButtonElement>("button")?.focus();
}
el("state-button").addEventListener("click", event => { event.stopPropagation(); openStateMenu(); });
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", event => { if (!el("state-menu").hidden && event.target instanceof Node && !el("state-menu").contains(event.target)) closeStateMenu(); });
  document.addEventListener("keydown", (event: KeyboardEvent) => { if (event.key === "Escape" && !el("state-menu").hidden) closeStateMenu(); });
}

async function stopResponse(): Promise<void> {
  const task = selected;
  if (!task || stoppingTasks.has(task)) return;
  stoppingTasks.add(task);
  syncSend();
  try {
    await api(`/api/tasks/${encodeURIComponent(task)}/interrupt`, {});
    if (selected === task) await observe(true);
  } catch (error) {
    stoppingTasks.delete(task);
    if (selected === task) syncSend();
    message(error instanceof Error ? error.message : "Could not stop the response. Try again.", true);
  }
}
button("cancel").onclick = () => { void stopResponse(); };

async function rescanProject(): Promise<void> {
  try { await Promise.all([project(), loadHistory()]); message(`Re-scanned ${projectName || "the workspace"}.`); }
  catch (error) { message(error instanceof Error ? error.message : "Refresh failed", true); }
}

// Poll real durable events. No simulated execution or progress percentages.
setInterval(() => { renderCommandProgress(); void observe(); }, 1000);
// Pasting the sign-in link into an already-open tab only changes the hash.
globalThis.addEventListener?.("hashchange", () => { if (!connected) void boot(); else routeSettings(); });
void boot();

// --- Platform pane: health, API keys, backends, webhooks, VS Code ----------
async function loadPlatform(): Promise<void> {
  try {
    const [health, vscode] = await Promise.all([
      api<{ status: string } | null>("/health"),
      api<{ available: boolean } | null>("/api/vscode"),
    ]);
    el("plat-status").textContent = health?.status === "ok" ? "Server is healthy." : "Server status unknown.";
    el("plat-vscode").textContent = vscode?.available ? "code-server is available." : "code-server is not installed.";
  } catch { el("plat-status").textContent = "Could not reach the server."; }
  try {
    const data = await api<{ keys: Array<Record<string, unknown>> } | null>("/api/keys");
    const list = el("plat-keys"); list.replaceChildren();
    for (const key of data?.keys ?? []) {
      const row = make("div", "m4-item"); row.append(make("span", "", String(key.name ?? "Unnamed")));
      row.append(make("span", "muted", (Array.isArray(key.scopes) ? key.scopes : []).join(", ")));
      const del = make("button", "ghost small", "Delete"); del.onclick = async () => {
        try { await request(`/api/keys/${key.id}`, "DELETE"); void loadPlatform(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      row.append(del); list.append(row);
    }
  } catch { void 0; }
  try {
    const data = await api<Array<Record<string, unknown>> | null>("/api/backends");
    const list = el("plat-backends"); list.replaceChildren();
    for (const backend of Array.isArray(data) ? data : []) {
      const id = String(backend.id ?? ""), url = String(backend.url ?? "");
      const health = backend.last_checked == null ? "not checked" : backend.last_ok ? "answering" : "not answering";
      const row = make("div", "m4-item"); row.append(make("span", "", String(backend.name ?? "Backend")));
      row.append(make("span", "muted", `${url} · ${health}`));
      const check = make("button", "ghost small", "Check"); check.onclick = async () => {
        try { const result = await request<{ last_ok: number; detail: string }>(`/api/backends/${id}/check`, "POST");
          message(result.last_ok ? "The backend is answering." : `${result.detail || "Not answering"}.`, !result.last_ok); void loadPlatform(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      // Each Dikdik server has its own sign-in, so its interface opens in its own tab.
      const open = make("button", "ghost small", "Open"); open.onclick = () => { globalThis.open(url, "_blank", "noopener,noreferrer"); };
      const del = make("button", "ghost small", "Delete"); del.onclick = async () => {
        try { await request(`/api/backends/${id}`, "DELETE"); void loadPlatform(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      const actions = make("span", "m4-item-actions"); actions.append(check, open, del);
      row.append(actions); list.append(row);
    }
  } catch { void 0; }
  try {
    const data = await api<Array<Record<string, unknown>> | null>("/api/webhooks");
    const list = el("plat-webhooks"); list.replaceChildren();
    for (const hook of Array.isArray(data) ? data : []) {
      const row = make("div", "m4-item"); row.append(make("span", "", String(hook.url ?? "")));
      const del = make("button", "ghost small", "Delete"); del.onclick = async () => {
        try { await request(`/api/webhooks/${hook.id}`, "DELETE"); void loadPlatform(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      row.append(del); list.append(row);
    }
  } catch { void 0; }
}
el("plat-key-add").addEventListener("click", async () => {
  const fields = await formDialog({ title: "Create an API key", description: "Give this key a name and choose the access it needs.", fields: [
    { name: "name", label: "Key name", required: true, placeholder: "e.g. Local integration" },
    { name: "scopes", label: "Access", type: "select", value: "read", options: [{ value: "read", label: "Read only" }, { value: "read,write", label: "Read and write" }, { value: "read,write,admin", label: "Administrator" }] },
  ], submit: "Create key" });
  if (!fields) return;
  const name = fields.name!.trim(), scopes = fields.scopes!.split(",");
  try { const result = await request<{ token: string }>("/api/keys", "POST", { name, scopes });
    // The server keeps only a hash, so this is the one chance to copy the whole key.
    await showSecret("Your new API key", result.token);
    void loadPlatform(); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });
el("plat-backend-add").addEventListener("click", async () => {
  const fields = await formDialog({ title: "Add a backend", fields: [{ name: "name", label: "Backend name", required: true }, { name: "url", label: "Backend URL", type: "url", required: true, placeholder: "https://your-backend.example" }], submit: "Add backend" });
  if (!fields) return;
  const { name, url } = fields;
  try { await request("/api/backends", "POST", { name, url }); message("Backend added."); void loadPlatform(); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });
el("plat-webhook-add").addEventListener("click", async () => {
  const fields = await formDialog({ title: "Add a webhook", description: "Dikdik will send task events to this address.", fields: [{ name: "url", label: "Webhook URL", type: "url", required: true, placeholder: "https://your-service.example/webhook" }], submit: "Add webhook" });
  if (!fields) return;
  const url = fields.url;
  try { await request("/api/webhooks", "POST", { url }); message("Webhook added."); void loadPlatform(); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });

// --- ACP agents pane -------------------------------------------------------
async function loadAcp(): Promise<void> {
  try {
    const data = await api<{ agents: Array<Record<string, unknown>>; presets: Array<Record<string, unknown>> } | null>("/api/acp-agents");
    acpPresets = data?.presets ?? [];
    const list = el("acp-list"); list.replaceChildren();
    for (const agent of data?.agents ?? []) {
      const id = String(agent.id ?? ""), name = String(agent.name ?? "Agent"), installed = agent.available === true;
      const preset = acpPresets.find(p => p.id === agent.preset);
      const row = make("div", "m4-item"); row.append(make("span", "", name));
      row.append(make("span", "muted", installed ? String(agent.command ?? "") : `${String(agent.command ?? "")} · not installed${preset?.install ? ` (${String(preset.install)})` : ""}`));
      const run = make("button", "ghost small", "Run…") as HTMLButtonElement;
      run.disabled = !installed;
      run.onclick = () => void runAcpAgent(id, name);
      const del = make("button", "ghost small", "Delete"); del.onclick = async () => {
        try { await request(`/api/acp-agents/${id}`, "DELETE"); void loadAcp(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      const actions = make("span", "m4-item-actions"); actions.append(run, del);
      row.append(actions); list.append(row);
    }
  } catch { void 0; }
  try {
    const status = await api<{ connected: boolean } | null>("/api/chatgpt/status");
    el("acp-chatgpt").textContent = status?.connected ? "Signed in." : "Not signed in.";
  } catch { el("acp-chatgpt").textContent = "Could not reach the server."; }
}
let acpPresets: Array<Record<string, unknown>> = [];
/** Runs an ACP agent as a new conversation. Both approvals are asked for here, in plain words,
 *  every time: the agent is a program on this machine and it sends the code to its own provider. */
async function runAcpAgent(id: string, name: string): Promise<void> {
  const fields = await formDialog({ title: `Run ${name}`, description: `${name} will run on this computer, in a throwaway copy of the workspace. `
    + "It can read that copy and send it to its own model provider. Your files change only if you apply its changes afterwards.", fields: [{ name: "objective", label: "What should the agent do?", type: "textarea", required: true }], submit: "Run agent" });
  if (!fields?.objective?.trim()) return;
  const objective = fields.objective;
  try {
    const result = await request<{ id: string }>("/api/tasks", "POST", { objective: objective.trim(), mode: "acp", verification: "syntax",
      approve_external: true, approve_host: true, acp_agent: id });
    (el("settings") as HTMLDialogElement).close?.();
    selectTask(result.id); await loadHistory(); await observe();
  } catch (e) { message(e instanceof Error ? e.message : String(e), true); }
}
el("acp-add").addEventListener("click", async () => {
  const fields = await formDialog({ title: "Add an ACP agent", description: "Connect an installed command-line agent. Choose a preset or enter its command.", fields: [
    { name: "preset", label: "Agent", type: "select", value: String(acpPresets[0]?.id ?? ""), options: [...acpPresets.map(p => ({ value: String(p.id), label: String(p.name ?? p.id) })), { value: "", label: "Custom command" }] },
    { name: "name", label: "Agent name", required: true, showWhen: values => !values.preset },
    { name: "command", label: "Command", placeholder: "e.g. gemini", required: true, showWhen: values => !values.preset },
    { name: "args", label: "Arguments", placeholder: "e.g. --experimental-acp", showWhen: values => !values.preset },
    { name: "credentials", label: "Saved key mappings", placeholder: "ENV_NAME=saved-key-name", help: "Optional, separated by commas. Leave blank to use the preset’s key mappings." },
  ], submit: "Add agent" });
  if (!fields) return;
  const body: Record<string, unknown> = fields.preset ? { preset: fields.preset } : { name: fields.name, command: fields.command, args: fields.args ?? "" };
  if (fields.credentials?.trim()) body.credentials = fields.credentials.split(",").map(c => c.trim()).filter(Boolean);
  try { await request("/api/acp-agents", "POST", body); message("ACP agent added."); void loadAcp(); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });
el("acp-chatgpt-login").addEventListener("click", async () => {
  try { const result = await request<{ user_code: string; verification_uri: string }>("/api/chatgpt/device/start", "POST");
    message(`Go to ${result.verification_uri} and enter ${result.user_code}.`); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });

// --- Apps pane -------------------------------------------------------------
async function loadApps(): Promise<void> {
  try {
    const data = await api<{ apps: Array<Record<string, unknown>> } | null>("/api/apps");
    const list = el("app-list"); list.replaceChildren();
    for (const app of data?.apps ?? []) {
      const name = String(app.name ?? ""), enabled = app.enabled === true;
      const row = make("div", "m4-item"); row.append(make("span", "", name || "App"));
      row.append(make("span", "muted", [app.version, enabled ? "enabled" : "disabled"].filter(Boolean).join(" · ")));
      const open = make("button", "ghost small", "Open") as HTMLButtonElement;
      open.disabled = !enabled;
      open.onclick = () => openApp(name);
      const toggle = make("button", "ghost small", enabled ? "Disable" : "Enable"); toggle.onclick = async () => {
        try { await request(`/api/apps/${encodeURIComponent(name)}/${enabled ? "disable" : "enable"}`, "POST"); void loadApps(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      const del = make("button", "ghost small", "Uninstall"); del.onclick = async () => {
        try { await request(`/api/apps/${encodeURIComponent(name)}`, "DELETE"); void loadApps(); }
        catch (e) { message(e instanceof Error ? e.message : String(e), true); } };
      const actions = make("span", "m4-item-actions"); actions.append(open, toggle, del);
      row.append(actions); list.append(row);
    }
  } catch { void 0; }
}
/** The frame's sandbox (and the page's own CSP sandbox) give the app an opaque origin:
 *  it renders and runs its inline script but cannot reach Dikdik's cookie or API. */
function openApp(name: string): void {
  const dialog = el("app-viewer") as HTMLDialogElement;
  el("app-viewer-name").textContent = name;
  (el("app-viewer-frame") as HTMLIFrameElement).src = `/api/apps/${encodeURIComponent(name)}/bundle`;
  if (!dialog.open) dialog.showModal();
}
el("app-viewer-close").addEventListener("click", () => {
  (el("app-viewer-frame") as HTMLIFrameElement).src = "about:blank";
  (el("app-viewer") as HTMLDialogElement).close();
});
el("app-add").addEventListener("click", async () => {
  const fields = await formDialog({ title: "Install a local app", description: "Choose a name and the folder containing the app.", fields: [{ name: "name", label: "App name", required: true }, { name: "source", label: "Local folder path", required: true, placeholder: "C:\\Projects\\my-app" }], submit: "Install app" });
  if (!fields) return;
  const { name, source } = fields;
  try { await request("/api/apps", "POST", { name, source }); message("App installed."); void loadApps(); }
  catch (e) { message(e instanceof Error ? e.message : String(e), true); } });

// --- Projects: open a folder, start one, or clone a repository ----------------
type ProjectEntry = { path: string; name: string; exists: boolean; current: boolean };
const projectsDialog = el("projects-dialog") as HTMLDialogElement;
function projectStatus(text: string, error = false): void {
  const status = el("projects-status");
  status.textContent = text;
  status.classList.toggle("error-text", error);
}
function showProjectForm(name: string | null): void {
  for (const button of projectsDialog.querySelectorAll<HTMLElement>("[data-project-tab]")) button.setAttribute("aria-selected", String(button.dataset.projectTab === name));
  for (const form of projectsDialog.querySelectorAll<HTMLElement>("[data-project-form]")) form.hidden = form.dataset.projectForm !== name;
  const first = name ? projectsDialog.querySelector<HTMLInputElement>(`[data-project-form="${name}"] input`) : null;
  first?.focus();
}
async function loadProjects(): Promise<void> {
  const data = await api<{ current: { path: string; name: string }; recent: ProjectEntry[] }>("/api/projects");
  el("projects-current-name").textContent = data.current.name;
  el("projects-current-path").textContent = data.current.path;
  const list = el("projects-recent");
  list.replaceChildren(...data.recent.map(entry => {
    const item = make("li");
    const open = make("button", "open-project") as HTMLButtonElement;
    open.type = "button";
    open.append(make("strong", "", entry.name), make("p", "muted", entry.exists ? entry.path : `${entry.path} · folder not found`));
    open.disabled = !entry.exists;
    if (entry.current) open.setAttribute("aria-current", "true");
    open.onclick = () => { if (!entry.current) void switchProject("/api/projects/open", { path: entry.path }, `Opening ${entry.name}…`); };
    const forget = make("button", "ghost icon") as HTMLButtonElement;
    forget.type = "button";
    forget.title = forget.ariaLabel = `Remove ${entry.name} from this list`;
    forget.innerHTML = '<svg class="i"><use href="#i-x"/></svg>';
    forget.hidden = entry.current;
    forget.onclick = async () => { await request("/api/projects/recent", "DELETE", { path: entry.path }); void loadProjects(); };
    item.append(open, forget);
    return item;
  }));
}
/** Every project switch reloads the page: conversations, files and panels all belong to the new folder. */
async function switchProject(route: string, body: Record<string, unknown>, working: string): Promise<void> {
  projectStatus(working);
  for (const button of projectsDialog.querySelectorAll<HTMLButtonElement>("button")) button.disabled = true;
  try {
    await request(route, "POST", body);
    globalThis.location.assign(globalThis.location.pathname);
  } catch (error) {
    projectStatus(error instanceof Error ? error.message : String(error), true);
    for (const button of projectsDialog.querySelectorAll<HTMLButtonElement>("button")) button.disabled = false;
    void loadProjects();
  }
}
function openProjects(form: string | null = null): void {
  projectStatus("");
  showProjectForm(form);
  if (form === "clone") void loadRepos();
  if (!projectsDialog.open) projectsDialog.showModal();
  void loadProjects().catch(error => projectStatus(error instanceof Error ? error.message : String(error), true));
  if (form === "open") projectsDialog.querySelector<HTMLButtonElement>('[data-browse="project-open-path"]')?.click();
}
el("project-picker").addEventListener("click", () => openProjects());
el("topbar-project").addEventListener("click", () => openProjects());

// Clone: the signed-in GitHub account's repositories, newest first, one click to pick.
interface RepoEntry { name: string; description: string; private: boolean; url: string; ssh_url: string }
let repoCache: RepoEntry[] | null = null, gitProtocol = "https";
async function loadRepos(): Promise<void> {
  const box = el("project-repos");
  try {
    const accounts = await api<{ github: { signed_in: boolean; protocol?: string | null } }>("/api/git/accounts");
    if (!accounts.github.signed_in) { box.hidden = true; return; }
    gitProtocol = accounts.github.protocol === "ssh" ? "ssh" : "https";
    box.hidden = false;
    if (!repoCache) { el("project-repos-list").replaceChildren(make("li", "muted", "Loading your repositories…")); repoCache = (await api<{ repos: RepoEntry[] }>("/api/git/repos")).repos; }
    renderRepos();
  } catch { box.hidden = true; }
}
function renderRepos(): void {
  const needle = ((el("project-repos-search") as HTMLInputElement).value ?? "").trim().toLowerCase();
  const shown = (repoCache ?? []).filter(repo => !needle || repo.name.toLowerCase().includes(needle) || repo.description.toLowerCase().includes(needle)).slice(0, 80);
  el("project-repos-list").replaceChildren(...(shown.length ? shown.map(repo => {
    const item = make("li"), pick = make("button") as HTMLButtonElement;
    pick.type = "button";
    pick.append(make("strong", "", `${repo.name}${repo.private ? " · private" : ""}`), make("small", "", repo.description || "No description"));
    pick.onclick = () => {
      (el("project-clone-url") as HTMLInputElement).value = gitProtocol === "ssh" ? repo.ssh_url : repo.url;
      for (const other of el("project-repos-list").querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === pick));
    };
    item.append(pick);
    return item;
  }) : [make("li", "muted", "No repositories match")]));
}
el("project-repos-search").addEventListener("input", renderRepos);
for (const tab of projectsDialog.querySelectorAll<HTMLElement>('[data-project-tab="clone"]')) tab.addEventListener("click", () => { void loadRepos(); });
el("projects-close").addEventListener("click", () => projectsDialog.close());
for (const button of projectsDialog.querySelectorAll<HTMLElement>("[data-project-tab]")) {
  button.addEventListener("click", () => {
    const form = button.getAttribute("aria-selected") === "true" ? null : button.dataset.projectTab ?? null;
    showProjectForm(form);
    if (form === "open") projectsDialog.querySelector<HTMLButtonElement>('[data-browse="project-open-path"]')?.click();
  });
}
const chooseProjectFolder = folderPicker({ make, request });
for (const button of projectsDialog.querySelectorAll<HTMLButtonElement>("[data-browse]")) {
  button.addEventListener("click", async () => {
    const target = el(button.dataset.browse ?? "") as HTMLInputElement;
    button.disabled = true;
    projectStatus("");
    try {
      const picked = await chooseProjectFolder(target.value.trim(), target.id === "project-open-path" ? "Open a project folder" : "Choose project location");
      if (picked) { target.value = picked; target.dispatchEvent(new Event("input", { bubbles: true })); }
    } catch (error) { projectStatus(error instanceof Error ? error.message : String(error), true); }
    finally { button.disabled = false; button.focus(); }
  });
}
el("project-open-form").addEventListener("submit", event => {
  event.preventDefault();
  const path = (el("project-open-path") as HTMLInputElement).value.trim();
  if (path) void switchProject("/api/projects/open", { path }, "Opening…");
});
el("project-new-form").addEventListener("submit", event => {
  event.preventDefault();
  const name = (el("project-new-name") as HTMLInputElement).value.trim();
  if (!name) { projectStatus("Give the project a name.", true); return; }
  void switchProject("/api/projects/new", { name, parent: (el("project-new-parent") as HTMLInputElement).value.trim(),
    git: (el("project-new-git") as HTMLInputElement).checked }, `Creating ${name}…`);
});
el("project-clone-form").addEventListener("submit", event => {
  event.preventDefault();
  const url = (el("project-clone-url") as HTMLInputElement).value.trim();
  if (!url) { projectStatus("Paste the repository URL.", true); return; }
  void switchProject("/api/projects/clone", { url, parent: (el("project-clone-parent") as HTMLInputElement).value.trim() },
    "Cloning… large repositories can take a few minutes.");
});

// --- Connect to host: work on another computer over SSH (ADR-009) ---------------
// Dikdik runs on the host behind an SSH tunnel; its own window (at localhost:<port>) does the work.
// The composer's environment pill chooses where to work, like an editor's remote picker.
let sshSession: { host: string } | null = null;
let sshConnections: SshConnection[] = [];
let sshHosts: SshHost[] = [];
let sshAvailable: { ok: boolean; reason: string | null } = { ok: true, reason: null };
let sshPoll: ReturnType<typeof setTimeout> | undefined;
const sshDialog = el("ssh-dialog") as HTMLDialogElement;
const SSH_DISCONNECT_NOTE = "Dikdik stops on the host, and anything still running there stops with it.";
function sshStatus(text: string, error = false): void {
  const status = el("ssh-status");
  status.textContent = text;
  status.classList.toggle("error-text", error);
}
function setSshSession(session: { host: string } | null): void {
  sshSession = session && typeof session.host === "string" ? session : null;
  if (sshSession) {
    document.title = `SSH: ${sshSession.host} — Dikdik`;
    const cloneHint = document.querySelector("#project-clone-form .hint");
    if (cloneHint) cloneHint.textContent = `Clones on ${sshSession.host} with its own Git sign-in (an SSH key or gh auth login there).`;
  }
  renderSshBadge();
}
function renderSshBadge(): void {
  const view = badge(sshSession, sshConnections), chip = el("ssh-badge");
  chip.hidden = view === null;
  setClass(chip, "remote", sshSession !== null);
  if (view) { el("ssh-badge-text").textContent = view.text; chip.title = view.title; chip.setAttribute("aria-label", view.title); }
  const env = environmentLabel(sshSession), pill = el("env-pill");
  el("env-label").textContent = env.text;
  pill.title = env.title;
  setClass(pill, "remote", env.remote);
  pill.querySelector?.("use")?.setAttribute("href", env.remote ? "#i-server" : "#i-cpu");
}
async function loadSshHosts(): Promise<void> {
  try {
    const data = await api<{ available: boolean; reason: string | null; hosts: SshHost[] }>("/api/ssh/hosts");
    sshAvailable = { ok: data.available !== false, reason: data.reason ?? null };
    sshHosts = Array.isArray(data.hosts) ? data.hosts : [];
  } catch { sshHosts = []; }
  const hint = el("project-remote-hint");
  (el("project-remote-connect") as HTMLButtonElement).disabled = !sshAvailable.ok;
  if (!sshAvailable.ok && sshAvailable.reason) { hint.textContent = sshAvailable.reason; hint.classList.add("error-text"); }
  el("project-remote-hosts").replaceChildren(...sshHosts.map(host => {
    const option = make("option") as HTMLOptionElement;
    option.value = host.name; option.label = hostLabel(host);
    return option;
  }));
}
async function refreshSsh(): Promise<void> {
  if (sshPoll !== undefined) clearTimeout(sshPoll);
  sshPoll = undefined;
  try {
    const data = await api<{ connections?: unknown }>("/api/ssh/connections");
    sshConnections = Array.isArray(data?.connections) ? data.connections as SshConnection[] : [];
  } catch { sshConnections = []; }
  renderSshConnections();
  renderSshBadge();
  const busy = sshConnections.some(c => c.state === "connecting" || c.state === "host_key");
  if (busy || (sshDialog.open && sshConnections.some(isLive))) sshPoll = setTimeout(() => { void refreshSsh(); }, busy ? 800 : 3000);
}
// Folder or Repository: a repository is cloned on the host (with the host's Git sign-in), then opened.
type SshKind = "folder" | "repo";
let sshKind: SshKind = "folder";
function setSshKind(kind: SshKind): void {
  sshKind = kind;
  for (const tab of sshDialog.querySelectorAll<HTMLElement>("[data-ssh-kind]")) tab.setAttribute("aria-selected", String(tab.dataset.sshKind === kind));
  for (const pane of sshDialog.querySelectorAll<HTMLElement>("[data-ssh-pane]")) pane.hidden = pane.dataset.sshPane !== kind;
  (el("project-remote-connect") as HTMLButtonElement).textContent = kind === "repo" ? "Clone and connect" : "Connect";
  if (kind === "repo") {
    const parent = input("ssh-repo-parent");
    if (!parent.value) parent.value = storageGet("dikdik.ssh.parent") || "~/projects";
    void loadSshRepos();
  }
  renderSshRepoHint();
}
function renderSshRepoHint(): void {
  const url = input("ssh-repo-url").value;
  const base = "The host clones with its own Git sign-in (gh auth login or an SSH key there). An existing clone of the same repository is opened as it is.";
  el("ssh-repo-hint").textContent = url.trim() && !checkRepository(url) ? `Opens ${cloneTarget(url, input("ssh-repo-parent").value)} on the host. ${base}` : base;
}
// The list comes from this computer's GitHub sign-in (as in Clone repository); only the URL goes to the host.
async function loadSshRepos(): Promise<void> {
  const box = el("ssh-repos");
  try {
    const accounts = await api<{ github: { signed_in: boolean; protocol?: string | null } }>("/api/git/accounts");
    if (!accounts.github.signed_in) { box.hidden = true; return; }
    gitProtocol = accounts.github.protocol === "ssh" ? "ssh" : "https";
    box.hidden = false;
    if (!repoCache) { el("ssh-repos-list").replaceChildren(make("li", "muted", "Loading your repositories…")); repoCache = (await api<{ repos: RepoEntry[] }>("/api/git/repos")).repos; }
    renderSshRepos();
  } catch { box.hidden = true; }
}
function renderSshRepos(): void {
  const needle = input("ssh-repos-search").value.trim().toLowerCase(), chosen = input("ssh-repo-url").value.trim();
  const shown = (repoCache ?? []).filter(repo => !needle || repo.name.toLowerCase().includes(needle) || repo.description.toLowerCase().includes(needle)).slice(0, 80);
  el("ssh-repos-list").replaceChildren(...(shown.length ? shown.map(repo => {
    const item = make("li"), pick = make("button") as HTMLButtonElement, url = gitProtocol === "ssh" ? repo.ssh_url : repo.url;
    pick.type = "button";
    pick.setAttribute("aria-pressed", String(url === chosen));
    pick.append(make("strong", "", `${repo.name}${repo.private ? " · private" : ""}`), make("small", "", repo.description || "No description"));
    pick.onclick = () => {
      input("ssh-repo-url").value = url;
      for (const other of el("ssh-repos-list").querySelectorAll("button")) other.setAttribute("aria-pressed", String(other === pick));
      renderSshRepoHint();
    };
    item.append(pick);
    return item;
  }) : [make("li", "muted", "No repositories match")]));
}
/** The Connect to host dialog, optionally with a host already chosen from the environment menu. */
function openSsh(host = "", kind?: SshKind): void {
  sshStatus("");
  if (projectsDialog.open) projectsDialog.close();
  const hostField = input("project-remote-host"), folderField = input("project-remote-folder"), last = storageGet("dikdik.ssh.last");
  let saved: { host?: unknown; folder?: unknown } = {};
  try { saved = last ? JSON.parse(last) as typeof saved : {}; } catch { /* an old or hand-edited value: start empty */ }
  if (host) {
    hostField.value = host;
    if (saved.host !== host) folderField.value = "";
  }
  if (!hostField.value && typeof saved.host === "string") hostField.value = saved.host;
  if (!folderField.value && typeof saved.folder === "string" && saved.host === hostField.value) folderField.value = saved.folder;
  if (!sshDialog.open) sshDialog.showModal();
  setSshKind(kind ?? sshKind);
  (hostField.value ? (sshKind === "repo" ? input("ssh-repo-url") : folderField) : hostField).focus();
  void loadSshHosts();
  void refreshSsh();
}
async function sshConnect(host: string, folder: string, repo = ""): Promise<void> {
  const problem = checkHost(host) ?? (repo ? checkRepository(repo) ?? checkFolder(folder || "~/projects") : checkFolder(folder));
  if (problem) { sshStatus(problem, true); return; }
  sshStatus("");
  if (repo) storageSet("dikdik.ssh.parent", folder.trim());
  else storageSet("dikdik.ssh.last", JSON.stringify({ host: host.trim(), folder: folder.trim() }));
  try { await request("/api/ssh/connections", "POST", { host: host.trim(), folder: folder.trim(), ...(repo ? { repo: repo.trim() } : {}) }); }
  catch (error) { sshStatus(error instanceof Error ? error.message : String(error), true); }
  void refreshSsh();
}
async function sshOpen(connection: SshConnection): Promise<void> {
  const link = await request<{ url: string }>(`/api/ssh/connections/${connection.id}/link`, "POST", {});
  // The desktop app has one window: it moves to the host and offers the way back after Disconnect.
  if (windowApi()) { globalThis.location.assign(link.url); return; }
  const opened = globalThis.open(link.url, "_blank");
  if (opened) opened.opener = null;
  else sshStatus("The browser blocked the new window. Allow pop-ups for this address, then press Open again.", true);
}
async function sshAct(connection: SshConnection, action: string): Promise<void> {
  try {
    if (action === "open") await sshOpen(connection);
    else if (action === "trust") await request(`/api/ssh/connections/${connection.id}/trust`, "POST", { fingerprint: connection.host_keys[0]?.fingerprint });
    else if (action === "retry") await request("/api/ssh/connections", "POST", connection.repo
      ? { host: connection.host, folder: connection.parent ?? "~/projects", repo: connection.repo }
      : { host: connection.host, folder: connection.folder });
    else {
      if (action === "disconnect" && !await confirmDialog(`Disconnect from ${connection.host}?`, SSH_DISCONNECT_NOTE, "Disconnect", true)) { renderSshConnections(true); return; }
      await request(`/api/ssh/connections/${connection.id}`, "DELETE");
    }
  } catch (error) { sshStatus(error instanceof Error ? error.message : String(error), true); }
  sshRendered = "";
  void refreshSsh();
}
const SSH_ACTION_LABELS: Record<string, string> = { open: "Open", disconnect: "Disconnect", trust: "Trust and connect", cancel: "Cancel", retry: "Connect again" };
let sshRendered = "";
function renderSshConnections(force = false): void {
  // Polling must not replace the buttons under the pointer or the keyboard focus when nothing changed.
  const shown = JSON.stringify(sshConnections.map(connection => ({ ...connection, created: 0 })));
  if (shown === sshRendered && !force) return;
  sshRendered = shown;
  el("projects-remote").hidden = sshConnections.length === 0;
  el("projects-remote-list").replaceChildren(...sshConnections.map(connection => {
    const view = connectionView(connection), item = make("li", `remote-host tone-${view.tone}`);
    const text = make("div", "remote-host-text");
    text.append(make("strong", "", connection.host), make("p", "muted", connection.repo ? `${connection.folder} · from ${connection.repo}` : connection.folder),
      make("p", "remote-host-status", view.status));
    if (connection.state === "host_key") {
      const keys = make("div", "remote-host-key");
      keys.append(make("p", "", `First connection to ${connection.host}. Compare this fingerprint with the host's own (on the host: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub) before trusting it. It is then saved in your known_hosts.`));
      for (const key of connection.host_keys) keys.append(make("code", "", `${key.type} ${key.fingerprint}`));
      text.append(keys);
    }
    const actions = make("div", "remote-host-actions");
    for (const action of view.actions) {
      const primary = action === "open" || action === "trust";
      const control = make("button", primary ? "primary small" : "ghost small", SSH_ACTION_LABELS[action] ?? action) as HTMLButtonElement;
      control.type = "button";
      control.onclick = () => { control.disabled = true; void sshAct(connection, action); };
      actions.append(control);
    }
    item.append(text, actions);
    return item;
  }));
}
function showDisconnected(host: string): void {
  const panel = make("div", "ssh-disconnected"), back = backTarget(document.referrer);
  panel.append(make("h2", "", `Disconnected from ${host}`), make("p", "muted", "Dikdik has stopped on the host and the SSH tunnel is closed."));
  if (back && back !== `${globalThis.location.protocol}//${globalThis.location.host}/`) {
    const link = make("a", "primary small", "Back to this computer") as HTMLAnchorElement;
    link.href = back;
    panel.append(link);
  } else panel.append(make("p", "muted", "You can close this window."));
  document.body.replaceChildren(panel);
}
async function disconnectSession(): Promise<void> {
  if (!sshSession) return;
  const host = sshSession.host;
  if (!await confirmDialog(`Disconnect from ${host}?`, SSH_DISCONNECT_NOTE, "Disconnect", true)) return;
  try { await request("/api/ssh/session/disconnect", "POST", {}); showDisconnected(host); }
  catch (error) { message(error instanceof Error ? error.message : String(error), true); }
}

// The environment menu: Local, live SSH connections, hosts from ~/.ssh/config, Add SSH connection.
const envMenu = el("env-menu"), envPill = el("env-pill");
function closeEnvMenu(): void { envMenu.hidden = true; envPill.setAttribute("aria-expanded", "false"); }
function renderEnvMenu(): void {
  const row = (iconName: string, label: string, detail: string | null, run: (() => void) | null, current = false, className = ""): HTMLElement => {
    const node = make("button", `env-item ${className}`.trim()) as HTMLButtonElement;
    node.type = "button";
    node.setAttribute("role", current ? "menuitemradio" : "menuitem");
    if (current) node.setAttribute("aria-checked", "true");
    const words = make("span", "env-item-text");
    words.append(make("span", "env-item-label", label));
    if (detail) words.append(make("small", "", detail));
    node.append(icon(iconName), words);
    if (current) node.append(icon("check"));
    node.onclick = () => { closeEnvMenu(); run?.(); };
    if (!run) node.disabled = !current;
    return node;
  };
  envMenu.replaceChildren(...environmentMenu(sshSession, sshConnections, sshAvailable.ok ? sshHosts : []).map(item => {
    switch (item.kind) {
      case "heading": return make("p", "menu-note env-heading", item.label);
      case "local": return row("cpu", item.label, item.detail, null, item.current);
      case "session": return row("server", item.label, item.detail, null, item.current);
      case "disconnect": return row("x", item.label, null, () => { void disconnectSession(); }, false, "danger-item");
      case "connection": {
        const connection = item.connection;
        return row("server", item.label, item.detail, () => {
          if (connection.state === "connected") void sshOpen(connection).catch(error => message(error instanceof Error ? error.message : String(error), true));
          else openSsh();
        });
      }
      case "host": return row("server", item.label, item.detail, () => openSsh(item.host));
      case "remote-repo": return row("branch", item.label, item.detail, sshAvailable.ok ? () => openSsh("", "repo") : null);
      case "clone": return row("branch", item.label, item.detail, () => openProjects("clone"));
      case "add": return row("plus", item.label, sshAvailable.ok ? null : sshAvailable.reason, sshAvailable.ok ? () => openSsh() : null);
      default: return row("sliders", item.label, null, () => openSsh());
    }
  }));
}
async function toggleEnvMenu(): Promise<void> {
  if (!envMenu.hidden) { closeEnvMenu(); return; }
  renderEnvMenu();
  envMenu.hidden = false;
  envPill.setAttribute("aria-expanded", "true");
  const place = (): void => {
    const box = envPill.getBoundingClientRect();
    envMenu.style.left = `${Math.max(8, Math.min(box.left, innerWidth - envMenu.offsetWidth - 8))}px`;
    envMenu.style.top = `${Math.max(8, box.top - envMenu.offsetHeight - 6)}px`;
  };
  place();
  envMenu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  if (!sshSession) {
    await Promise.all([loadSshHosts(), refreshSsh()]);
    if (!envMenu.hidden) { renderEnvMenu(); place(); }
  }
}
envPill.addEventListener("click", event => { event.stopPropagation(); void toggleEnvMenu(); });
envMenu.addEventListener("click", event => event.stopPropagation());
if (typeof document.addEventListener === "function") {
  document.addEventListener("click", () => { if (!envMenu.hidden) closeEnvMenu(); });
  document.addEventListener("keydown", (event: KeyboardEvent) => { if (event.key === "Escape" && !envMenu.hidden) { closeEnvMenu(); envPill.focus(); } });
}
el("ssh-badge").addEventListener("click", () => { if (sshSession) void disconnectSession(); else openSsh(); });
el("projects-connect-host").addEventListener("click", () => openSsh());
el("ssh-close").addEventListener("click", () => sshDialog.close());
el("project-remote-form").addEventListener("submit", event => {
  event.preventDefault();
  if (sshKind === "repo") void sshConnect(input("project-remote-host").value, input("ssh-repo-parent").value, input("ssh-repo-url").value);
  else void sshConnect(input("project-remote-host").value, input("project-remote-folder").value);
});
for (const tab of sshDialog.querySelectorAll<HTMLElement>("[data-ssh-kind]")) tab.addEventListener("click", () => setSshKind(tab.dataset.sshKind === "repo" ? "repo" : "folder"));
el("ssh-repos-search").addEventListener("input", renderSshRepos);
el("ssh-repo-url").addEventListener("input", () => { renderSshRepoHint(); renderSshRepos(); });
el("ssh-repo-parent").addEventListener("input", renderSshRepoHint);

// --- Settings → Git: this computer's own GitHub / GitLab sign-ins ---------------
interface GitAccount { installed: boolean; signed_in: boolean; account?: string | null; protocol?: string | null; install: string; cli: string }
interface GitAccounts { git: { installed: boolean; name: string; email: string; credential_helper: string }; github: GitAccount; gitlab: GitAccount }
async function loadGitAccounts(): Promise<void> {
  const mount = el("panel-git");
  let data: GitAccounts;
  try { data = await api<GitAccounts>("/api/git/accounts"); }
  catch (error) { mount.replaceChildren(make("p", "error", error instanceof Error ? error.message : "Could not read Git accounts")); return; }
  const card = (title: string, provider: "github" | "gitlab", account: GitAccount) => {
    const box = make("section", "git-card"), head = make("div", "git-card-head");
    const state = make("span", account.signed_in ? "state ok" : "state",
      !account.installed ? "CLI not installed" : account.signed_in ? `Signed in${account.account ? ` as ${account.account}` : ""}` : "Not signed in");
    head.append(icon("branch"), make("strong", "", title), state);
    box.append(head);
    const row = make("div", "row");
    if (!account.installed) {
      const link = make("a", "secondary small", `Install the ${title} CLI (${account.cli})`) as HTMLAnchorElement;
      link.href = account.install; link.target = "_blank"; link.rel = "noopener noreferrer";
      row.append(link);
      box.append(row, make("p", "muted", `Then come back and press Refresh. The ${account.cli} tool keeps your sign-in in this computer's keyring.`));
      return box;
    } else {
      const signIn = make("button", account.signed_in ? "ghost small" : "primary small", account.signed_in ? "Sign in again" : "Sign in with browser") as HTMLButtonElement;
      signIn.type = "button";
      signIn.onclick = async () => {
        signIn.disabled = true;
        try {
          let job = await request<{ state: string; code: string | null; url: string | null; error: string | null }>(`/api/git/accounts/${provider}/login`, "POST", {});
          const info = make("div", "git-signin");
          if (job.code) info.append(make("p", "", "Enter this code on the page that opened in your browser:"), make("span", "git-code", job.code));
          if (job.url) { const open = make("a", "", job.url) as HTMLAnchorElement; open.href = job.url; open.target = "_blank"; open.rel = "noopener noreferrer"; info.append(open); }
          box.append(info);
          for (let tries = 0; tries < 150 && job.state === "waiting"; tries++) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            job = await api(`/api/git/accounts/${provider}/login`);
          }
          message(job.state === "done" ? `Signed in to ${title}. Git now uses this sign-in.` : job.error || "The sign-in did not finish", job.state !== "done");
        } catch (error) { message(error instanceof Error ? error.message : "Sign-in failed", true); }
        void loadGitAccounts();
      };
      row.append(signIn);
      if (provider === "github" && account.signed_in) {
        const setup = make("button", "ghost small", "Use for Git pushes and pulls") as HTMLButtonElement; setup.type = "button";
        setup.title = "Runs gh auth setup-git so plain Git uses your GitHub sign-in";
        setup.onclick = async () => { try { await request("/api/git/accounts/github/setup-git", "POST", {}); message("Git now uses your GitHub sign-in."); void loadGitAccounts(); } catch (error) { message(error instanceof Error ? error.message : "Setup failed", true); } };
        row.append(setup);
        box.append(make("p", "muted", `Git transfers use ${account.protocol === "ssh" ? "SSH keys" : "HTTPS with this sign-in"}. Your repositories appear under Projects → Clone repository.`));
      }
    }
    box.append(row);
    return box;
  };
  const identity = make("section", "git-card");
  const idHead = make("div", "git-card-head");
  idHead.append(icon("pencil"), make("strong", "", "Commit identity"), make("span", "state", data.git.installed ? "" : "Git not installed"));
  identity.append(idHead, make("p", "", data.git.name || data.git.email ? `${data.git.name || "(no name)"} <${data.git.email || "no email"}>` : "Not set yet."),
    make("p", "muted", `Credential helper: ${data.git.credential_helper || "none"}. Change the name Dikdik commits with under General → Git identity.`));
  const refresh = make("button", "ghost small", "Refresh") as HTMLButtonElement; refresh.type = "button"; refresh.onclick = () => { void loadGitAccounts(); };
  mount.replaceChildren(card("GitHub", "github", data.github), card("GitLab", "gitlab", data.gitlab), identity, refresh);
}

// Register the panes for lazy loading on first open.
Object.assign(refreshPanels, { platform: loadPlatform, acp: loadAcp, apps: loadApps, git: loadGitAccounts });

// --- desktop self-update --------------------------------------------------
// The sidebar button is the whole flow: one click downloads and verifies the release, then Dikdik
// closes, installs it and reopens in the new version (sidebarUpdate decides what it shows).
const UPDATE_BUSY = new Set(["downloading", "verifying", "installing", "restarting"]);
let updateInfo: UpdateInfo | null = null, updateState: UpdateStatus = { state: "idle" }, updateConfirm = false;
let updatePoll: ReturnType<typeof setTimeout> | null = null, updateChecking = false;
const updateEl = (id: string): HTMLElement | null => document.getElementById(id);
function runningTaskCount(): number { return lastTasks.filter(task => task.state === "running" || task.state === "queued").length; }
// "Later" skips one version across restarts. The offer stays up through re-renders (checks, Settings)
// until it is answered; once answered it is not offered again this session.
const UPDATE_SNOOZE_KEY = "dikdik.update.snooze";
let updatePromptAnswered = "", updatePromptAction: UpdateAction = "none";
function answerUpdatePrompt(): void { updatePromptAnswered = updateInfo?.latest ?? ""; }
function readUpdateSnooze(): string { try { return globalThis.localStorage?.getItem(UPDATE_SNOOZE_KEY) ?? ""; } catch { return ""; } }
function writeUpdateSnooze(version: string): void { try { if (version) globalThis.localStorage?.setItem(UPDATE_SNOOZE_KEY, version); else globalThis.localStorage?.removeItem(UPDATE_SNOOZE_KEY); } catch { /* storage may be unavailable */ } }

function renderUpdate(): void {
  const version = updateEl("update-version");
  if (version) version.textContent = updateInfo?.current || version.textContent || "—";
  const view = sidebarUpdate(updateInfo, updateState, runningTaskCount(), updateConfirm);
  const button = updateEl("sidebar-update") as HTMLButtonElement | null;
  if (button) {
    button.hidden = view.hidden;
    button.dataset.tone = view.tone;
    button.disabled = view.action === "none";
    button.title = view.title;
    button.setAttribute?.("aria-label", view.title);
    const label = button.querySelector?.(".update-label"); if (label) label.textContent = view.label;
    const fill = button.querySelector?.(".update-fill") as HTMLElement | null;
    button.classList?.toggle("has-progress", view.progress !== null || view.tone === "busy");
    if (fill) fill.style.width = view.progress === null ? "" : `${view.progress}%`;
  }
  renderUpdateSettings();
  const pop = updateEl("update-pop"), textEl = updateEl("update-pop-text");
  const go = updateEl("update-pop-go") as HTMLButtonElement | null;
  let prompt = "", action: UpdateAction = "none", goLabel = "Update now";
  if (updateConfirm) {
    prompt = view.prompt;
    action = "start";
  } else {
    const rec = updateRecommendation(updateInfo, updateState, runningTaskCount(), readUpdateSnooze(),
      updatePromptAnswered !== "" && updatePromptAnswered === updateInfo?.latest);
    if (rec.show) {
      prompt = rec.text;
      action = updateInfo?.can_install ? "start" : updateInfo?.pip_command ? "copy" : "open";
      goLabel = updateInfo?.can_install ? "Update now" : updateInfo?.pip_command ? "Copy command" : "Open release page";
    }
  }
  updatePromptAction = action;
  if (pop) pop.hidden = !prompt;
  if (textEl) textEl.textContent = prompt;
  if (go) go.textContent = goLabel;
  const badge = Boolean(updateInfo?.available) && !UPDATE_BUSY.has(updateState.state);
  for (const id of ["open-settings", "rail-settings"]) updateEl(id)?.classList?.toggle("has-update", badge);
}
function updatePlatformNote(): string {
  switch (updateInfo?.install) {
    case "windows": return "Dikdik closes, the installer runs silently, and Dikdik reopens in the new version.";
    case "macos": return "Dikdik swaps the app bundle and reopens in the new version.";
    case "linux": return "The system asks for the administrator password, installs the package, and Dikdik reopens.";
    case "python": return "This copy runs from Python: copy the upgrade command, then restart Dikdik.";
    default: return "";
  }
}
function renderUpdateSettings(): void {
  const version = updateEl("update-version");
  if (version) version.textContent = updateInfo?.current || "-";
  const status = updateEl("update-status-text");
  if (status) {
    if (!updateInfo) status.textContent = "Checking for updates...";
    else if (updateInfo.error) status.textContent = "Could not reach the release server. Try again later.";
    else if (updateInfo.available) status.textContent = `Dikdik ${updateInfo.latest} is available. ${updatePlatformNote()}`.trim();
    else status.textContent = `Dikdik ${updateInfo.current} is up to date.`;
  }
  const install = updateEl("update-install") as HTMLButtonElement | null;
  const busy = UPDATE_BUSY.has(updateState.state);
  if (install) {
    install.hidden = !updateInfo?.available;
    install.disabled = busy;
    install.textContent = updateInfo?.can_install ? (busy ? "Updating..." : "Download and install")
      : updateInfo?.pip_command ? "Copy upgrade command" : "Open release page";
  }
  const wrap = updateEl("update-notes-wrap"), notes = updateEl("update-notes");
  const text = updateInfo?.available ? (updateInfo.notes ?? "").trim() : "";
  if (wrap) wrap.hidden = !text;
  if (notes) notes.textContent = text;
}
async function loadUpdateCheck(force = false): Promise<void> {
  if (updateChecking || UPDATE_BUSY.has(updateState.state)) return;
  updateChecking = true;
  try { updateInfo = await api<UpdateInfo>(`/api/desktop/update/check${force ? "?force=1" : ""}`); }
  catch { updateInfo = { current: updateInfo?.current ?? "", latest: "", available: false, error: "unreachable" }; }
  finally { updateChecking = false; }
  if (updateState.state === "failed" || updateState.cancelled) updateState = { state: "idle" };
  renderUpdate();
}
async function pollUpdate(): Promise<void> {
  if (updatePoll !== null) { clearTimeout(updatePoll); updatePoll = null; }
  try { updateState = await api<UpdateStatus>("/api/desktop/update/status"); }
  catch { if (updateState.state === "restarting" || updateState.state === "installing") return; }  // the old window is closing
  renderUpdate();
  if (UPDATE_BUSY.has(updateState.state)) updatePoll = setTimeout(() => void pollUpdate(), updateState.state === "downloading" ? 400 : 1000);
}
async function startUpdate(): Promise<void> {
  updateConfirm = false;
  updateState = { state: "downloading", latest: updateInfo?.latest ?? "", done: 0, total: updateInfo?.asset?.size ?? 0 };
  renderUpdate();
  try {
    const reply = await api<UpdateStatus & { ok: boolean }>("/api/desktop/update/apply", {});
    if (!reply.ok) throw new Error(reply.error || "The update could not start.");
    updateState = reply;
    void pollUpdate();
  } catch (error) {
    updateState = { state: "failed", error: error instanceof Error ? error.message : "The update could not start." };
    renderUpdate();
  }
}
/** After a restart, say once whether the update took effect. */
async function reportPreviousUpdate(): Promise<void> {
  const state = await api<UpdateStatus>("/api/desktop/update/status").catch(() => null);
  if (!state?.previous) return;
  const { ok, from, to, detail } = state.previous;
  message(ok ? `Dikdik updated to ${to}.` : `The update to ${to} didn’t finish${detail ? ` (${detail})` : ""}; you’re still on ${from}. Use the Update button in the sidebar to try again.`, !ok);
  void request("/api/desktop/update/dismiss", "POST", {}).catch(() => undefined);
}
function applyUpdateAction(action: UpdateAction): void {
  if (action === "start") void startUpdate();
  else if (action === "confirm") { updateConfirm = true; renderUpdate(); (updateEl("update-pop-go") as HTMLButtonElement | null)?.focus?.(); }
  else if (action === "copy" && updateInfo?.pip_command) { void copyText(updateInfo.pip_command, updateEl("sidebar-update") as HTMLButtonElement); message("Copied the pip upgrade command. Run it, then restart Dikdik."); }
  else if (action === "open" && updateInfo?.url) globalThis.open?.(updateInfo.url, "_blank", "noopener");
  else if (action === "retry") { updateState = { state: "idle" }; void loadUpdateCheck(true).then(() => { if (updateInfo?.can_install) void startUpdate(); }); }
  else if (action === "cancel") void request<UpdateStatus>("/api/desktop/update/cancel", "POST", {}).then(state => { updateState = state; renderUpdate(); }).catch(() => undefined);
}
updateEl("sidebar-update")?.addEventListener("click", () => {
  answerUpdatePrompt();
  applyUpdateAction(sidebarUpdate(updateInfo, updateState, runningTaskCount(), updateConfirm).action);
});
updateEl("update-pop-go")?.addEventListener("click", () => { answerUpdatePrompt(); applyUpdateAction(updatePromptAction); });
updateEl("update-pop-later")?.addEventListener("click", () => {
  if (updateConfirm) { updateConfirm = false; renderUpdate(); return; }
  answerUpdatePrompt();
  if (updateInfo?.latest) writeUpdateSnooze(updateInfo.latest);
  renderUpdate();
});
updateEl("update-check-now")?.addEventListener("click", () => { message("Checking for updates..."); void loadUpdateCheck(true); });
updateEl("update-install")?.addEventListener("click", () => {
  answerUpdatePrompt();
  applyUpdateAction(updateInfo?.can_install ? "start" : updateInfo?.pip_command ? "copy" : "open");
});
document.addEventListener?.("keydown", event => { if (event.key === "Escape" && updateConfirm) { updateConfirm = false; renderUpdate(); } });
void reportPreviousUpdate();
void pollUpdate();
// Look again every six hours while Dikdik stays open.
const UPDATE_RECHECK_MS = 6 * 60 * 60 * 1000;
function scheduleUpdateCheck(): void {
  setTimeout(() => {
    if (!document.hidden && appSettings?.update_checks !== false) void loadUpdateCheck(true);
    scheduleUpdateCheck();
  }, UPDATE_RECHECK_MS);
}
scheduleUpdateCheck();
