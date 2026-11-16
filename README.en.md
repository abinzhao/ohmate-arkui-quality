> P1 scoped acceptance passed: see the [P1 acceptance report](docs/acceptance/P1.md). Independent human accuracy acceptance (P0) remains unverified.

> Current acceptance status: see the [capability matrix](docs/acceptance/STATUS.md). Three user-supplied projects were observed; independent human truth/review and real crash logs are missing. P0 remains incomplete.

# QualLens

QualLens (质镜) is a local-first quality toolchain for HarmonyOS ArkUI development. It ships three independent products: a **DevEco Studio workbench**, a **CLI**, and an in-app **Debug Kit HAR**. Version **0.2.0**. Static scanning, crash fact extraction, and knowledge search work without a model.

[User guides](docs/user/README.md) · [Design principles](docs/design.md) · [Architecture](docs/architecture.md) · [Quick start](docs/quickstart.md) · [中文](README.md)

## Capabilities

| Capability | Scope |
|---|---|
| ArkUI static scan | 5 dimensions and 35 rules using real ETS AST and SDK declarations, with locations, rationale, and manual remediation guidance |
| Component docs and examples | HTML, Markdown, JSON, static site, and examples verified by real compilation |
| Design review | Project-derived UI, theme, palette, token, page/component and design-finding report |
| UI design | `/design` supports multi-device, single-page or full-flow UI, previewable HTML and HTML/Markdown specification documents |
| Crash analysis | JS/Native/Freeze facts linked to rules and source; returns incomplete when evidence is missing instead of fabricating findings |
| Deep analysis | SourceMap, Freeze wait chain, FD, Heap cluster/version comparison, hitrace frame analysis |
| Quality governance | Impact, tests, privacy, size, dependencies, accessibility, resource lifecycle, and power |
| Knowledge | Hashed offline references and 141 fault rules with source lookup and hash verification |
| Release assets | Capture screenshots on a real device or emulator, then generate device posters (phone/tablet/PC) page by page, with SVG/HTML/PNG, layout and contrast validation, manifest and upload checklist |
| Debug Kit | Environments and flags, Mock rules, network, logs, storage, ArkWeb, component inspection, performance, memory, and design evidence |
| Task contract | Shared `TaskSpec` and `TaskReport` across IDE, CLI, and diagnostics |

Static risks, Heap growth, and frame time cannot prove a business root cause on their own. Automated edits are limited to `safe-local` Quick Fix for deterministic rules—no cross-file fixes, semantic diff, or state-management migration.

## Design principles

- **Local-first**: scanning, rule matching, crash fact extraction, and knowledge search run locally by default. No built-in telemetry, no default upload of source or logs; AI is optional.
- **Evidence-first**: reports separate observed facts, rule candidates, references, and model opinions. Missing parsers, SDK, build identity, or runtime evidence yields `incomplete`.
- **Deterministic-first**: findings come from deterministic code. Models may select, explain, and suggest within existing candidates and evidence, but cannot invent facts or self-approve side effects.
- **Unified task contract**: task inputs record scope, origin, configuration, and source identity; reports always expose status, coverage, findings, evidence, verification, and gaps.
- **Bounded resources**: scanning, logs, Heap, Trace, knowledge reads, and model context are size-, count-, and time-bounded; truncation is marked incomplete.
- **Minimal edit**: diagnosis and manual guidance by default; `safe-local` fixes touch only the current file, support preview/undo, and reject changed source.
- **Non-goals**: no cross-file auto-fix or state-management migration. Design review reports, generated UI previews, and poster previews are never presented as device acceptance, store approval, or business root causes.

## Install

The release directory contains three products. Verify with `shasum -a 256 -c SHA256SUMS`:

| File | Purpose |
|---|---|
| `quallens-deveco-plugin-0.2.0.zip` | DevEco Studio plugin |
| `quallens-cli-0.2.0.tgz` | CLI |
| `quallens-debug-kit-0.2.0.har` | In-app Debug Kit HAR (API20+) |

### DevEco Studio plugin

Open **Settings → Plugins → Install Plugin from Disk**, select the ZIP, restart, then open a HarmonyOS project and the **QualLens** workbench. The plugin targets **DevEco 261.\***. Check dependencies with **Set up environment** on the home page; a native bootstrapper is available when Node is missing, and a missing DevEco CLI can be installed from the official npm latest release with one click.

### CLI

Requires **Node.js 22+**. From the package directory:

```sh
npm install --global --ignore-scripts ./quallens-cli-0.2.0.tgz
quallens --version
quallens --help
quallens environment check
quallens project
```

The package bundles QualLens runtime resources and needs no source checkout. DevEco CLI is an external dependency: commands that need it detect it automatically, `quallens doctor` shows current and latest versions, and the official npm latest release is offered when missing. Distribution is currently a local TGZ, not a public npm release.

### DeepSeek Harness plugin (optional)

Run `pnpm build:dsh` to produce `dist/dsh/quallens-dsh-plugin-0.2.0.tgz`, then install it from the DSH Desktop Plugins page. The bundle adds `quallens_status`, `quallens_scan`, `quallens_diagnose`, `quallens_govern`, `quallens_deep`, `quallens_query`, `quallens_design_review`, `quallens_appgallery`, `quallens_assets`, `quallens_device`, `quallens_heavy`, `quallens_check`, and the `quallens-harmonyos` skill. Device start/stop, log capture, and crash collection need a DSH approval and run in a real PTY; source writes still require the QualLens CLI TTY approval. The browser half adds a result card per tool and a `QualLens` right-sidebar panel (Overview/Design/Assets/Device/AppGallery) whose buttons only hand instructions to the current session's model; card and panel copy follow the DSH language and switch between Chinese and English immediately. See the [DSH plugin guide](docs/user/dsh-plugin.md).

### Debug Kit HAR

Add the HAR to the consumer project and initialize it in debug builds; production builds exclude the Kit at build time. See the [Debug Kit guide](docs/user/debug-kit-har.md).

Device, log, local-doc and example-build features require DevEco CLI; build and sync also require the HarmonyOS SDK, hvigor and ohpm, and device features require a device or emulator. Without them QualLens returns incomplete results instead of inventing findings; when DevEco CLI is missing, the home page offers the latest release.

## Usage

### IDE workbench

The home page is organized around four tasks:

- **Check code**: check the current file, the whole project, or pending changes; results show status, scope, findings, and fix verification, with locations, rationale, and remediation.
- **Analyze faults**: import logs, issue packages, or samples; reports distinguish facts, possible causes, business judgment, and missing evidence.
- **Component usage**: signatures, parameters, events, examples, and limits; DevEco preview is triggered explicitly by the user.
- **Run and debug**: devices, sessions, run entry, device logs, and Debug Kit panel guidance; no fabricated state when no device is connected.

**More** in the title bar opens deep diagnostics, governance, knowledge, tools, and history. History is read-only and does not resume approvals or processes. Settings has four tabs: **General / Model / Memory / Rules**. Runtime diagnostics open from **Set up environment** on the home page.

`/design-preview` performs a model-free HarmonyOS design review across theme and contrast, typography, touch targets, accessibility, localization, responsive layout, safe areas, dialogs, lists, and state coverage. Findings are grouped by rule with H7 references, impact, remediation, verification steps, a coverage matrix, and runtime checks; it does not generate a design board or ArkTS proposal.

### CLI

```sh
quallens project --project "/path/to/project"
quallens scan --project "/path/to/project"
quallens diagnose --project "/path/to/project"
quallens diagnose --compact --project "/path/to/project"
quallens analyze --kind crash --input "/path/to/faultlog.txt"
quallens docs search "ArkUI state management"
quallens design preview --project "/path/to/project" --output design-review
```

| Command group | Purpose |
|---|---|
| `doctor`、`environment check/install` | Diagnostics and dependency setup |
| `check`、`check compat` | Official DevEco Code Linter/ArkTS diagnostics and API compatibility code locations |
| `scan`、`analyze`、`diagnose` | Code checks, log analysis, model-free diagnosis |
| `fix preview/apply/revert` | Preview, apply, and revert `safe-local` fixes |
| `deep sourcemap/freeze/fd/heap/trace` | Built-in deep analysis |
| `govern impact/tests/privacy/size/dependencies/accessibility/lifecycle/power` | Eight governance tasks |
| `docs catalog/search/read`、`rules catalog/read` | Knowledge and fault-rule lookup |
| `design preview` | Model-free UI/theme/palette/component design review report |
| `init`、`sync`、`build`、`device`、`emulator`、`logs` | Project setup, build, and device operations |
| `report summary`、`config`、`memory`、`agent` | Report projection, config, learnings, conversation analysis |

`--format json` emits stable JSON. Exit codes: **0** complete, **1** failed, **2** incomplete/approval required, **130** cancelled. Commands with side effects or project edits show a plan first; `--apply` requires a real TTY approval that pipes and external agents cannot grant. See the [CLI guide](docs/user/cli.md).

### Debug Kit

`packages/QualLensDebugKit/entry` is the bundled demo app. Enable debugging, open the panel, then switch environments, inspect `hot`/`next-launch` flags, enable Mock rules, and view real requests, logs, storage, ArkWeb, component tree, performance, and memory data. Missing values show `—`; restart-scoped flags are labeled as next-launch.

### Deep analysis and governance

```sh
quallens deep sourcemap --input diagnostics/crash.log --map diagnostics/sourceMaps.map
quallens deep heap --input diagnostics/current.heapsnapshot --baseline diagnostics/before.heapsnapshot
quallens govern impact --changed entry/src/main/ets/pages/Index.ets
quallens govern dependencies
```

Inputs use project-relative paths and are read-only. Baseline comparison and capture-identity checks are supported; missing maps, baselines, or evidence remain gaps rather than proof that nothing is wrong. See the [CLI guide](docs/user/cli.md).

### Models and external agents

Without a model, scanning, diagnosis, knowledge search, and deep analysis all work. For conversation or model-assisted explanation, configure a local or remote model:

```json
{
  "models": [{
    "id": "local-native",
    "name": "Local native tools",
    "provider": {
      "type": "local",
      "endpoint": "http://127.0.0.1:11434/v1",
      "model": "qwen3",
      "reasoning": "low",
      "capabilities": { "tools": true, "reasoning": true, "contextTokens": 32768 }
    }
  }]
}
```

External agents call `quallens` from a terminal and consume JSON output; the CLI reads on-disk sources and cannot see unsaved IDE drafts. Credentials are never written into configuration, reports, or logs.

## Configuration and data

| Setting | Purpose |
|---|---|
| `DEVECO_HOME` | DevEco host directory (macOS: `Contents`) |
| `DEVECO_CLI_STUDIO_PATH` / `DEVECO_CLI_CLT_PATH` | Explicit Studio / CLT paths |
| `QUALLENS_NODE` / `QUALLENS_DEVECO_CLI` | Explicit executables |
| `QUALLENS_ARKTS_PARSER` / `DEVECO_SDK_HOME` | ETS parser and SDK |
| `DEEPSEEK_API_KEY` | Optional model credential, read only at call time |
| `QUALLENS_AI_DEFAULT` | `on`/`off` default model policy override |

Project configuration and reports live under `.quallens/` (`agent/`, `runs/`, `analysis/`, `reports/`, optional `dsh/results/`). No telemetry is collected and source, logs, and device identifiers are not uploaded by default; with a remote model, redacted context is sent to the selected service. See [PRIVACY.md](PRIVACY.md) and the [data processing statement](docs/legal/DATA-PROCESSING.md).

## Documentation

- [Documentation index](docs/README.md)
- [User guides](docs/user/README.md): IDE plugin, CLI, Debug Kit, optional DSH plugin
- [Design principles](docs/design.md) and [architecture](docs/architecture.md)
- [Quick start](docs/quickstart.md) and [performance](docs/performance.md)
- [Acceptance report](QualLens验收报告.md) and [changelog](CHANGELOG.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## Contributing

Include a minimal reproduction for bug reports; for new rules, include positive and negative examples, applicable versions, and insufficient-evidence cases. Sync all consumers when changing shared contracts. Never commit credentials, signatures, real logs, device identifiers, or build caches. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and the [code of conduct](CODE_OF_CONDUCT.md).

## FAQ

**Can I use it without a model?** Yes—deterministic scanning, knowledge search, deep analysis, and tool diagnostics work without one. Conversation and model explanations require configuration.

**Why is a result still "incomplete"?** Existing findings remain viewable, but required scope, build identity, or runtime evidence is missing. Add the missing inputs and rerun; do not read "incomplete" as "no problems".

**Does history resume after restart?** No. Archives are read/export only; approvals, processes, and current source-check state are not restored.

**SourceMap resolved a line—why is it still unverified?** A mapping can compute a location without coming from the failing build. A matching archive manifest and file identity are required; the same version can map to different builds.

**Do allocation hotspots or retained-reference chains prove a leak?** No. They need same-scenario growth, release timing, and retention-path evidence.

**How do external agents integrate?** Through the CLI. Agents call `quallens` from a terminal and read on-disk sources; unsaved IDE drafts are not visible.

**Does "data stays local" apply to every mode?** Model-free and local-model modes process on-device. With an explicitly configured remote provider such as DeepSeek, redacted context is sent to that service.

**Why is a release build blocked?** Check the dependency, artifact, behavior, or size evidence gaps listed by ReleaseGuard. A built HAP does not mean all production checks passed; do not disable Kit exclusion checks to bypass the block.

**Will it modify my source automatically?** Only `safe-local` deterministic rules offer a controlled Quick Fix: preview, edit the current file, undo, and rerun. Cross-file fixes, semantic diff, and auto-commit are not provided.

**Is HarmonyOS 6.0.0 supported?** The product targets HarmonyOS 6.0.0 (API20) and above; Debug Kit requires API20+ and targets API26. Current devices and emulators run API26; API20 runtime evidence is still missing and is not claimed as verified.

**Are the dual-80% and HarmonyOS 6.0+ 90% gates met?** The self-built frozen set passes both gates (ArkUI 27/27, Crash 14/14, Harmony 13/13) per the [acceptance report](QualLens验收报告.md). This relies on self-built data and per-case model review and is not equivalent to the required non-author independent review.

## Delivery date and current progress

- **Delivery date**: the full-scope delivery date is being rescheduled; the original 2026-12-15 to 2026-12-29 window applied only to the old scope.
- **Current progress**: implementation scope is estimated at 95%; official acceptance has not passed, and estimates are not acceptance claims.
- **Status**: the 0.1.0 local baseline completed on 2026-11-07, with all three products built and distribution checks passing. On 2026-11-09, seven Debug Kit capability changes were completed and verified on an API26 device (environment overrides, Mock rule hits, JSON outline, trace/crash tabs, component tree and attribute inspection, ArkWeb DOM reads, memory panel and tiered sampling recovery); the official knowledge base was expanded and fault rules reached 1.1.0 (141 rules). Remaining risks: API20 device runs, attributable power readings, FD allocation stacks, external non-author independent review, service-card rendering defects, and full Web storage/resource-event and layout/font matrices. These open items keep the delivery status as pending.
