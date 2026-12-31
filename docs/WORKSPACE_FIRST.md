# Workspace-first task dispatch — spec for the bloodpi fork

> Result of a read-only mapping of `neron82/bloodpi` (clone at `/mnt/saori/Projects/rainbowblood`, v0.2.0, Blood toolchain 0.0.24, 155 `.blood` files, single native binary).
> Date: 2026-12-30.

## 1. Goal

One agent process; dispatch work **across multiple workspaces** from that single agent, without launching heavy per-workspace agent processes.

- 1 agent = 1 native binary running; each dispatched child is a **lightweight child process of the same binary** (~9–22 MiB RSS vs ~280–314 MiB for an OMP/Node agent).
- 8 workspaces ≈ **100–180 MiB total** instead of ~2.2 GiB.
- Workspace = any project directory (plain dir, or a detached git worktree of a target repo for isolated work).

## 2. Current architecture (mapped)

### Binary & build
- `package.blood`: name `bloodpi`, entry `bloodpi.main`, toolchain `0.0.24`, `ffi: [chdir]`, deps `http` + `tui`.
- Build/test: `blood check`, `blood test` (1886 tests), `blood build`; acceptance harnesses in `tests/acceptance/` (CLI, PTY, parity integrity).

### Session model
- `~/.bloodpi/sessions/<timestamp>/session.jsonl` — OMP v3 wire format.
- Header: `{"type":"session","version":3,"id":<uuid>,"timestamp":<iso>,"cwd":<dir>,"parentSession":?,"generation":?}` — **cwd is captured per session** (`loop.blood:722–728`; `journal_cwd` at `loop.blood:1166`).
- Modules: `session_journal.blood` (pure wire layer), `session_journal_io.blood`, `session_store.blood`, `session_listing.blood`, `session_ops.blood`.

### CLI workspace (`--cwd`)
- `cli_flags.blood:92` — `LaunchArgs { ..., workspace: Option<str> }`; `--cwd` sets it (line 205).
- `main.blood:3117` — `--cwd` allowed only for `TUI`/`Agent` commands → `enter_launch_directory(path)` → FFI `chdir` (`main.blood:3070`, `package.blood` ffi symbol) + `std.sys.EnvPatch` overlay; otherwise prints `harness: --cwd applies to agent sessions` and exits 2.
- ⚠️ `--cwd` positions **the whole process once** — it is not a per-task primitive.

### `task` tool (`subagent_tools.blood`, 2819 lines)
- Entry: `task_run` (line 1021) → `TaskRequest.Flat` (single) or `.Batch` (≤ 16 items, 32 KiB prompt cap) → `task_exec` per item.
- Batch wire schema (`TASK_BATCH_SCHEMA_JSON`, line 50):
  ```json
  { "context": "...", "tasks": [ { "task": "...", "name": "?", "model": "?", "profile": "?", "agent": "?", "background": false } ] }
  ```
- `SubagentRequest` (line 107): `prompt, description, model, profile, background, output_schema (""), isolated (false)`.
- **Spawn**: `build_subagent_command` (line 697) = `std.sys.command(<binary>)` + args `agent <child-config.json> <prompt>` — **no cwd control; child inherits parent's PWD**.
- Child env (`build_subagent_child_env`, line 511): strips git-repo-location vars + stale `HARNESS_SUBAGENT_DEPTH`/`HARNESS_MODEL` + parent session pins; keeps provider keys; adds fresh depth (max **1** — `MAX_SUBAGENT_DEPTH`, no grandchild), model, per-child `HARNESS_SESSION_PATH` journal under `<artifact_dir>/agents/<id>-<parent_pid>-<ts>.jsonl`.
- Tracking: `<artifact_dir>/subagents.json` — `SubagentRecord { id, prompt, description, model, profile, pid, output_path, journal_path, status, exit_code, parent_session?, parent_pid?, output_schema, isolation? }`; output capture `subagent-<id>.out`; `cancel_subagent` = SIGTERM.
- Budgets: `subagent_budget_ns` = max(timeout_ms, tool_timeout_ms); wait slice 250 ms; `session_task_deletion_blocker` refuses to delete a journal with unsettled background tasks.

### Isolation (`subagent_isolation.blood`)
- `isolation_prepare(workspace, artifact_dir, call_id)` — **workspace is hard-wired to the parent's `PWD`** (`subagent_tools.blood:1134`).
- Mechanism: `git rev-parse --show-toplevel` on the parent repo → detached worktree `<root>/worktrees/<unique>` + patch `<root>/<unique>.patch`.
- `isolation_capture` = `git add -N .` + `git diff --binary HEAD`; `isolation_finalize(apply)` = patch into parent repo (or preserve worktree+patch on failure) + `worktree remove --force`.

## 3. The gap

Per-task workspace dispatch does not exist: every child runs in the parent's PWD, and isolation can only sandbox the parent's own repo.

## 4. Spec — workspace-first dispatch

### 4.1 Data model
Extend the task layer (backward compatible, `@std.Json(omit_empty: true)`):

```blood
pub struct SubagentRequest {
    pub prompt: str
    pub description: str
    pub model: str
    pub profile: str
    pub background: bool
    pub output_schema: str = ""
    pub isolated: bool = false
    pub workspace: Option<str> = .None   // NEW: raw path (relative to parent PWD, "~", or absolute)
}
```

- Batch schema (`TASK_BATCH_SCHEMA_JSON`): add optional `"workspace"` per item **and** a batch-level `"workspace"` default applied to items that omit it.
- `SubagentRecord`: add `@std.Json(omit_empty: true) pub workspace: Option<str>` for `/tasks` display + reports (old trackers decode fine).

### 4.2 Spawn — child-scoped cwd
- Preferred primitive: pass `--cwd <path>` in the child argv (`build_subagent_command` gains an optional workspace arg). The **child** validates + `chdir`s inside its own address space (`main.blood:3117` already enforces `--cwd` only for Agent/TUI), so there is no parent-global `chdir` race with concurrent background children.
- Ordering: `cli_flags` must accept flags before the `agent` subcommand (verify arg order when implementing).
- Result: the child's **own journal header `cwd` records the target workspace** automatically.
- Fallback (if `--cwd`+`agent` order proves awkward): FFI `chdir` around spawn **only for foreground, serialized** children; document the race.

### 4.3 Isolation — arbitrary target repo
Generalize `subagent_isolation.blood`:

```blood
pub fn isolation_prepare_at(workspace: view str, artifact_dir: view str, call_id: view str) -> Result<IsolationContext, str>
```
- `rev-parse --show-toplevel` on the **target** directory (not PWD); resolve to absolute.
- Plain-directory mode (no git repo): child runs directly in the dir, `isolated` implies nothing extra (document).
- Repo mode: detached worktree under `<target_root>/worktrees/<unique>`; patch under `<target_root>/<unique>.patch`; `isolated: true` + `workspace:` ⇒ worktree of the target repo; capture/finalize apply **into the target repo**.
- Keep the existing parent-PWD behavior as the default when `workspace` is unset.

### 4.4 Workspace registry (the "by default" layer)
- New `workspace_registry.blood`: `~/.bloodpi/workspaces.jsonl`:
  ```json
  {"realpath":"/home/u/p/foo","slug":"foo","name":"foo","lastSession":"<uuid>","pinned":false,"ts":"<iso>"}
  ```
- Upsert by realpath at session open (`loop.blood` session creation) — walking into any directory auto-attaches.
- `--workspace <name|path>` CLI alias (resolve name→realpath via registry, else treat as path; falls back to `--cwd` behavior); TUI `/workspace` switcher (`tui_commands.blood`).
- `task { workspace: "~/projects/foo", ... }` resolves through the same resolver (registry name or path).

### 4.5 Concurrency & memory
- Children stay same-binary; default `workers` = 4 (config knob, per-item model override via existing `resolve_subagent_model`).
- `HARNESS_SUBAGENT_DEPTH` stays capped at 1 (dispatch is horizontal, never nested).
- Per-child context budgets: prompt cap already 32 KiB; add optional per-child `max_turns`/context limit in the child config (existing schema has limits — wire through `apply_task_profile_to_child_config`).

### 4.6 Reports & UX
- `task_batch_item_label` + batch report sections include the workspace slug.
- `/tasks` rows show the per-child workspace; `session_task_deletion_blocker` unchanged (still keyed on tracker).
- `spawn` verb (future): arbitrary cross-workspace fan-out with per-child budgets, results merged in order — built on batch + workspace field.

## 5. Files to touch

| File | Change |
|---|---|
| `subagent_tools.blood` | schema (`workspace` on request/batch/record), `task_exec` (resolve+pass workspace), `build_subagent_command` (argv `--cwd`), batch report labels |
| `subagent_isolation.blood` | `isolation_prepare_at` (target-dir resolve + plain-dir mode) |
| `cli_flags.blood` | `--workspace` alias, allow flags before `agent` subcommand if needed |
| `main.blood` | registry resolution hook beside `enter_launch_directory` |
| `workspace_registry.blood` | NEW — registry store + resolver |
| `loop.blood` | registry upsert on session open |
| `tui_commands.blood` | `/workspace` switcher |
| `config.blood` / `config_examples/*` | `workers` default, workspace registry path |

## 6. Verification

- `blood check` + `blood test` (1886 tests must stay green) + `tests/acceptance/cli_acceptance.py` + `tui_pty_acceptance.py` + `check_parity_integrity.py`.
- New acceptance cases (extend `tests/acceptance/`):
  1. `task { workspace: <temp repo dir> }` → child journal header `cwd` = target dir; a child `write` lands in the target.
  2. `isolated: true` + `workspace:` → detached worktree created under the target repo; diff applied back into the target repo on completion.
  3. Batch of 4 tasks across 4 dirs → 4 children, results in order, `PWD` of parent unchanged.
  4. Registry: launch in dir A, `--workspace B` resumes B's last session; `/workspace` lists + switches.

## 7. Roadmap

1. **Phase 1 (core)**: schema + `--cwd` child argv + plain-dir workspace dispatch + tracker field → acceptance 1/3.
2. **Phase 2**: `isolation_prepare_at` + worktree-of-target + apply-back → acceptance 2.
3. **Phase 3**: registry + `--workspace`/`/workspace` + auto-attach → acceptance 4.
4. **Phase 4**: `spawn` verb + per-child budgets + workers knob.

## 8. Identity & open questions

**Decided (2026-12-30):** the fork is **rainbowblood — a heavily opinionated agent**. Fork base is this repo (bloodpi); project/binary name follows the fork name (affects `package.blood`, env var prefixes).

Being heavily opinionated means the fork picks sensible defaults and does not ask: remaining §8 questions become decisions the fork makes, recorded here as they land.

Still open (opinionated defaults proposed, not yet ratified):

- OMP version to track: installed omp is `19.8.14`; latest npm is `19.9.0`; bloodpi parity matrix pins `19.8.12`. Proposal: stay on the parity pin.
- MITNC-1.0 (no-Claude) license stance for the fork.
- Default concurrency (workers) — proposal: 4.