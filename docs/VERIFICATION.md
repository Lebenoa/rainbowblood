# Bloodpi Verification — Blood Test

Current repository verification snapshot (current checkout), run against the freshly built binary from this package.

## 1. Blood suite

```sh
cd /path/to/rainbowblood
BLOOD_TOOLCHAIN=0.0.27 BLOOD_NO_VERDICT_CACHE=1 blood check   # ok: check
BLOOD_TOOLCHAIN=0.0.27 BLOOD_NO_VERDICT_CACHE=1 blood test    # 1892 picked, 1884 passed, 4 failed, 4 refused (see below)
BLOOD_TOOLCHAIN=0.0.28 BLOOD_NO_VERDICT_CACHE=1 blood build cli.main -o rainbowblood-cli   # ok: built cli.main -> rainbowblood-cli
```

The `.blood` test suite is inline in the source package (no external test fixtures required). `BLOOD_NO_VERDICT_CACHE=1` avoids stale verdict reuse when editing sources.

The 4 failures are environment-dependent (they need `script`, a real pty, and `rust-analyzer` on PATH); the 4 refusals are the compile-time `ccall clock_gettime` limitation of the `interactive` tests on the VM engine. Both sets are pre-existing and identical under the 0.0.24 toolchain.

## 2. Acceptance harnesses

From the repository root, using the built binary at `./rainbowblood` (or set `RAINBOWBLOOD_BIN`):

```sh
python3 tests/acceptance/cli_acceptance.py       # 68/68 passed
python3 tests/acceptance/tui_pty_acceptance.py   # 64/64 passed
python3 tests/acceptance/check_parity_integrity.py  # ok: 198 capability rows
```

- **CLI acceptance** drives the real binary against a deterministic local SSE stub: version/help/command help, exit codes, `--print` text/JSON/NDJSON, request/journal creation, `--model` wire override without persistence, piped stdin, `agent`, session verbs, settings persistence and rejection, web-search round trip, approval deny before HTTP, resume and fork.
- **PTY acceptance** spawns the binary in a real pseudo-terminal and sends actual keystrokes: launch/header, `/status`, `/help`, clean Ctrl+C, `/model` picker, resize reflow, multiline prompt, session persistence/reload/resume/continue, `/settings`, `/provider discover`, custom command help/expansion, session picker, busy cancellation/recovery, flow-box edit rendering, turn-limit stop, compaction, hooks, background task cancellation, `/effort` picker/direct-set/status/header/wire/persistence, the `Ctrl+B` session sidebar (open, current-session marker, close), Tab path completion, and multi-role output coloring. The current run is 64/64, including the `goal-mode-pty` command/tool/completion check and the flow-box-edit rendering check.
- **Parity integrity** validates the JSON inventory: required fields, unique IDs, domains/status vocabulary, dependency references, metadata counts, and Markdown summary/row agreement.

## 3. Current reliability additions

`docs/RELIABILITY.md` documents the current KV-aligned compaction, durable recovery, structured subagent output, Git worktree isolation, owner-scoped jobs, interactive goal mode, and shell completion contracts. The historical parity inventory remains in the next section.

## 4. Parity inventory snapshot

| Inventory | Total rows | Verified parity | Verified intentional deviation / improvement | Explicitly out of scope | Missing / unverified |
|---|---:|---:|---:|---:|---:|
| Behavioral (`docs/BEHAVIORAL_PARITY_MATRIX.json`) | 198 | 138 | 45 | 15 | 0 |
| Configuration (`docs/CONFIGURATION_PARITY_MATRIX.json`) | 46 | 40 | 4 | 2 | 0 |

In-scope complete: **183 / 183** behavioral capabilities and **44 / 44** configuration capabilities. Historical campaign evidence is in `docs/PARITY_VERIFICATION_REPORT.md` and `docs/CONFIGURATION_VERIFICATION_REPORT.md`; the authoritative machine-readable inventories are the JSON files.

## 5. Performance verification

`benchmarks/results.json` records the current OMP-vs-Bloodpi measurements; `docs/PERFORMANCE.md` explains the methodology and caveats. Reproduce with:

```sh
python3 benchmarks/benchmark.py \
  --omp-bin "$(command -v omp)" \
  --omp-src /path/to/oh-my-pi \
  --startup-samples 20 --tool-samples 15 --agent-samples 10 --tui-samples 5
```

## 6. Config and migration probes

```sh
./rainbowblood config config.json                           # validates the shipped default config
./rainbowblood config config-examples/minimal-local.json    # minimal local example
./rainbowblood config config-examples/advanced-local.json   # profiles/agents/task-profiles example
./rainbowblood migrate-omp --from ~/.omp                   # dry-run; read-only on OMP files
```

`config.json` and examples use generic local placeholders (`local-model`, `http://127.0.0.1:8080/v1`, `API_KEY`). No credentials or private model names/URLs are committed.