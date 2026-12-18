# Changelog

Release notes for ALMS, with an emphasis on **operator-facing changes** — default flips,
configuration and wire-shape changes, and upgrade impact. Implementation detail lives in
the git history.

## v0.2.4 — unreleased (`develop`)

⚠️ **Downgrading:** don't run v0.2.3 against a database v0.2.4 has opened. v0.2.3 reads the new `completed` and `failed` job statuses as `Pending`: a finished or failed one-shot job runs again as soon as v0.2.3 starts, and a failed recurring job resumes its schedule. v0.2.4 refuses to cancel a finished job (`409 JOB_TERMINAL`), so if you must go back, stop the gateway and first run `UPDATE jobs SET status = 'cancelled' WHERE status IN ('completed', 'failed');` against the database. v0.2.3 skips cancelled jobs, and they stay cancelled if you upgrade again.

### ⚠️ Default changes — read before upgrading

Each item below changes behaviour for a deployment that has not set the knob explicitly.

- **API keys moved out of the project: `secrets.json` is now `~/.config/alms/secrets.json`.**
  It used to sit beside the database, by default `./.alms/secrets.json`, inside the project
  root every agent's tools work in, and unencrypted unless `ALMS_MASTER_KEY` is set. The
  new default is per user, so every project shares one set of keys. To give a project its
  own file, set `[server].secrets_path` in `alms.toml` or `ALMS_SECRETS_PATH`, which wins.
  A leading `~` in either is your home directory. Processes sharing the file lock it,
  re-read it and only then save a key change, so they don't undo each other's changes.
  Every process sharing it needs the same `ALMS_MASTER_KEY`: one that can't read the file
  refuses the change rather than overwrite it. `alms auth` and the gateway still resolve
  the same file. ALMS creates its directory with mode 0700.

  Also new: the `fs_*` tools refuse ALMS's own state, with or without a sandbox root. That
  covers everything under the data directory except `agents/` and `worktrees/`, so the
  database, `settings.json`, `logs/` and spill files. It also covers the database, the
  secrets file at every location it could be read from (in use or not yet created), and
  `alms.toml` and `~/.config/alms/config.toml`, wherever they are. `fs_grep` and `fs_glob`
  skip those files. A symlink whose target does not exist is refused, so a write can no
  longer follow one out of the project, and `fs_write` and `fs_edit` don't follow a link at
  the final component on Unix. A run can still read its own spill files and those of its
  agent's earlier runs on the same session; other runs' spill files, a DM peer's included,
  are refused. An agent that edited `alms.toml` with `fs_write` or `fs_edit` now gets a
  refusal. `shell` is not covered. On Linux, Landlock keeps a sandboxed `shell` out of the
  home directory, so it can't reach the new file, unless the project root is or contains
  `$HOME`. An unsandboxed `shell` (`shell_policy = "unrestricted"`,
  `[security].allow_full_os_access`) reaches it on every platform. On macOS and Windows
  `shell` can read the file, and on every platform it can read the rest of `.alms/`
  (`docs/security-model.md` § 4.4).

  **After upgrading**, a gateway with a `secrets.json` beside its database and none at the
  new path keeps reading and writing the old file, so its keys keep working. It logs a WARN
  at boot naming both files, and every `alms auth` command prints the same notice. The file
  is not moved for you. Until you move it, the keys stay inside the project, where `shell`
  can read them. Stop the gateway, then run the `mkdir -m 700 -p … && mv -n …` from the
  notice. If both files exist, the new one is used and the old one is ignored and never
  merged. An agent that used `fs_read` or `fs_grep` on `.alms/` outside `agents/` now gets
  a refusal.

  **With several projects**, each project's notice names the same per-user file. The first
  `mv -n` moves that project's keys there, and later ones leave their file in place (`-n`
  never overwrites), after which those projects report it as ignored. If their keys are
  the same, delete the old files. If they differ (separate accounts, say), don't set them
  in the shared file, which would switch the first project's keys too: give each such
  project its own `[server].secrets_path` and move its old file there.

- **A config file that can't be read or parsed now stops ALMS instead of being ignored.**
  Before, one typo in `alms.toml` discarded the whole file, including `shell_policy` and
  `[security]`, and ALMS ran on compiled defaults with only a line on stderr. That also
  meant the default provider and a different database. Now `alms gateway`, and the
  `agent`, `session`, `auth` and database-reading `job` and `run` commands, exit with an
  error naming the file and the parse problem. A dangling `alms.toml` symlink counts as a
  file that can't be read. A missing file still means defaults. Commands that don't use
  the config no longer load it at all, so neither a broken file nor a failed validation
  stops them: `alms health`, `alms dashboard`, `alms completions`, `alms run list` and
  `run show`, `alms run create` without `--agent`, and `alms job create` and `job cancel`.

  **After upgrading**, a gateway that was silently running on defaults because of a broken
  file refuses to start until the file is fixed. Once it starts, it uses that file's
  settings, which may differ from what it was running with.

- **Agent-loop hard caps now default ON, and the run-duration guard is inactivity-based.**
  `[llm].max_iterations` defaults to `500` and bounds a single run of any type — web chat,
  scheduled job, or subagent. A run is terminated when it stops making *progress* rather
  than on flat wall-clock, so a long but productive run is no longer clipped. New `[llm]`
  knobs: `between_iterations_secs` (default `180`) and `tool_phase_ceiling_secs` (default
  `900`); the absolute backstop `max_run_duration_secs` rose from 4h to 24h.

  **After upgrading**, a previously-unbounded deployment will end any run exceeding 500 LLM
  calls, stalling past a phase budget, or running 24h as `failed`. A stalled run carries its
  own session label, **"Agent stopped after stalling (no activity)"**, so it is
  distinguishable from a crash. Set any knob to `0` to disable that cap. All are
  config-file-only — not mutable via `PATCH /settings`, no env override, restart required.
  See `docs/config.md` § "Agent-loop hard caps".

- **`[llm.anthropic].thinking_budget_tokens` default `0` → `2048`.** Anthropic deployments
  that never set it explicitly start paying ~2048 thinking tokens per turn.

  **To disable it after upgrading**, set the per-agent `thinking_budget_tokens` to `0` (an
  explicit zero disables), or pin `[llm.anthropic].thinking_budget_tokens = 0` fleet-wide.
  ⚠️ `clear_thinking_budget_tokens: true` does **not** disable thinking — it clears the
  per-agent override back to *inherit*, and inheriting now means `2048`, so it re-enables it.

- **`[llm].timeout_secs` `120` → `600`; `[llm].stream_chunk_timeout_secs` `60` → `180`.**
  The first is the per-call HTTP deadline, raised because heavy reasoning models
  legitimately reason past 120s; the second is the per-chunk body-silence guard. Both apply
  to every run type and are inherited verbatim by subagents.

  **After upgrading**, a provider that accepts the connection and then goes quiet hangs for
  up to 10 minutes instead of 2. A host that is simply unreachable is still bounded by a
  fixed 30s connect timeout. Pin lower values under `[llm]` if you prefer tighter deadlines.

- **Default model and provider changed.** `[llm].model` now defaults to
  `anthropic/claude-haiku-5.5` on the `openrouter` provider (v0.2.3: `moonshotai/kimi-k2.5`;
  pin `[llm].model` to keep it). It goes over OpenRouter's OpenAI-compatible API, so the
  `[llm.anthropic]` settings (thinking budget, prompt caching) don't apply to it.
  Conversation summarisation no longer reuses the agent's model:
  `[context].summary_model` / `summary_provider` default to the pair
  `google/gemma-4-31b-it` @ `openrouter`. Deployments with an explicit model set are
  unaffected.

  ⚠️ **If your agents run on a non-OpenRouter provider** — Anthropic direct, for example —
  summarisation now needs a resolvable OpenRouter key (`alms auth set openrouter <key>`) or
  it fails. **To restore the old inherit-the-agent's-model behaviour**, clear *both* fields
  together: `summary_model = ""` and `summary_provider = ""`. Summaries then go where the
  agent's own calls go, with the agent's key or with none when its provider needs none
  (see below). Setting only one is rejected at boot. The empty string is the explicit-clear
  sentinel on all three surfaces — TOML, `PATCH /settings`, and the persisted
  `settings.json` — so a clear survives a restart.

  A summary that fails now says so in the UI: a banner at the top of the session names the
  provider and the way out (a different summary provider or model in Settings, or the
  provider's key where a key is the problem). It does not fail the run or enter the model's
  context, shows once rather than after every run, and clears when a summary next succeeds
  or when you change the summary pair or add that provider's key. New `summary_status` SSE
  event on `GET /sessions/{id}/events` (`docs/api.md`).

  **A summary is no longer sent to a provider that needs a key it does not have.** Before,
  an agent with no OpenRouter key sent the conversation to `openrouter.ai` after every run
  with no auth header, to be refused. "Needs a key" means a built-in slot still on its
  hosted URL, or an entry declaring `api_key_env` / `api_key`. A provider declared without a
  key (a local Ollama or LM Studio entry, or a built-in slot such as `openai` re-pointed at a
  local server with its own `base_url` or `ALMS_LLM_BASE_URL`) is unaffected, and can now
  be chosen as the summary provider: `PATCH /settings` and the agent API used to refuse it
  with `SUMMARY_PROVIDER_MISSING_API_KEY`. The per-run "Provider changed but no API key found —
  clearing stale key" warning is gone; the callers that can act on a missing key log it in
  their own words.

- **`workspace_write`'s `mode` now defaults per file: `memories` appends, the other three
  replace.** Previously every file defaulted to `write`, so a call that omitted `mode`
  replaced the whole file — the wrong branch to guess for `memories.md`.

  ⚠️ **This changes what an existing tool call does for every agent already calling it.**
  A `workspace_write` on `memories` with no `mode` now *adds* to the file instead of
  replacing it. `personality`, `goals` and `user` still default to `write`, and an explicit
  `mode` is still honoured everywhere.

- **Workspace prompt content now shares a run-scoped context budget.**
  `personality.md`, `goals.md` and `user.md` remain whole unless the available budget
  requires a head window; `memories.md` keeps a tail window of up to 4000 bytes. When a
  file is partial, its prompt marker explains the window and a `workspace_write`
  replacement is refused until the agent has seen the whole file. When the budget is what
  cut it, a `run_warning` with code `WORKSPACE_PROMPT_TRUNCATED` also names the agent and
  the file (once per file per run). The same budget is reused after each tool batch,
  preserving history space without shrinking an unchanged workspace's view, and it is
  rounded down to a whole KiB so a windowed file usually keeps the same cut from one turn
  to the next. `workspace_read` returns up to 12000 bytes, so an oversized file that is only
  partially injected may still need operator editing or append-only changes before a
  complete rewrite is possible.

- **`fs_read` output caps lowered.** Whole-file reads cap at 256 KiB; passing `offset` or
  `limit` falls back to a 64 KiB output budget. Large reads must paginate.

- **Server-default model and provider are now changeable without a restart.**

- **The global-token Telegram bot may answer as a different agent after upgrading.** This
  applies if you use the global Telegram token (`alms auth set telegram`) and no agent has
  a token of its own. The bot used to serve the ID in `.alms/agent_id` (or
  `ALMS_AGENT_ID`): the agent registered with that ID, normally an auto-created `main`, if
  there was one, otherwise an unregistered agent named `default` running on the server
  defaults. It now serves the default agent, or the oldest agent if none is marked
  default, with that agent's posture, model, provider, workspace, worktree mode and
  `[security].allow_full_os_access` entry. Anyone who can message the bot reaches that
  agent. When the agent changes, so does the bot's context key, `telegram_<name>_<chat>`,
  and each chat starts a new session. Earlier sessions are not moved: those under the old
  ID stay there, and unless a registered agent (normally `main`) holds that ID, no agent
  owns them.

  ⚠️ **Before upgrading**, mark the agent the bot should serve as the default
  (`alms agent set-default <name>`), or give an agent its own token (its Telegram token
  setting in the web UI, or `telegram_token` on `PUT /agents/{id_or_name}`). If agents
  exist but none is marked default, the gateway logs a `WARN` at startup naming the agent
  the bot serves.

- **With `ALMS_DB_PATH` set, `alms auth` now uses the gateway's secrets file.**
  `alms auth set` / `remove` with no gateway running, and `alms auth list`, used
  `{data_dir}/secrets.json`, while the gateway read the file beside the database. Under
  `ALMS_DB_PATH` a key set from the CLI went to a file no gateway read, and `list` showed
  that file rather than the gateway's (#170). The two now resolve one path, the per-user
  file described in the first item above, or a pre-v0.2.4 file beside the database while
  that is the only one.

  **After upgrading**, a `{data_dir}/secrets.json` left by an earlier `alms auth` under
  `ALMS_DB_PATH` is never read, moved or merged: a key no gateway has used would otherwise
  take precedence over the one it uses. The gateway at boot and every `alms auth` command
  (after it runs) name it until it is dealt with. Set any key you still need with
  `alms auth set`, then delete it. Under `ALMS_DB_PATH=:memory:` nothing is reported.

### Security

- **The shell tool no longer accepts a working directory it cannot resolve.** The cwd
  containment check compared a path's raw spelling when `canonicalize` failed on it, so
  `<root>/link`, a symlink to a directory outside the sandbox root that did not exist yet
  (or a path behind a transient permission or lock failure), passed as inside the root.
  Once the target existed, the next command ran there. Such a cwd is now refused. After a
  `cd`, the previous cwd is kept and a `[cwd unchanged: …]` notice says so. Before a
  command, a stored cwd that no longer resolves refuses that command with `Working
  directory '…' could not be resolved (<cause>), so it could not be confirmed inside
  sandbox root '…'. The command was not run; the shell's working directory is now the
  sandbox root.`, and the shell is reset to the root. A command that deletes its own cwd
  also leaves the shell at the root, with a `[cwd reset: ...]` notice. With commands
  running concurrently (a parallel tool-call batch, or a background command), a command
  that starts after either reset runs at the root although it was written for the old
  cwd; the first such command carries a one-shot `[cwd reset: '<old>' no longer resolved, so
  this command ran in the sandbox root '<root>']` line. On Windows, a cwd is now compared
  to a resolved sandbox root without case folding; a sibling that differs from the root
  only in case (possible with per-directory case sensitivity) is no longer treated as
  inside it. This applies on every platform; `unrestricted` and
  `allow_full_os_access` shells skip containment as before. **After upgrading**, a shell
  whose cwd is deleted, or stops resolving, refuses the next command once and then runs
  at the sandbox root, where before every command failed with `Failed to spawn command:
  No such file or directory` until the run ended. If the project root itself cannot be
  canonicalised (the gateway logs `Cannot canonicalize project root — using as-is` at
  startup), every sandboxed shell command is now refused.
- **Removing an LLM provider's API key now takes effect on the next run.**
  `DELETE /auth/keys/{provider}` (which the Settings modal's remove button and
  `alms auth remove` against a running gateway both call) took the key out of the secrets
  store, but runs went on sending it until a restart. The gateway builds its LLM client
  with the store's key at boot, and again when `PATCH /settings` changes the
  server-default model or provider. Each run re-resolved the key from the store but kept
  the client's key when the store had none. That covered every run on the server-default
  provider: `POST /runs`, DM, notification, job and subagent runs, and Telegram, plus
  per-agent and summary overrides that name the same provider. Each run now takes the key
  from the store, then from the provider entry's `api_key_env` / `api_key`, and sends none
  if neither has one. This applies to the LLM provider keys. The `telegram` bot token is
  read once, when the gateway starts its Telegram channel, so setting or removing it takes
  effect at the next restart. **After upgrading**, removing a stored key from a running
  gateway switches that provider to the entry's `api_key_env` / `api_key` from its next
  run, or to no key (the provider then rejects the request), until a key is set again. A
  run already in progress keeps the key it started with for the rest of its turns and its
  post-run summary, as does a background subagent already running. Cancel them to stop
  sooner, and revoke a leaked key at the provider.
- **An agent on a provider that is not configured no longer sends its prompt to the
  server default's provider.** Its runs kept the default provider's URL and sent no key,
  so an agent whose `[llm.providers.<name>]` entry was removed from `alms.toml`, or whose
  `alms agent create --provider` named a typo, sent its conversation to the default
  provider while `resolved_config` named the bad one. `POST` and `PUT /agents` now return
  `422 UNKNOWN_PROVIDER`. A run on a stored bad name fails before any LLM call:
  `POST /runs` returns `400 AGENT_PROVIDER_NOT_CONFIGURED`, named subagents and other runs
  without a caller fail with the same reason, and a Telegram message is dropped with an
  error in the log. The gateway logs a WARN at startup naming each agent whose `provider`
  or `summary_provider` has no entry, and a server-level `[context].summary_provider`
  with none. `alms agent create --provider` and `alms agent config --provider` print a
  warning on stderr for a name the CLI's own `alms.toml` lacks; they still save it, since
  the gateway may load a different file. Both now trim the value and treat a blank one as
  no override, so `alms agent create --provider ""` no longer stores a provider named `''`.
  **After upgrading**, change or clear such an agent's provider with
  `PUT /agents/{id_or_name}` or `alms agent config <name> --provider ""`.
- **A page an agent fetches can no longer crash the gateway.** `serde_json` 1.0.149 ->
  1.0.157, clearing RUSTSEC-2026-0650 (denial of service), RUSTSEC-2026-0649 and
  RUSTSEC-2026-0659. 0650 is reached. With serde_json's `raw_value` feature, which `axum`
  turns on for the whole build, a JSON object keyed `$serde_json::private::RawValue` has
  its string value parsed again under a fresh nesting limit, so stacking such objects gets
  past the 128-level cap and overflows the stack. That aborts the gateway process, not just
  the run. `http_get`, on by default, parses every response body as JSON, so a fetched
  page could stop the gateway: under 70 KB was enough on a 2 MiB thread, far below the
  tool's 5 MiB cap. 1.0.157 rejects the nesting with a parse error, and `http_get` returns
  such a body as text. 0649 (a `RawValue` deserialized from a `Map` skips validation) and
  0659 (a `bool` map key can produce a non-UTF-8 error message) are not reached: no ALMS
  crate uses `RawValue` or a `bool`-keyed map. v0.2.3 carries 1.0.149, in range for all
  three and exposed to 0650 the same way. No operator action. Lockfile-only.

### Multi-agent and DM

- A DM conversation no longer starts an episodic summary call on every bounce. Each
  participant's summary of the DM is written once its side has been quiet for 15 seconds,
  or 60 seconds after its oldest pending turn if it keeps going. The summarizer sees the
  turns since the last summary in order, each message with its reply. A batch too long for
  its prompt keeps its first turn and its newest ones and says how many it left out of the
  middle. The summary's model and API key are resolved when it is sent, so a key removed
  after the last bounce is not used for it. Deleting an agent drops its pending DM
  summaries. Gateway shutdown writes a pending summary straight away. A crash loses the
  turns still waiting (up to 60 seconds' worth) from episodic memory for good, where
  before it lost at most the one call in flight. Before, a fast DM paid one summary LLM
  call per message, and bounces that overlapped fought over the same row (`Conflict
  detected during session summary upsert` in the log), each regenerating its summary on
  retry. `read_session`, `list_my_sessions` and the `summary_status` event now see a DM's
  summary 15-60 seconds after the runs it covers. Chat, Telegram and job sessions still
  summarise every run.
- The end of a DM started from inside another DM now reaches the chat the chain started
  from. Lead, asked from the web chat, DMs Reviewer, and from inside that DM messages
  Coder. In v0.2.3 the Coder DM's end ran Lead's report inside the Lead–Reviewer DM
  session: the report and Lead's answer were written into the transcript Reviewer reads,
  and that DM's in-memory history was emptied until the next restart; the web chat got
  only the banner. (Development builds since #1230 failed that run instead, with `Session
  … is already registered for another context`, and wrote an interrupted nested end's
  `[Error] … was cut short` record into the outer DM's transcript.) A DM session is now
  never recorded as where a DM came from: a DM sent from inside another one takes that
  DM's origin, the web chat here, and keeps it after the outer DM ends. When the outer DM
  has no origin for the sender (the peer started it) or the origin is a scheduled job's
  session, nothing is recorded, and the end is handled as for a DM the agent did not
  start: if the peer ends it, the agent's report goes to its `notifications:` session; if
  the agent ends it and the peer has no origin either, the agent gets no report run.
  Leftover state: report turns written into DM transcripts by v0.2.3 stay there, as do
  development builds' failed report runs and `[Error]` records on DM sessions; nothing
  removes them. Origins recorded before the upgrade are in memory only and are gone after
  the restart.
- Two spellings of one subagent name now resolve to a single subagent, and agent names may
  contain capital letters (resolved case-insensitively).
- An interrupted DM end is recorded rather than left invisible to the agent, and the turn
  after a DM ends can no longer message the peer whose conversation just closed.
  The record waits on the agent's run queue, so it can no longer land between a running
  turn's tool call and its result. A history split that way was rejected by providers on
  every later turn. A DM cut short by stopping the gateway leaves no such record.
- Stopping the gateway no longer says a user cancelled the runs it stopped. Each run it
  stops mid-flight, DM or not, now records `[Run interrupted by gateway shutdown]` in
  place of `[Run cancelled by user]`, and that is what the agent sees in its context
  after the restart. A DM end that shutdown still manages to write has reason `errored`
  and the detail `the gateway shut down`, not `user_cancelled`, unless a user had already
  stopped that run. Rows written by earlier versions are left as they are.
- A guarded subagent whose tool call needed approval no longer says a user denied the
  call or cancelled the run. Nothing routes a subagent's approval request to a person, so
  the call is denied automatically and the run stops. The run now records
  `[Run stopped: tool approval could not be requested]`. The tool result the model reads
  is `{"approval_unavailable": true, ...}` with a message saying no one could be asked,
  in place of `user_denied` and "The user denied this tool call", and the audit row reads
  `denied automatically` in place of `denied by user`. A person's denial is unchanged.
- A cancelled or failed DM no longer starts a run on the recipient's session.
- When a DM ends, the transcript in the agent's `[DM conversation ended]` prompt marks
  the agent's own lines `You (<name>)` in place of its bare name. When the prompt carries
  such lines or the agent's actions list (below), a note tells the agent they are its own
  record of that conversation and points at `read_messages(from: "<peer>")` for all of it.
  An agent that started a DM from its chat used to take its own follow-up turns for
  another session's. `read_session` on a DM now shows the reader's own messages as
  `from: "you"` with role `assistant`, as `read_messages` does.
- The `[DM conversation ended]` prompt now lists what the agent did in the conversation
  that just ended, under `Your actions there:`, after the transcript: each message it sent
  (recipient and the first 300 characters), each file it wrote or edited, each shell
  command and subagent task, and the end of the conversation, one line per call, with
  consecutive read-only lookups counted on one line. A send is marked
  `(not delivered: …)` when it failed or `(outcome not recorded)` when its result is
  missing; other calls are marked `(failed: …)`, `(denied)` or `(exit N)`. The list keeps
  the newest 1,500 bytes. Only the agent's own tool calls are read, never the other
  participant's, and earlier conversations with the same peer are not included. In a
  browser test an agent sent a third agent the fix list from inside a DM, then told the
  user it could not tell whether the fix list had been sent: those calls existed only in
  the DM's tool-call records, not in the transcript.
- DMs an agent started from the same chat for one piece of work now report to that chat
  once, when the last of them ends. Lead, asked from the web chat, DMs Reviewer and, from
  inside that DM, Coder. In v0.2.3 each end ran its own report on the chat as soon as it
  happened: the Reviewer end reported while Coder was still working, so Lead told the
  user about a half-done fix, and the Coder end's outcome arrived after Lead had already
  answered. Now an end whose report would run on the agent's own web chat or Telegram
  chat, while another DM it started from that chat is still open, is held: the banner
  shows, no run starts. The last end runs one `[DM conversations ended]` report with a
  section per conversation, oldest first, each headed with the peer and the time it
  ended, with its transcript and the agent's `Your actions there:` list, bounded to that
  conversation: not an earlier one with the same peer, and not one the pair has started
  since. The transcripts share 12,000 bytes, at least 1,500 each; each actions list keeps
  its 1,500 bytes. The report asks the agent to check the current state before stating
  it, and to follow up on anything a peer said it would still do. That report may not
  message the peer whose end released it, as for a single end; the earlier peers can be
  messaged again. A hold lasts at most 20 minutes; after that the held ends are reported
  with a note naming the conversations still open, which report on their own when they
  end. That deadline report may message any peer. If the last one is cut short, it keeps
  its `[Error] … was cut short` record and the held ends are reported on their own,
  saying so; that report may not message the peer that was cut short. If the last one's
  end resumes a scheduled job, it is reported in the job and the held ends are reported
  on the chat on their own; that report may not message that peer either. Ends routed to
  a `notifications:` or job session, ends that resume a scheduled job, and interrupted
  ends are never held. A conversation that goes quiet for 30 minutes without ending is
  not waited for once it has expired; one that expires during a hold still keeps that
  hold until the deadline and is named in its note. Holds are kept in memory: a restart
  drops them, leaving those ends with their banner and no report (`read_messages` still
  has the conversations). While an end is held the user sees the banner, but the agent
  is not told about that conversation until the report runs, so a message the user sends
  meanwhile is answered without it. The banner says the conversation ended, not that a
  report will follow; saying so needs a web UI change, left for v0.2.5. No stored state
  changes; nothing is left over from v0.2.3.
- Deleting an agent now removes its tool-call records from the DM sessions its partners
  keep. The delete matched them by the agent's id, but they carry its name, so none were
  removed. Records left behind by agents deleted before this release stay in the
  database. They are never listed in the DM-ended prompt of a new agent created with the
  same name, since that list also checks which agent ran them, but they still show under
  that name in the DM's tool-call history (`GET /sessions/{id}/tool-calls` and the web
  UI), as before. Deleting an agent with that name again removes them.
- A DM's rolling compaction summary no longer carries one agent's "you". Both participants
  share that summary, and the compacting agent's lines reached the summarizer as
  `You (<name>)`, so its "you" could end up in text the peer read as its own. The
  summarizer now sees every sender by name and is told never to write "you". Each agent
  is told which name is its own when the summary block goes into its context. A summary
  written before this change keeps its wording until the next compaction extends it.
  DM compaction also no longer summarises either agent's reasoning or tool rows: the
  shared summary is built only from the DM messages both agents see, so a peer's tool
  output can no longer reach an agent through it. The compacting agent's own tool history
  in the compressed range is not kept in the summary either.
- A DM recipient sees only the messages in that DM, not the sender's chat with the user,
  its other DMs or the briefs it was given. The `send_message` description and its
  `message` parameter now say so and ask for self-contained messages that repeat the task,
  the relevant files and every constraint that applies (a user's "do not commit", for
  example). The DM recipient's system prompt addendum says it sees only what the peer
  wrote there, and asks it to check that committing, staging, pushing or deleting files
  was asked for before doing it. The `ignore_message` description says that ending a DM
  means neither agent is invoked in it again, so anything either said it would still do
  won't happen unless a new conversation is started. In the run that prompted this, the
  user had told the sender "do not commit"; the sender passed that on in an `invoke_agent`
  brief but left it out of the DM it sent, and the recipient ran `git add -A`.
- Agent-to-agent tool descriptions now state which relationship each tool creates and no
  longer teach agents to poll.
- Subagent sessions are filed under the agent that ran them, with session-keyed cancel
  controls and a status-only subagent status bar.
- Stopping a parent run, or deleting a job, no longer starts a notification run for the
  background subagents it cancels; the parent's history gets a record pointing to each
  subagent's session instead. Inside a scheduled job's open episode, a stopped subagent
  still gets the episode's continuation run. Cancelling one subagent directly still starts
  a run, which now tells the agent the cancel was deliberate and not to redo the work
  unless asked.
- An agent with no `personality.md` is no longer handed the first-time setup interview
  ("Ask the user …") on turns no human started. Peer DM turns, notification runs
  (subagent completions, DM ends) and scheduled job runs now get the agent's normal system
  prompt. On a DM turn the interview arrived in the same prompt as the addendum saying the
  counterparty is not a human, and because the condition is "no `personality.md`" rather
  than "first run", an agent that never finished its interview got it on every such turn.
  Web chat and Telegram still start the interview.
- Docs correction, no behaviour change: `guarded` posture governs the runs a human starts,
  and is not a boundary between agents. A `guarded` agent's DM, notification and job runs
  are promoted to `autonomous`. As another agent's subagent, an agent whose record sets no
  posture (the default) runs `full_control`, foreground or background, and one set to
  `guarded` is promoted in the background. Any agent can DM any other by name, so another
  agent can have a `guarded` one run tools without approval. The security model used to
  call this override safe. It now says what it does not protect and what an operator can
  do about it today (`docs/security-model.md` § 8.1). Whether the override should change
  is open in #177.

### Persistence and durability

- **Stopping a run while the answer streams now keeps the partial answer.** Live, the
  half-written text stayed on screen above "(run cancelled)". After a reload, only
  `[Run cancelled by user]` was left, because the streamed text was never saved. The text
  streamed before the Stop is now stored as an assistant message just before the cancel
  marker, with the reasoning shown live as its thinking panel, so a reload shows what you
  saw. The agent's next turn sees the truncated answer followed by `[Run cancelled by
  user]` and can pick up from it. The same holds when gateway shutdown stops a streaming
  run (`[Run interrupted by gateway shutdown]`), and when the stream itself fails
  mid-answer (a stall, or a fault the buffered retry doesn't recover): the partial is kept
  just before `[Run failed: …]`, where before only the marker survived a reload. In a DM
  session the partial is stored as the agent's reasoning, like any mid-run text, and is
  not delivered to the peer. Tool calls that were still streaming are not stored, since
  they never ran. A Stop or failure before any text arrived records the marker alone, as
  before. Runs cancelled or failed before this release are not backfilled.

- **A whitespace-only model name is no longer stored.** `PATCH /settings` accepted
  `{"model": "  "}`, made it the live server default and wrote it to `settings.json`, so it
  survived a restart and every run sent a blank model. It is now rejected like `""`, with
  the same `422`, and so is a blank `provider`. `PUT /agents`, `alms agent create` and
  `alms agent config` trim `model` and treat a blank one as clearing the override, so
  `alms agent create --model ""` no longer stores an empty model. On those API and CLI
  paths, and in the web UI's settings form, surrounding whitespace on a real model or
  provider name is removed. A blank `[llm] model` in `alms.toml` is treated as empty, like
  `model = ""`, and a blank provider-entry `model` as unset. A blank or empty
  `ALMS_LLM_MODEL` is now "not set", so `DEFAULT_MODEL` applies if it is set, and
  otherwise the `alms.toml` model is kept; a blank `DEFAULT_MODEL` is "not set" too.
  Before, `ALMS_LLM_MODEL=""` replaced the file's model with an empty one and hid
  `DEFAULT_MODEL`. `tools.sandbox_root` in `PATCH /settings` gets the same fix: a
  whitespace-only value is stored as `""`, the "no override" value, where before it went
  live, persisted, and made every run fail with `cannot be resolved`. (`ALMS_SANDBOX_ROOT`
  and `[tools] sandbox_root` in `alms.toml` are unchanged.) **After upgrading**, a gateway
  whose `settings.json` already holds a blank model skips it at startup with a WARN and
  uses the `alms.toml` model; set one with `PATCH /settings` or remove the line. A blank
  persisted `sandbox_root` is read as `""`. An agent whose record already holds a blank
  model gets a WARN at startup naming it; clear it with `PUT /agents/<name>` and
  `"model": ""`, or `alms agent config <name> --model ""`.
- Transactional, versioned SQLite migrations.
- A fresh install no longer registers an agent nobody created when it is restarted. The
  gateway writes `.alms/agent_id` on its first boot, and on the next boot the migration for
  deployments from before the agent registry found that file and, with no agents
  registered, created `main` as the default ("Auto-migrated default agent"). That also
  skipped first-run onboarding, which shows only while no agent exists. The migration now
  runs only when the sidecar's agent ID owns sessions. A pre-registry deployment has them;
  a fresh install has none unless the global-token Telegram bot received messages before
  the first agent was created, and such an install still gets `main` on its next restart.
  An install that already got an auto-created `main` keeps it. A deleted `main` does not
  come back unless the global-token Telegram bot files new sessions under the sidecar ID
  while the registry is empty. The sidecar file is neither removed nor rewritten. On boot,
  the migration also refuses to register `main` over a workspace that may contain another
  agent's data; move that folder and restart to retry the migration.
- After a restart, the gateway's default agent ID now comes from the agent registry: the
  default agent, or the oldest agent if none is marked default. The ID in `.alms/agent_id`
  (or `ALMS_AGENT_ID`) is used only while no agent is registered; when `ALMS_AGENT_ID` is
  set to a different ID and agents exist, a `WARN` at startup says it was ignored. Before,
  the gateway booted with that ID every time, and creating or setting a default agent
  moved it only until the next restart, so after a restart `GET /settings` reported it as
  `agent_id` even when another agent was the default. This also changes which agent the
  global-token Telegram bot serves; see the Telegram item under "Default changes" above.
- Silent row loss in the persistence layer is now counted and surfaced, and foreign-key
  fallbacks are no longer silent.
- Durable job recovery and atomic, bounded per-agent run admission.
- Scheduled jobs stay active until the agent's full task completes ("job episodes").
- An LLM-written session summary is no longer saved when the summarizer stopped at
  `summary_max_tokens` (`finish_reason: length`) or looped on a few words. Either one used
  to replace the session's accumulated summary outright (one observed case was the word
  `our` repeated to the 1000-token cap), was then fed back as the base for the next
  summary, and was injected into the agent's other sessions as episodic memory. Now the
  existing summary is kept and the refusal is logged at `WARN` with `finish_reason`,
  `output_len` and `check`, under a message containing `summarizer output rejected`; a
  session with no summary yet gets the heuristic `"input" -> "output"` line instead. The
  `compact` strategy's rolling summary is screened the same way, and a refused one neither
  replaces the summary nor advances past the messages it would have covered. The
  summarizer's `reasoning_content` is no longer used as a summary. A summarizer model that
  answers only in its reasoning channel now logs `summarizer returned empty response` at
  `WARN`, with `has_reasoning` set, and its summaries stop updating: an existing one is
  kept as it is and a new session keeps the heuristic line, until the model answers in
  `content`. Summaries saved before upgrading are not repaired.
- A scheduled job that fires while its agent is mid-run is visible while it waits. Its run
  is created `queued` as soon as the firing is admitted: `GET /runs` lists it (trigger
  `scheduled`), `GET /runs/{id}` reports its `queue_position`, `run_created` carries the
  real `queued_behind` (it was hardcoded `0`) and `run_queue_position` updates follow, and
  the log reads `Job fired -> run <id> queued` with `queued_behind`. Before, the run
  appeared only when the agent got to it, so a wait of a minute or two looked like a
  stalled scheduler. The job's episode now opens with the firing as well: `GET /jobs`
  shows it during the wait, and a second firing during the wait is absorbed into the
  catch-up rather than queued. The episode's clock still starts with its first turn, so
  neither the 4-hour episode deadline nor the missed-tick catch-up counts the wait — a
  tick that passes while the firing waits is covered by the turn that runs after it, and
  does not trigger a second run. `DELETE /jobs` cancels a queued firing; its run ends
  `cancelled`, without starting, once the agent's queue reaches it. A job run still queued
  at a hard stop is marked `failed` (`gateway_restarted`) at the next boot, and the job
  fires again through the boot catch-up.

### Tools and workspace

- `POST /agents` and `alms agent create` refuse a name whose workspace path contains or
  points to data (`409 WORKSPACE_EXISTS`) instead of handing another agent the old
  personality and memories. `DELETE /agents` and `alms agent delete` move an existing
  `.alms/agents/<name>/` to `.alms/agents/.deleted/<name>-<timestamp>-<agent-id>/` before
  removing the registry record. The archive keeps the workspace text and frees the name
  path; if it cannot be moved, deletion fails and the agent record remains. The
  `DELETE /agents` response and `alms agent delete --json` gain a `workspace_archive`
  field (additive): the archive path relative to `.alms/agents/`, or `null` when there
  was nothing to archive. `DELETE /agents` now cancels the deleted agent's queued and
  running runs. Named subagents can still leave data at an unregistered name, so the
  create check remains necessary. **After upgrading**, folders left by agents deleted
  before this change stay in place and continue to block that name until moved or
  deleted.
- A replacing `workspace_write` is refused when it would delete text the agent has not
  been shown; a new `workspace_read` tool is how it gets shown.
- An agent's memories survive a concurrent write to its workspace.
- `read_session` and `read_subagent_session` no longer silently return 20 messages, and
  now report what they omitted.
- A reverted shell `cd` is visible to the agent.
- Tool re-registration no longer logs on the happy path, so `WARN` is worth reading again.
- `user.md` is no longer injected into runs on `episodic:` sessions. The prefix is reserved
  for internal summariser sessions everywhere else (session listing, notifications, source
  labels) but the runtime's user-profile gate predated it and defaulted to injecting. The
  shown-view guard follows the prompt, so on such a run a `workspace_write` on `user` in its
  default (replacing) mode is now refused with `never_shown` instead of replacing a file the
  agent can no longer see — the same rule every other non-user-facing run already has;
  `workspace_read` first, or `mode: "append"`, still works. No production code path
  creates an `episodic:` session today, so this changes what *would* happen, not what does.
- Docs correction, no behaviour change: on a Linux kernel without Landlock, a sandboxed
  `shell` refuses every command (each fails to start; the error is in the next entry); it
  does not run unsandboxed, as the README and `docs/security-model.md` § 4.4 said.
  `[tools].shell_policy` is not inert: `"unrestricted"` takes Landlock and the cwd check
  off every agent's `shell`. And `ALMS_MASTER_KEY` is out of an agent's reach only where
  `shell` has a filesystem boundary.
- On a Linux kernel without Landlock, a sandboxed `shell` command now fails to start with
  `Operation not supported (os error 95)` instead of `Invalid argument (os error 22)`, so
  the error points at the missing Landlock. Update any alert or grep keyed on
  `os error 22` for this case. The sandbox's other setup failures (a sandbox root the child
  cannot open, a rule that cannot be added) now report the errno of the system call that
  failed, such as `No such file or directory (os error 2)` for a sandbox root that does not
  exist; only a failure with no system call behind it still reads
  `Invalid argument (os error 22)`.
  The child also no longer writes a line to stderr before it exits. Nothing read that line,
  and the write took std's process-wide stderr lock after `fork`: had another thread held
  that lock at that moment (the daemon logs through stderr), the child, and the `spawn()`
  waiting for it, could have blocked for good. That hang is from reading `std` and was not
  reproduced. A Linux test reaches the not-enforced branch through a seccomp filter that
  fails the Landlock system calls as a kernel without Landlock does; it has not been run on
  a kernel that lacks Landlock.
- Docs correction, no behaviour change: a Telegram-triggered run never picks up a
  `PATCH /settings` change or `settings.json`, not even after a restart; it uses the
  `alms.toml` and environment values the daemon booted with. The Settings modal,
  `docs/api.md` § 10.2 and `docs/config.md` said a restart would bring it in line. DM,
  notification, job and subagent runs that start after a PATCH pick it up, as `POST /runs`
  runs do.
- Docs correction, no behaviour change: nothing reads the `[session]` knobs or
  `[tools].max_output_bytes`, so no run enforces them, though the docs and the Settings
  modal described them as limits. `[tools].sandbox_root` does not set where a gateway run
  is rooted, and an empty value lifts no restriction; a non-empty value that cannot be
  resolved makes runs fail. That run error no longer calls `sandbox_root = ""` a way "to
  explicitly opt out of sandboxing"; it now says to fix the path or set
  `sandbox_root = ""`, and that in gateway runs `sandbox_root` never moves the filesystem
  boundary, empty or not.

### LLM errors

- A failed LLM call is labelled with the provider you configured and no longer claims a
  subagent was involved. The gateway log now reads `LLM error (openrouter 401): …` where it
  read `Subagent LLM error (openai 401): …` before: `Subagent` was wrong on every top-level
  run (the same error is raised for every LLM call), and `openai` was the wire-protocol
  family — wrong for OpenRouter and every other OpenAI-compatible entry. (The run record's
  `error` and the live `run_error` no longer carry that form at all; they carry the label
  or the 401/403 hint below, see the next entry.) The persisted session marker keeps its
  status-class labels minus that prefix (`LLM request rejected`, `LLM rate limit exceeded`,
  `LLM server error`), and a 401/403 now says which key and where — "LLM authentication
  error: openrouter rejected the API key (HTTP 401). Check the openrouter key in the
  dashboard Settings." A custom `[llm.providers.<name>]` entry is pointed at its own
  `api_key_env` / `api_key` instead, since Settings does not accept its name. The audit log
  is unchanged in shape — it has carried the redacted status-class label since #997, which
  for a 401/403 is now the hint above — and only sees this at all when the failing call was
  a subagent's, since audit rows are tool-scoped. The provider's response body is still
  never persisted. Grep queries on `Subagent LLM` need updating; the `AlmsError` variant is
  renamed `SubagentLlmError` → `LlmApiError`.

- **A provider's error response (HTTP 4xx/5xx) no longer shows its raw body live.** The
  live `run_error` SSE message and the run record's `error` (`GET /runs/{id}`, job
  completion cards) carried `LLM error (openrouter 400): {…}`, the provider's JSON
  verbatim. OpenRouter includes your account's `user_id` in it, and other providers can
  echo prompt fragments. A reload already showed the redacted `[Run failed: LLM request
  rejected]`. The live `run_error` message and the run record now carry the same label as
  the reloaded bubble: `LLM request rejected`, `LLM rate limit exceeded`, `LLM server
  error`, the 401/403 key hint above, or the new `LLM request timed out` for a 408 or 504.
  (For auth, rate-limit and timeout errors the chat still shows its own friendlier copy
  live, as before.) A failed subagent's run record and its own session's `run_error` are
  redacted the same way. The DM-ended reason a peer and the banner see is now that label
  too, where a provider error used to read `Runtime error`. The body is still logged by
  the gateway at `error` level; read the log to see why a provider rejected a request.

  **A subagent's provider error now reaches the parent agent without the raw body (#920
  revisited).** A foreground `invoke_agent` result and a background subagent's completion
  notification both read `<label> (<provider>, HTTP <status>): <provider message>`, for
  example `LLM request rejected (anthropic, HTTP 400): prompt is too long: 210000 tokens >
  200000 maximum`, so the parent can still act on it. Only the provider's `error.message`
  is kept (the OpenAI, OpenRouter, Anthropic and Gemini shapes, plus `{"error": "…"}` and
  `{"message": "…"}`), on one line, with control, bidi and invisible format characters
  replaced by spaces, and capped at 300 characters. The rest of the response
  (OpenRouter's `user_id`, `metadata`) is dropped. A proxy's message that echoes the
  upstream response as JSON (LiteLLM) or as a Python dict is cut at that echo's `{`,
  keeping the upstream message when it parses. An echo without braces (a Go `%v` map,
  `key=value` pairs) is not recognised and passes through. A body with no recognisable
  message gives the bare label. A 401/403 gives the parent the key hint above
  instead of the provider's message, which can carry a masked key. Before, the result
  carried `LLM error (openrouter 400): {…}` verbatim, account id included, into the tool
  block, the parent's context on every later turn, and whatever provider the parent runs
  on. The tool block shows the same string live and after a reload.

  The `run_error` `code` now follows the status rather than words in the body: 408/504
  are `TIMEOUT`, and any other 5xx is `INTERNAL` even when its body mentioned a timeout.
  Grep or alert rules that matched provider text in a run's `error` need updating.

  **Still open:** a 2xx response whose body fails to parse (an error envelope sent with
  HTTP 200, an HTML proxy page, a changed schema) still puts up to 512 bytes of that body
  (`body_prefix=`) into the live `run_error`, the run record, and a parent agent's
  `invoke_agent` result and background notification. **After upgrading**, run records,
  `run_error` events in the event log, job completion cards, and subagent tool results
  written before this release keep the body they were stored with; they are not
  rewritten.

### CLI

- `alms dashboard` checks that the gateway answers `/health` before opening a browser.
  When nothing is listening it now reports the reason and points at `alms gateway`, and
  **exits non-zero**, instead of opening a browser onto a connection-refused page.
- `alms auth set` / `alms auth remove` apply to a gateway that is already running. Both
  probe `/health` at `--url` (default `http://127.0.0.1:8080`, `ALMS_GATEWAY_URL`) and,
  when a gateway answers, send the change to `PUT`/`DELETE /auth/keys` instead of writing
  `.alms/secrets.json` — the daemon persists it to its own secrets file, so nothing is
  lost on restart, and the key takes effect on the next run. Previously the file was written and
  the running daemon never saw it, because the secrets store is read once at boot: the
  key was visibly on disk and the next run still failed to authenticate. With no gateway
  answering, both commands write the file exactly as before. A gateway that answers and
  then *rejects* the change (a missing `ALMS_AUTH_TOKEN`, say) is now an error rather
  than a silent fall back to the file, and the error names that file. `--json` output
  gains a `target` field (`"gateway"` or `"secrets_file"`); `alms auth list` is unchanged
  and still reads the file. The `telegram` bot token is the exception: the gateway reads it
  once, when it starts its Telegram channel, so a `telegram` change sent to a running
  gateway is stored but takes effect at its next restart. Both commands now say so for
  `telegram` instead of "no restart needed".
- `./install.sh` installs into `$CARGO_HOME/bin` when `CARGO_HOME` is set, instead of
  always `~/.cargo/bin`. An `alms` earlier on `PATH` — such as one a previous run left in
  `~/.cargo/bin` — is now reported rather than silently shadowing the new install. The
  binary is replaced by rename instead of overwritten in place: on macOS the in-place copy
  left an `alms` that was `Killed: 9` on every launch while the script reported success,
  and the script now runs the installed `alms --version` before saying it worked. It also
  runs from any directory or through a symlink, honours `CARGO_TARGET_DIR`, stops with a
  pointer to rustup when `cargo` is missing, warns when the nightly pinned in
  `rust-toolchain.toml` will not be used (no `rustup`, or a `cargo` that does not report a
  nightly, such as another one ahead of rustup's on `PATH`), writes its errors to stderr,
  and exits 2 on an unknown argument instead of starting a build (`--help` prints usage).
- `README.md`, `CONTRIBUTING.md` and `CLAUDE.md` no longer say ALMS requires Rust nightly:
  it builds on current stable, and the nightly in `rust-toolchain.toml` is pinned for
  development, to keep `cargo fmt` and `cargo clippy` reproducible.
- The gateway's startup warning that an API key env var is "IGNORED for security" no longer
  fires for a var a `[llm.providers.<name>]` entry names in `api_key_env`. A bare export
  still gets it. The closing line no longer says API key env vars are "no longer used"; it
  says an LLM key env var is read only if an entry names it, and that the Telegram bot
  token is never read from `TELEGRAM_BOT_TOKEN`. `alms auth set --help` now lists all five
  accepted names, adding `gemini` and `telegram`.

### Frontend

- Normalized entity state for messages, jobs, and runs, with authoritative reconnect
  recovery and optimistic UI actions.
- Revision-aware run and job lifecycles.
- History-reconstructed tool rows correlate with the live event stream again.
- A DM reasoning collapsible is no longer labelled with whichever agent the sidebar
  happens to be showing.
- The sidebar active-run indicator lights on cross-agent sessions.
- First run now offers to store a provider key before the first agent is created, so a
  fresh install no longer starts with a failed run. The step is skipped when a key is
  already in the secrets store, and skippable when it is not: a key wired into `alms.toml`
  via `[llm.providers.<name>].api_key_env` works but is invisible to `GET /auth/keys`, so
  the step is never a gate. Keys set here apply to the running gateway immediately.
- **The web console is redesigned.** Same capabilities, new layout. The top header is gone:
  the session column on the left now carries the wordmark, the connection state, the server
  posture, the theme switch, and the Agents, Jobs and Settings entry points. Workspace,
  Timeline, Runs, Audit and Agent settings open from the header of the work area. All six
  side views now sit in one inspector with a tab strip, where before they opened from two
  different bars. The transcript draws every event on a rail whose markers
  show what happened and how it went. A pending approval is also stated in a strip above
  the composer that stays put while you scroll, and its card leads with the command or
  path as a summary. The exact request is still on the card in full beneath it, never
  truncated and never behind a click, because the summary can leave parts out. Message labels read `You`
  and the agent's name instead of `>` and `name $`. With no stored preference the theme now
  follows the system setting instead of defaulting to dark. Fonts are B612 and B612 Mono,
  bundled with the gateway; the console still makes no request to any other origin.
- **The console now tells you when the gateway is unreachable.** It could not before: the
  console's retry count was reset on every reconnect attempt, and a refused connection was left
  to the browser's own retry, so the console retried for ever without telling you that what was
  on screen might be stale. Now, once an event stream has failed to connect four times in a row
  (about 15 seconds), an amber banner says "Live updates lost. Reconnecting…" and the status
  line changes from "Connected" to "Reconnecting…". The console never gives up: it keeps
  retrying in the background (after 2, 4, 8 and 16 s, then every 30 s), and the banner and the
  amber status clear by themselves once every stream that was down has reconnected, for example
  after a gateway restart. Switching agent during the outage does not stop the retrying. The
  banner's **Retry now** button, and the browser coming back online, retry
  immediately instead of waiting out the backoff. The older "Live updates stopped" banner with
  its **Reconnect** button remains for the one case where the console is not retrying: a stream
  that delivered an event it could not recover from.
- **Settings and Agent settings are rebuilt.** Each is now a fixed-size dialog with a list of
  sections on the left instead of one long page of collapsed groups: API keys, Models,
  Summaries, Reasoning, Context, Tools, Sessions and Diagnostics for the server; General,
  Reasoning, Summaries, Telegram and Debug for an agent. Every setting is still there and is
  sent to the gateway exactly as before. What changed in use: the footer counts unsaved
  changes and each changed field and its section are marked, so **Save changes** (was
  **Apply** / **Save**) is enabled only when there is something to send; after a save the
  dialog stays open and says "Saved" rather than closing; a value the gateway will refuse
  (a compaction share out of range, half a summary pair) is said beside the field while
  you type, and a refused save lists each reason and keeps what you typed. An API key is
  still stored by its own row, and removing one now asks first. Choosing a default or
  summary provider that has no stored key says so, with a link to API keys. The
  summary-failure banner opens Settings on Summaries.
- **The transcript has more room.** Spacing between rows now follows one scale: tool calls
  in a run sit together, an agent's message sits close to the calls it announces, cards and
  errors are set apart, and each message of yours starts a visibly new turn. In rendered
  markdown a heading sits nearer to what it heads than to what came before, and code,
  tables and quotes are set off from prose. DM threads follow the same scale.

### Internal

Entries here exist only where an internal change could be mistaken for an operator-facing
one.

- Seven provably-unreachable `pub` items removed from the library crates — among them the
  `ShellExecTool` type alias (the `shell_exec` wire name is unaffected and still
  registered), a superseded string-based output truncator, and two `RunEventStream`
  constructors that could build an SSE response without subscriber bookkeeping. No
  behaviour change.
- The summary provider/model pair rule ("both or neither") is now one function,
  `alms_core::config::check_summary_pair`, applied by TOML load, `PATCH /settings`, the
  agent CRUD endpoints and the CLI. Error codes are unchanged; the CLI and boot-time
  messages now lead with the code and use the same sentence as the HTTP surface. The
  empty-means-unset normalisation is likewise one function, so three inputs fell into line:
  a `[context].summary_*` value with surrounding whitespace in `alms.toml` or in a
  hand-edited `settings.json` is now trimmed (both used to keep it verbatim, as a provider
  key that could never resolve — and the `settings.json` overlay is applied after config
  validation, so nothing else would have caught it), and `alms agent create
  --summary-provider`/`--summary-model` trim their values as `agent config` already
  did. The retention sweep for `shell_output/` and `tool-output/` spill files is
  likewise one routine, `alms_sandbox::retention::sweep_expired_under`; on-disk
  layout and behaviour are unchanged.
- Three log lines gained structured fields so tests assert on fields rather than rendered
  text: the tool registry's `debug!` now says `Registering tool` with `tool=<name>` (was
  `Registering tool: <name>`), and the worktree drift warnings carry
  `drift=already_present` / `drift=already_absent`. Levels, targets and the rest of the
  fields are unchanged.
- `rustls` 0.23.36 -> 0.23.45 (with `rustls-webpki` 0.103.13 -> 0.103.15) to clear
  RUSTSEC-2026-0285, a TLS 1.3 handshake bug. v0.2.3 carries the affected version, but no
  ALMS connection goes through rustls: `reqwest` is declared with `rustls-tls` *and* its own
  defaults, and reqwest selects the platform backend whenever `default-tls` is on and
  `http3` is off — OpenSSL on Linux, Security.framework on macOS, SChannel on Windows —
  while nothing in `crates/` calls `use_rustls_tls`. So this clears the audit gate on code
  that ships but is never reached; no operator action. Lockfile-only. The same re-resolve
  also moved the Windows-only `windows-sys` dependency of `errno`, `rustix`, `tempfile` and
  `winapi-util` from 0.52.0 to 0.60.2; nothing changes on Linux or macOS, and x86_64
  Windows builds drop `windows-sys` 0.52.0 (aarch64 Windows keeps it for `ring`).
- `dompurify` 3.4.14 -> 3.4.16 to clear GHSA-p98j-92pf-mc4p (low). `dompurify` ships in the
  embedded web UI and sanitizes rendered chat markdown. The advisory needs `IN_PLACE: true`
  together with a hook that removes a node in `afterSanitizeElements` or
  `afterSanitizeAttributes`. The UI uses neither: it sanitizes a string with no config, and
  its one `afterSanitizeAttributes` hook only sets `target` / `rel` on links. No release is
  in the affected range (3.4.13–3.4.15): v0.2.3 loads `dompurify` 3.2.4 from esm.sh. The
  only output change on the UI's path is fail-closed: a `<form>` with an `input` (other
  than `type="image"`), `button`, `select`, `textarea`, `fieldset`, `output`, `object` or
  `img` whose `name` or `id` is `removeAttributeNode` or `getAttributeNode` is now dropped
  from rendered markdown, along with its contents. No operator action. The committed
  `static/ui-dist/` bundle is rebuilt.
- `quinn-proto` 0.11.15 -> 0.11.19 to clear RUSTSEC-2026-0338, RUSTSEC-2026-0339,
  RUSTSEC-2026-0340, RUSTSEC-2026-0341 and RUSTSEC-2026-0342 (QUIC frame handling: two
  remote panics and three unbounded-memory bugs; 0340 and 0341 are high; 0.11.19 also fixes
  GHSA-53rm-773f-4q8c and GHSA-wppq-2f6r-wfvm (high), which RustSec has not imported yet),
  and `rustls` 0.23.45 -> 0.23.46 to clear RUSTSEC-2026-0346, RUSTSEC-2026-0347,
  RUSTSEC-2026-0348 and RUSTSEC-2026-0349 (low to medium). v0.2.3 carries quinn-proto
  0.11.13 and rustls 0.23.36, in range for all but 0341 and 0347. Neither crate is reached.
  QUIC is not compiled into any ALMS build: `quinn` is in `Cargo.lock` only because
  reqwest's `rustls-tls` feature names it as a weak dependency (`quinn?/ring`), and cargo
  locks optional dependencies named that way (rust-lang/cargo#10801). Only reqwest's
  `http3` feature would build it, and ALMS does not enable it. rustls is compiled in but
  carries no connection, as in the 0.23.45 entry above. No operator action. Lockfile-only.
  quinn-proto 0.11.19 also moves to `rand` 0.10 and adds `rand_pcg` 0.10.2 (no other
  dependent), and `getrandom` 0.3.4 loses its wasm-only `js-sys` / `wasm-bindgen` edges
  because quinn-proto's wasm dependency moved to `getrandom` 0.4. None of these edges is
  built.
- `rustls-webpki` 0.103.15 -> 0.103.16 and `webpki-roots` 1.0.6 -> 1.0.10 to clear
  RUSTSEC-2026-0382 and RUSTSEC-2026-0381 (one issue, CVE-2026-111943: certificate paths
  through distrusted emSign intermediates whose private keys are public; 0.103.16 rejects
  those keys, 1.0.10 drops `emSign ECC Root CA - G3`), and `tokio` 1.52.3 -> 1.53.3 to
  clear RUSTSEC-2026-0386 (unsound: the safe `AsyncFd::new`, `with_interest`, `try_new`
  and `try_with_interest` accept any `AsRawFd`, so a closed or reused descriptor can reach
  a use-after-free in the I/O driver; 1.53.3 deprecates them for the `unsafe`
  `AsyncFd::register`). v0.2.3 carries rustls-webpki 0.103.9, webpki-roots 1.0.6 and tokio
  1.49.0, all in range. None of the affected code is reached. Both TLS crates are built
  only for reqwest's `rustls-tls` feature, and as in the 0.23.45 entry above, no ALMS
  connection goes through rustls. tokio is in every binary, but nothing in the dependency
  graph calls an `AsyncFd` constructor: no ALMS crate, no other locked crate, and not tokio
  outside `AsyncFd` itself. 1.52.x has no fixed release (the fixes are 1.51.6 and 1.53.3).
  Through 1.53.3 the 1.53 line adds APIs and fixes bugs. The changes to existing behaviour
  are the deprecation above (no ALMS call site, so no new warning) and an `mpsc` receiver
  that now drops its waker on drop. No operator action. Lockfile-only: only these three
  packages' versions and checksums change.
- `url` 2.5.8 -> 2.5.9 (with `form_urlencoded` 1.2.2 -> 1.2.3) to clear RUSTSEC-2026-0592,
  a stack overflow in `Url::origin()` on nested `blob:` URLs. v0.2.3 carries 2.5.8, in
  range. The affected code is not reached: no ALMS crate calls `Url::origin()`, and neither
  does `reqwest` 0.12.28, the only non-test crate that depends on `url` (the other,
  `wiremock`, is reached only through the test-only `alms-test-support`). No operator
  action. Lockfile-only.
- `dompurify` 3.4.16 -> 3.4.17 to clear GHSA-cg2g-xh64-v4q7 (critical),
  GHSA-mrv2-3pqr-j5jr (high) and GHSA-c6gr-qvv4-5v3f (low). Each needs non-default
  configuration: `SAFE_FOR_TEMPLATES` with a DOM-returning mode, `IN_PLACE` with a hook
  that removes another node, or `PARSER_MEDIA_TYPE: 'application/xhtml+xml'`. The UI
  sanitizes a string with no config, and its one hook removes nothing. v0.2.3 loads
  `dompurify` 3.2.4 from esm.sh, in range for the last two, with the same call. There is no
  output change on the UI's path. A 42-case differential in headless Chromium, including
  `<form>` clobbering of every getter 3.4.17 changes, and 21 cases under jsdom are
  byte-identical across the two versions (see `docs/frontend.md`). No operator action. The
  committed `static/ui-dist/` bundle is rebuilt.
- `dompurify` 3.4.17 -> 3.5.0 to clear GHSA-qm7q-q8h9-jg8q (moderate) and
  GHSA-hrxw-jjj6-2g2j (high): with `SAFE_FOR_TEMPLATES`, a nested `<form>` or an orphaned
  end tag lets a template expression reassemble when the sanitized output is parsed again.
  The UI sanitizes a string with no config, so `SAFE_FOR_TEMPLATES` is never set. v0.2.3
  loads `dompurify` 3.2.4 from esm.sh with the same call, in range for both and exposed to
  neither. The only output change on the UI's path is fail-closed: `part`, `inputmode`,
  `exportparts` and `enterkeyhint` inside an `<svg>` are dropped from rendered markdown;
  their text is kept. A 58-case differential in jsdom and headless Chromium found no other
  change (see `docs/frontend.md`). No operator action. The committed `static/ui-dist/`
  bundle is rebuilt.
- `zod` 4.4.3 -> 4.6.6 to clear GHSA-mrhx-c7xc-m3w5 (high; CVE-2023-54404). A
  size-bounded array, set or map parsed every element before checking its bound, so an
  oversized input could exhaust memory building issues. `zod` ships in the web UI and
  validates every REST and SSE payload from the gateway. None of its collection schemas
  declares a size bound, so the fixed path is not used. 4.6.6 is the first fixed release,
  two minors up. The 4.5 and 4.6 soundness changes were checked against the schemas, and a
  22-case differential is identical across the two versions (see `docs/frontend.md`).
  v0.2.3 has no `zod`. No operator action. Rebuilt into the same `static/ui-dist/` bundle.
- `rusqlite` 0.32.1 -> 0.41.1 (with `libsqlite3-sys` 0.30.1 -> 0.39.1, bundled SQLite 3.46.0
  -> 3.54.1) to clear RUSTSEC-2026-0459 (medium; CVE-2026-119375): SQLite before 3.54.0 can
  return uninitialised page-cache memory when a database is opened beside a `-wal` file with
  a different page size, so a crafted pair can leak process memory into query results. The
  bundled SQLite is in every binary, and the code is reached: ALMS opens its database with
  WAL. Exploiting it needs write access to the data directory beside the database. In the
  default layout an agent's `shell` has that, since `./.alms` is inside the project root,
  though that reach already allows worse (`docs/security-model.md` § 8.1). The crafted pair
  is read when the gateway starts or a CLI command such as `alms agent create` opens the
  database. The new SQLite also fixes the WAL-reset corruption bug (fixed in 3.51.3, present
  since 3.7.0), which needs two connections writing or checkpointing one WAL database at the
  same moment from different processes or threads, as a CLI command that writes SQLite
  directly does beside a running gateway. SQLite rates it rare. `openssl` 0.10.75 -> 0.10.82
  (with `openssl-sys` 0.9.111 -> 0.9.118) clears eight advisories against the safe `openssl`
  wrappers: RUSTSEC-2026-0463 (out-of-bounds write in `aes::unwrap_key`), RUSTSEC-2026-0473
  (`Deriver::derive` / `PkeyCtxRef::derive` with OpenSSL 1.1.x), RUSTSEC-2026-0474
  (`X509Ref::ocsp_responders` can return invalid UTF-8), RUSTSEC-2026-0475
  (`MdCtxRef::digest_final`), RUSTSEC-2026-0476 and RUSTSEC-2026-0477 (AES key wrap with
  padding in `cipher_update`, `cipher_update_vec`, `symm::Crypter::update` and
  `cipher_update_inplace`), RUSTSEC-2026-0478 (PSK and cookie
  callback lengths) and RUSTSEC-2026-0479 (PEM password callback length). Their fixes are in
  0.10.78, 0.10.79 and 0.10.80. On Linux, OpenSSL is built for reqwest's `native-tls`
  backend (macOS and Windows use Security.framework and SChannel), but none of those APIs is
  called: not by ALMS, nor by `native-tls`'s OpenSSL backend, `tokio-native-tls`,
  `hyper-tls` or `reqwest`. `openssl-sys` 0.9.118 no longer builds against OpenSSL 1.0.2, so
  Linux source builds need OpenSSL 1.1.0 or newer. v0.2.3 carries rusqlite 0.32.1 and
  openssl 0.10.75, in range for all nine. The rusqlite bump spans nine minors and needs no
  code change. The persistence and migration suites pass unchanged. One manifest line
  changes (`crates/alms-session`), plus the lockfile. It now turns off rusqlite's default
  features and names the two the native build uses, `bundled` and `cache` (0.32's set). That
  keeps 0.41's wasm-only default out of `Cargo.lock`, so `cargo audit` no longer reports on
  `sqlite-wasm-rs` or `rsqlite-vfs`, which no ALMS build compiles. The lockfile also gains
  `hashlink` 0.12.2 and `hashbrown` 0.17.1. With the `rustix` bump below, the re-resolve
  moves four Windows-only edges (`errno`, `rustix`, `tempfile`, `winapi-util`) from
  `windows-sys` 0.60.2 to 0.52.0, already in the lockfile for `ring` on aarch64 Windows;
  x86_64 Windows builds now compile it too. No package is added. No operator action:
  existing databases open as before.
- `rustix` 1.1.4 -> 1.1.6 to clear RUSTSEC-2026-0486 (unsound): `getxattr`, `lgetxattr`,
  `fgetxattr`, `listxattr`, `llistxattr` and `flistxattr` given a zero-length buffer mark
  bytes the kernel never wrote as initialised. rustix is in every binary, under `tempfile`,
  `terminal_size` (clap), `uucore` (the shell builtins) and others, but nothing calls those
  functions: `uucore`'s xattr code is behind its `fsxattr` feature, which ALMS does not
  enable. v0.2.3 carries rustix 1.1.3, in range. No operator action. Lockfile-only; the
  `windows-sys` edge moves are in the entry above.
- `quinn-udp` 0.5.14 -> 0.5.16 to clear RUSTSEC-2026-0538 (denial of service): on targets
  that read one datagram per `recvmsg` call (macOS, OpenBSD and NetBSD among them), a stale
  truncation flag could keep the receive loop spinning after an oversized datagram. It is
  not reached: `quinn-udp` is in `Cargo.lock` only because reqwest's `rustls-tls` feature
  names `quinn` as a weak dependency, as in the quinn-proto entry above, and
  `cargo tree --target all -i quinn-udp` finds it on no target, since ALMS does not enable
  reqwest's `http3`. v0.2.3 carries quinn-udp 0.5.14, in range. No operator action.
  Lockfile-only. The re-resolve also drops `windows-sys` 0.60.2 and its nine
  `windows-targets` 0.53 packages: the Windows-only `windows-sys` edges of `anstyle-query`,
  `anstyle-wincon`, `nu-ansi-term`, `socket2`, `stacker` and `terminal_size` move to 0.61.2,
  already in the lockfile, and quinn-udp 0.5.16 takes 0.52.0, also already locked. Nothing
  changes on Linux or macOS. Windows builds compile `windows-sys` 0.52.0 and 0.61.2, no
  longer 0.60.2.

## v0.2.3 — released (tag `v0.2.3`)

Stable on `main`, with Linux x86_64 and Windows x86_64 binaries. Headline changes:

- Workspace v2 single-sandbox-root model — one project-root sandbox, flat
  `.alms/agents/<name>/` metadata, per-agent git worktree mode, and an operator
  full-OS-access escape hatch.
- Anthropic no-args tool fix.
- Structured `MISSING_MODEL_AFTER_PROVIDER_SWITCH` 400 response.
- Per-tool structured output renderers.
- Per-run config override path removed — agents are the single per-tenant config surface.

## Earlier

For releases before v0.2.3, see the git history and the GitHub Releases page.
