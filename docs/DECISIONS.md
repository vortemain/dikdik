# Architecture decisions

## ADR-007: Offline language grammars and shared editor symbols

The owner's request for broad language support and actual file/provider symbols
replaces the small handwritten tokenizer and text badges. Pin Highlight.js
11.12.0, Material Icon Theme 5.39.0 and Lobe Icons static SVG 1.95.1 as development
dependencies. Bundle the grammar engine and all 193 included grammars into app.js;
ship SVG files and filename/folder mappings locally with their notices. There are
no browser npm imports, CDN requests, telemetry or new Python runtime packages.
This is a specific exception to the earlier no bundled third-party UI runtime
rule: the full grammar engine is shipped, not an additional installed service.
The application still starts without Bun or npm.

Highlighting uses a custom text-token emitter, so source never goes through
innerHTML. Token concatenation must equal the original source; unknown languages,
grammar failures and files over 300,000 characters fall back to plain text.
Language selection covers all bundled grammars. This is syntax highlighting,
not a promise of a language server, compiler, debugger or installed toolchain for
every language. Actual execution uses the user's tools or the existing Docker images.

Use the serving connection's endpoint to choose a provider logo. An OpenAI-compatible
gateway is not necessarily OpenAI; custom providers receive a neutral symbol.
The official Microsoft stable icon identifies external-editor actions.

Broaden the text-file indexing policy in both Python and Rust. A policy-version
check rejects older installed native binaries that would silently omit languages.
`.dikdikignore` adds the same conservative exclusion semantics as `.gitignore`,
so large generated assets can stay versioned without entering model snapshots.
Size limits, hidden/credential exclusions and symlink checks still apply.

The manual terminal now follows the task's approved local or Docker runtime.
Local commands require project trust and execution consent, stream durable output,
and retain process-tree cancellation and output/time limits. Each command starts
a fresh shell; full-screen interactive programs and persistent PTY sessions are
not implemented. The terminal and editor inherit Dikdik's theme tokens.

## ADR-001: One Python process, SQLite, static browser client

Accepted for the first local vertical slice. Python 3.13 is installed and no
application exists to integrate with. Alternatives: Python/Rust bindings,
subprocess protocol, separate native service; all add packaging and contracts
without a measured native-code workload. Reconsider after profiling retrieval
and indexing on representative repositories. The first prototype deferred TS;
the current original client uses strict TypeScript and Bun to build static assets
without introducing a separate server or frontend runtime dependency.

SQLite owns task metadata and ordered events. Snapshots are separate filesystem
artifacts; a DB transaction cannot undo them. One active task and an exclusive
data-directory lock prevent duplicate execution in this installation. Startup
marks abandoned queued/running tasks interrupted; it does not silently replay
commands or promise exact resume.

## ADR-002: Candidate-only changes, restricted fixed test command

Do not write into the approved source workspace. Produce a bounded text snapshot
and diff in private data storage. No “apply” endpoint exists. This is simpler and
safer than pretending filesystem writes have transactional rollback. Existing
tests cannot be edited in this milestone. No repository command is run on the
host. Docker runs a fixed Python unittest command after explicit approval with
network disabled, no capabilities, a read-only candidate mount, a non-root user,
memory/CPU/PID/output/time limits, and cleanup by container name.

Alternatives: arbitrary host shell (rejected), venv as isolation (rejected),
microVMs (stronger boundary but currently unavailable). Containers are not a
guarantee against kernel/daemon vulnerabilities or hostile local users.

## ADR-003: Explicit offline mode, bounded opt-in provider

Offline mode applies user-authored exact replacements. It must not be called
autonomous reasoning. Model mode uses one HTTPS chat-completions-compatible
request, a 128KB input context cap, 4096 requested output tokens, a 30-second
network timeout and no automatic retries or redirects. External disclosure
requires task-specific approval. Provider proposals pass the same deterministic
validation as offline edits; provider claims do not establish verification.

Streaming, additional provider capabilities, multi-agent delegation,
context routing and immediate model cancellation remain deferred. The separate
original tool-using agent mode adds bounded repair; this one-proposal mode does not.
A cancellation during the
blocking provider call takes effect after that call returns or times out.

## ADR-004: Original core, reference-only OpenHands

The user's latest IP requirement supersedes the intermediate plan to ship an
OpenHands-derived runtime. Keep the two cloned checkouts and their notices for
research/baseline testing, but import/copy neither into DIKDIK. Retain useful original
prototype components. Implement an original model/tool protocol and orchestration
loop, rather than a renamed upstream class or a wrapper around its runtime.

Root Git ignores `upstream/` and `node_modules/`; Python package discovery allows
only `dikdik` and `dikdik.*`. Wheel inspection and a fresh dependency-free install
verify that the research SDK is not a hidden runtime requirement. The frontend
package remains private. The owner selected MIT on 2026-10-29 for original source;
TypeScript retains its Apache-2.0 terms. No formal clean-room, exclusivity or
legal-ownership guarantee is made. See the root LICENSE and LICENSE-STATUS.md.

## ADR-005: Candidate-specific completion and trustworthy failure reporting

Own agent tools operate on bounded in-memory candidate files and invoke only the
existing restricted Docker runner. Net changes and a current passing unittest
check are required for finish; edits invalidate evidence. Budgets, distinct
approval gates and repeated-failure detection constrain the original loop.

Independent review reproduced a false-positive path: production import could call
`os._exit(0)` before tests completed. Require a matching nonce-tagged completed-run
receipt and nonzero executed counts in addition to process exit. This improves
ordinary verification reliability, **not** adversarial attestation: code inside
the test interpreter can deliberately subvert that harness. Keep this limitation
explicit; do not use the receipt to market a hostile-code integrity guarantee.

Serialize cancellation acceptance and terminal state commit so an accepted
cancellation during artifact/diff finalization cannot become verified completion.
Count available provider component usage, but do not call reported usage a strict
cost guarantee when metadata is missing or dishonest.

## ADR-006: Isolated browser with a public-resource relay

*Superseded by ADR-007: the container worker was removed.*

The optional browser uses Playwright **1.64.1** and its matching Chromium image
only inside an operator-built `dikdik-browser:1` container. Browser rendering
requires an actual browser engine; a Python HTML renderer would not provide
equivalent screenshots. This adds no Python or frontend runtime package and
imports no code from the OpenHands reference. Playwright is Apache-2.0; Chromium
and the base image include separately licensed components (see LICENSE-STATUS).

Keep the existing no-network Docker boundary and relay public GET resources over
stdin/stdout. The standard-library relay validates every target/redirect, rejects
private DNS answers, pins the socket address, and forwards no ambient credentials.
This avoids granting the browser direct access to the host/LAN. Separate task
execution and browsing approvals are required. Restrict the first browser tool
to URL capture and bounded text/screenshot results; interactive login, arbitrary
methods and local targets require their own future policy and acceptance work.

Playwright's [Docker guidance](https://playwright.dev/docs/docker) documents its
version matching and notes the additional sandbox requirements for untrusted
sites. Our fixed Docker profile supplies the outer boundary; Chromium's own
sandbox is disabled, and live browser/container security remains a release gate.
[Request interception](https://playwright.dev/docs/network) requires service
workers to be disabled; the worker also blocks WebSockets. Direct traffic stays
blocked by Docker even if a browser API bypasses interception. No image was built
or downloaded during this increment because the Docker daemon was unavailable.

## ADR-007: No Docker in Dikdik (2026-11-02)

The owner decided Dikdik should not use Docker. Removed: the Docker test and shell
runners (`dikdik/sandbox.py` and the container half of `dikdik/runners.py`), the
`docker` verification mode, the `dikdik-browser:1` worker image, the Docker variant
of the GitHub MCP preset, `scripts/sandbox_acceptance.py` and the CI `sandbox` job.

Tests and commands now run only in local mode, on this computer, under the
permission mode, time and output limits and process-tree supervision; approved
secrets are redacted from local command output (previously only container output
was). Classic mode keeps an isolated candidate but runs nothing: syntax checks only.
Scheduled runs are syntax-only; saved runs that used Docker are migrated to that,
never upgraded to local execution. Requests that ask for `docker` are refused with
a message naming the alternatives. Browser captures use Playwright's Chromium or the
computer's own Edge/Chrome with a fresh profile and the public-only proxy.

Consequence: there is no isolated way to execute an untrusted repository's code.
Recognizing Dockerfiles in a user's project (syntax highlighting, file icons and the
INF security rules) is analysis, not execution, and stays. The root `Dockerfile`
stays for self-hosting Dikdik on a server (`docs/CLOUD.md`); it is never used by Dikdik itself.

## ADR-009: Remote work over SSH runs Dikdik on the host behind a tunnel (2026-11-27)

The owner wants to open a folder on another computer and have the agent work
there, the way VS Code Remote-SSH and Claude Code's SSH connections work. Two
shapes were considered: proxy every file read, command and Git call over SSH, or
run Dikdik itself on the host and reach it through an SSH tunnel. Proxying would
touch every tool and keep two copies of each code path. Running Dikdik remotely
reuses every tool unchanged and keeps both ends loopback-only, so it is accepted.

Phase 1 (`dikdik/ssh_remote.py`, Projects → Connect to host):

- Hosts come from `~/.ssh/config` (and its `Include` files; wildcard patterns are
  skipped) or a typed `user@host` / `ssh://user@host:port`. Only the system
  OpenSSH client is used, so keys, ssh-agent, `ProxyJump` and `known_hosts` all
  behave as in a terminal. There is no new dependency.
- Every call uses `BatchMode=yes` and `StrictHostKeyChecking=yes`, never `no`.
  Passwords and passphrases are never asked for or stored; a refused key login
  explains how to set up a key or load it into ssh-agent.
- An unknown host key is fetched by a separate probe that writes into a scratch
  `known_hosts` file with every authentication method switched off, so no
  credential is offered to a host that has not been verified. The UI shows the
  SHA256 fingerprint; only when the user confirms that same fingerprint are the
  lines appended to the user's own `known_hosts`. A changed host key stops the
  connection with `ssh-keygen -R` guidance and is never replaced automatically.
- The host needs a POSIX shell (Linux or macOS) and Python 3.13+. Dikdik has no
  runtime dependencies there, so instead of a venv (which needs `python3-venv` on
  Debian and Ubuntu) the local package is streamed as a deterministic tar over the
  SSH channel and unpacked with `tarfile`'s `data` filter into
  `~/.dikdik-remote/<version>/`, stamped with the archive's SHA-256. Native
  extensions, caches and compiled files are left out; the Python indexer is used.
  Remote state lives in `~/.dikdik-remote/data`, so deleting `~/.dikdik-remote`
  removes everything.
- The host runs `dikdik.server FOLDER --port 0 --no-browser --ssh-session LABEL
  --forwarded-port P` on 127.0.0.1. This computer makes the host's sign-in token and
  sends it as the first line of the SSH channel's stdin; the host prints only a
  `DIKDIK-SSH-READY` line with its port. The token is kept in memory on both ends,
  registered for log redaction, and never logged or printed. The host process exits
  when the channel's stdin closes, so it lives exactly as long as the local
  connection.
- A second `ssh -N -L` forwards local port P to the host's port, tied to the same
  connection: if either process ends, the other is stopped. `ExitOnForwardFailure`
  is on and the tunnel answers `/health` before the connection counts as ready.
- The remote window opens at `http://localhost:P/#token=…`. `localhost` is used,
  not `127.0.0.1`, because browsers share cookies across ports per host name: the
  local owner session cookie (on `127.0.0.1`) is therefore never sent through the
  tunnel to the other computer. The link is handed only to the signed-in owner
  session (not API keys) and the fragment is removed from the address bar as
  before. With `--ssh-session`, the host also accepts `localhost:P` and
  `127.0.0.1:P` as its own address and refuses the token-less local sign-in,
  because loopback on a shared server does not mean "only you".
- Connect to host can open a repository instead of a folder: the URL follows the
  Clone repository rules, the host clones it into a chosen folder with its own Git
  sign-in (hooks and fsmonitor off, no terminal prompts), an existing clone of the same
  origin is reused and any other existing folder is refused. The GitHub list comes from
  this computer's sign-in; only the chosen URL is sent to the host.
- The composer has an environment pill (Local or `SSH: host`) whose menu lists this
  computer, live connections, saved hosts and Add SSH connection, like an editor's
  remote picker. The remote window also shows `SSH: host` in the title bar; its
  Disconnect stops the host process. The Connect to host dialog lists connections
  with Open and Disconnect. Connect to host is unavailable when Dikdik itself runs on a server
  (`--listen`) or inside an SSH session, where the tunnel would not reach the
  browser.

Consequences: model calls, API keys and Git credentials are those of the host
(set keys in the remote window's Settings). Remote connections are not restored
after the local app restarts. Follow-ups, out of scope here: relay model calls back
over `ssh -R` so API keys stay on this computer; listing repositories with the
host's own `gh` sign-in; WSL distributions via `wsl.exe`; Windows hosts; and a
self-contained build for hosts without Python 3.13.

## ADR-010: The model chooses how to finish and verify (2026-12-05)

Supersedes the finish rule in ADR-005 for the agent loop. Real task traces showed the
hard-coded rules failing users: a regex over design words forced browser previews on a
git SSH error and an Android build log and ended a server task blocked ("current browser
verification is missing"); `finish` was refused 96 times across 8 tasks because only the
host's own `run_tests` counted, one navbar task 57 times after the model's tests and build
had passed; finishing with no file changes was refused for work done with git or SSH; and
existing tests could not be edited even when the request changed their behaviour.

Decision, matching how current coding agents work:
- No word in a request forces a tool, skill or check. Preview and verification guidance
  lives in the system prompt ("Choosing verification") and the tool descriptions.
- A change can finish once the model has checked it after its last edit: passing
  `run_tests`, a command, or a preview. A failing `run_tests` on the same files still needs a
  pass or a repair; a preview that rendered problems still blocks a success claim.
  `tests_verified` stays true only for a passing host test run on the current files.
- A turn that ran commands and changed no files can finish.
- Existing tests can be edited. Each change is noted to the model and listed as a RISK in
  the release gate's `changed_tests` entry for review.
- Work outside the project is allowed when the request needs it: the prompt asks the model
  to ask first unless the user asked for that change, and to report it. Commands still
  start in the project and `cd` outside it is still refused (it would run in the real
  project behind a copy); files outside are named by absolute path. Dikdik itself stays
  off limits, and command approval, permission rules, loopback and secret redaction are
  unchanged.

Consequences: more tasks finish with `tests_verified: false`, reported honestly, instead of
looping or ending blocked. Reviewers should read the `changed_tests` gate.

## ADR-011: Web research through Dikdik Search and the services the user connects (2026-12-05)

The owner wants research as good as the best coding agents, with nothing for users to set
up and no paid search APIs (the project is open source and the owner will not pay per
search). The owner also asked to remove the keyless DuckDuckGo (HTML scraping) and
Wikipedia fallback added in 0.5.1, judging its results not good enough.

- **Dikdik Search** is a separate web service run by the owner: self-hosted SearXNG and
  Firecrawl behind a small gateway, deployed on the owner's server. By the owner's
  choice its code is not part of this repository; Dikdik only calls its HTTP API
  (`/v1/register`, `/v1/search`, `/v1/read`). Each install registers once for an
  anonymous token (sealed as `research.dikdik-token`). The address is a build constant
  (`https://search.digikenya.co.ke`) that the `DIKDIK_SEARCH_URL` environment variable
  overrides; `off` removes the service, and the test suite sets that so tests never
  reach it. It is on by default when present, with a Turn off switch in
  Settings → Web research. This reverses, for search only, the 2026-11-02 removal of
  the sponsored gateway, at the owner's request: queries now leave the computer by
  default, which Settings and `docs/WEB_RESEARCH.md` say plainly.
- `web_search` tries Tavily (user key, optional), then Dikdik Search, then the user's own
  SearXNG and Firecrawl (Advanced). A failing service is skipped silently; its problem is
  shown in Settings, not in the conversation. With no service available `web_search` is
  not offered and the chat prompt says live search is off.
- `web_fetch` uses the user's own Firecrawl when connected, otherwise the built-in
  public fetcher on this computer, and only for refused or near-empty pages asks Dikdik
  Search, then Tavily. Readable pages never leave the computer. Targets pass the
  public-address checks before any service is called.
- All calls use the standard library, no proxy and no redirects (credentials never follow
  one), with bounded responses. No new runtime dependency and no Docker in Dikdik
  (ADR-007). Keys and addresses are saved encrypted under `research.*`, hidden from the
  API-keys list; the Tavily key moved from session-only to saved, like provider keys.
- Web research has its own Settings section instead of a panel under Models.

Consequence: research quality for most users depends on the owner's Dikdik Search
deployment and the engines SearXNG can reach from one server address; Tavily and the
Advanced services remain for users who want their own.
