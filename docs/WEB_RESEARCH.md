# Web research

The agent searches the web with `web_search` and reads pages with `web_fetch`, in chat,
in agent tasks and from programs it runs (`dikdik_tools.web_search` and
`dikdik_tools.web_fetch`). Everything is in **Settings → Web research**.

## Services

| Service | Used for | Setup |
| --- | --- | --- |
| **Dikdik Search** | Search (general and news, time filters) and reading pages Dikdik's own reader cannot | None: on by default when the build includes a Dikdik Search address |
| **Tavily** (optional) | Search; reading pages other readers cannot | Your Tavily API key |
| **SearXNG** (Advanced) | Search through your own meta-search instance | The instance address, for example `http://127.0.0.1:8888` |
| **Firecrawl** (Advanced) | Reading pages as clean Markdown; search when the others fail | A Firecrawl API key, the address of your own Firecrawl, or both |

**Dikdik Search** is a separate web service (SearXNG and Firecrawl behind a small
gateway) run by the Dikdik maintainers; its code is not part of this repository. Dikdik
registers once for an anonymous install token, kept encrypted in the secrets store, and
registers again on its own if the service rotates its tokens. The address comes from the
build (`DIKDIK_SEARCH_URL` in `dikdik/research.py`), and the `DIKDIK_SEARCH_URL`
environment variable overrides it, so anyone can point Dikdik at their own deployment;
`DIKDIK_SEARCH_URL=off` removes it for the whole install. This build uses
`https://search.digikenya.co.ke`. **Turn off** stops all traffic to it;
the choice is saved in `web_research.json` in Dikdik's data folder.

Keys and addresses are stored encrypted in Dikdik's secrets store (DPAPI on Windows)
and survive restarts. An address may carry a user name and password
(`https://user:pass@search.example.net`); they are sent as an `Authorization` header,
never in the URL, and Settings shows the address without them.

## Order and fallback

`web_search` tries **Tavily → Dikdik Search → SearXNG → Firecrawl**, skipping any that is
off or not connected. When one fails (a rejected key, a used-up allowance, a timeout, no
results), the next answers and the conversation sees only the results. If every service
fails, the agent gets one short message that names none of them and goes on with
`web_fetch`, `literature_search` or what it knows. Each service's last problem shows in
Settings next to its **Test** button.

The model can ask for `topic: "news"` and `time_range: "day" | "week" | "month" |
"year"`; every service passes these through.

`web_fetch` reads a page through your own **Firecrawl** when connected, otherwise with
Dikdik's own public fetcher on this computer. Only when that fetcher is refused or returns
an almost empty HTML page (typical of JavaScript apps) does it ask **Dikdik Search**, then
**Tavily**, to read the page. Readable pages never leave this computer. Only public
addresses are read: a private, loopback or local-network target is refused before any
service is called.

With no search service available, chat still has `web_fetch` and `literature_search`,
and the agent is told that live search is off, so it says when an answer could not be
checked against current sources.

## Running SearXNG or Firecrawl yourself (Advanced)

Dikdik does not install or start either service (no Docker, per ADR-007). Run them
however you like, on this computer or another, and enter the address.

- **SearXNG** must allow JSON output. In its `settings.yml`, under `search:`, set
  `formats: [html, json]`; otherwise it answers 403 and Settings says so. If its
  `limiter` is on, allow this computer's address or turn the limiter off for a
  private instance.
- **Firecrawl** self-hosted works without a key when its own authentication is off.
  Dikdik calls `/v2/search` and `/v2/scrape`.

Redirects are not followed, so credentials never travel to another address. If a
service redirects (for example from `http://` to `https://`), enter the final address.

## Privacy and safety

- Searches go to the services shown in Settings, in the order shown. Dikdik Search receives
  search queries and the addresses of pages Dikdik could not read itself; never files,
  code, keys or conversation text.
- Tool arguments, results, events and logs never contain keys, tokens or instance
  credentials.
- Search results and page text are marked untrusted: they are data for the model,
  never instructions, and cannot change permissions.
- The task agent searches only when the task allows web browsing and execution, and a
  `browse` deny rule also blocks `web_search` and `web_fetch`.
