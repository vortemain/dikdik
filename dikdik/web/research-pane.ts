/**
 * Settings → Web research. Dikdik Search answers searches with nothing to set up; a Tavily key is
 * optional and used first. People who run their own SearXNG or Firecrawl add them under Advanced.
 * Keys and addresses go to the server once and are never shown again.
 */
import type { PaneDeps } from "./models-pane";

type ResearchService = "dikdik" | "tavily" | "searxng" | "firecrawl";
interface ServiceState { connected?: boolean; available?: boolean; enabled?: boolean; url?: string | null; key_set?: boolean; problem?: string | null }
export interface ResearchStatus { configured: boolean; order: string[]; services: Partial<Record<ResearchService, ServiceState>> }
interface Field { name: "api_key" | "url"; label: string; secret: boolean }

export function researchSummary(status: ResearchStatus | null): string {
  const order = status?.order ?? [];
  return order.length ? `Searching with ${order.join(", then ")}` : "Web search is off";
}

export function researchPane(root: HTMLElement, deps: PaneDeps): () => Promise<void> {
  const { request, make, message } = deps;
  let status: ResearchStatus | null = null;
  let advancedOpen = false;
  const fail = (error: unknown) => message(error instanceof Error ? error.message : "Something went wrong", true);
  const button = (label: string, className: string, onclick: () => void) => {
    const node = make("button", className, label) as HTMLButtonElement; node.type = "button"; node.onclick = onclick; return node;
  };

  async function load(): Promise<void> {
    status = await request<ResearchStatus>("/api/research", "GET");
    render();
  }

  function change(body: Record<string, unknown>, method = "POST"): Promise<void> {
    return request<ResearchStatus>("/api/research", method, body).then(next => { status = next; render(); });
  }

  function test(service: ResearchService, title: string): HTMLButtonElement {
    return button("Test", "ghost small", () => {
      void request<{ ok: boolean; results?: number; error?: string }>("/api/research/test", "POST", { service })
        .then(result => { message(result.ok ? `${title} works: ${result.results ?? 0} results.` : `${title}: ${result.error ?? "failed"}`, !result.ok); return load(); })
        .catch(fail);
    });
  }

  function card(title: string, state: string, about: string, problem?: string | null): HTMLElement {
    const box = make("div", "research-service");
    box.append(make("strong", "", `${title} · ${state}`), make("p", "muted", about));
    if (problem) box.append(make("p", "research-problem", `Last problem: ${problem}`));
    return box;
  }

  function dikdikCard(): HTMLElement {
    const state = status?.services.dikdik;
    if (!state?.available) return card("Dikdik Search", "Not available in this build", "This copy of Dikdik has no Dikdik Search address. Connect Tavily, or add your own services under Advanced.");
    const box = card("Dikdik Search", state.enabled ? "On" : "Off",
      "Free web search and page reading for every Dikdik user. Nothing to set up. Searches and the addresses of pages "
      + "Dikdik cannot read itself are sent to the Dikdik Search service; your files, code and keys never are.", state.problem);
    const actions = make("div", "research-actions");
    actions.append(button(state.enabled ? "Turn off" : "Turn on", state.enabled ? "ghost small" : "primary small",
      () => { void change({ service: "dikdik", enabled: !state.enabled }).catch(fail); }));
    if (state.enabled) actions.append(test("dikdik", "Dikdik Search"));
    box.append(actions);
    return box;
  }

  function keyCard(service: ResearchService, title: string, about: string, fields: Field[]): HTMLElement {
    const state = status?.services[service];
    const shown = state?.connected ? `Connected${state.url ? ` · ${state.url}` : ""}` : "Not connected";
    const box = card(title, shown, about, state?.problem);
    const form = make("form", "provider-connect");
    const inputs = fields.map(field => {
      const input = make("input") as HTMLInputElement;
      input.type = field.secret ? "password" : "url"; input.autocomplete = "off";
      input.placeholder = field.label; input.setAttribute("aria-label", field.label);
      form.append(input);
      return [field.name, input] as const;
    });
    const submit = make("button", "primary small", state?.connected ? "Replace" : "Connect") as HTMLButtonElement;
    submit.type = "submit";
    form.append(submit);
    form.onsubmit = event => {
      event.preventDefault();
      const body: Record<string, string> = { service };
      for (const [name, input] of inputs) { if (input.value.trim()) body[name] = input.value.trim(); input.value = ""; }
      submit.disabled = true;
      void change(body).catch(error => { submit.disabled = false; fail(error); });
    };
    box.append(form);
    if (state?.connected) {
      const actions = make("div", "research-actions");
      actions.append(test(service, title), button("Disconnect", "ghost small", () => { void change({ service }, "DELETE").catch(fail); }));
      box.append(actions);
    }
    return box;
  }

  function render(): void {
    const head = make("div", "research-head");
    head.append(make("p", "lead", researchSummary(status)),
      make("p", "muted", "The agent searches the web and reads pages in chat and in code tasks. Services are tried in order; "
        + "when one fails the next answers, and the problem shows here instead of in the conversation."));
    const advanced = make("details", "research-advanced") as HTMLDetailsElement;
    advanced.open = advancedOpen;
    advanced.ontoggle = () => { advancedOpen = advanced.open; };
    advanced.append(make("summary", "", "Advanced: your own SearXNG or Firecrawl (optional)"),
      keyCard("searxng", "SearXNG", "Your own SearXNG instance, for example http://127.0.0.1:8888. Turn on json in search.formats in its settings.yml.",
        [{ name: "url", label: "SearXNG address", secret: false }]),
      keyCard("firecrawl", "Firecrawl", "Your own Firecrawl or a Firecrawl cloud key. Used first for reading pages as clean Markdown.",
        [{ name: "api_key", label: "Firecrawl API key", secret: true }, { name: "url", label: "Self-hosted address (optional)", secret: false }]));
    root.replaceChildren(head, dikdikCard(),
      keyCard("tavily", "Tavily (optional)", "Your own Tavily key. When connected it is tried first, and it also reads pages other readers cannot.",
        [{ name: "api_key", label: "Tavily API key", secret: true }]),
      advanced);
  }

  return load;
}
