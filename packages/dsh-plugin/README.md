# QualLens for DeepSeek Harness

DSH bundle that exposes QualLens deterministic HarmonyOS/ArkTS/ArkUI checks as model tools, plus a `quallens-harmonyos` skill for routing and evidence interpretation.

## Install

Build the optional artifact from the QualLens repository:

```sh
pnpm build:dsh
```

Install `dist/dsh/quallens-dsh-plugin-0.2.7.tgz` through the DSH Desktop Plugins page. To install from the CLI, open DSH Desktop once to initialize the profile, fully quit the app, then run:

```sh
dsh plugin --profile desktop add ./dist/dsh/quallens-dsh-plugin-0.2.7.tgz
```

The bundle patch contributes four rows: `quallens` (service), `quallens-tools`, `quallens-skill`, and `quallens-client`. The last row must keep the bare package name `@quallens/dsh-plugin`: the client-module host scans enabled rows for `dsh.client` metadata, so a subpath name never serves `./client` and both the tool cards and the panel stay absent.

## Tools

- `quallens_status` — CLI and HarmonyOS project context.
- `quallens_scan` — static scan of one project-relative file or the current product.
- `quallens_diagnose` — compact unified diagnosis with optional crash/deep input.
- `quallens_govern` — impact, tests, privacy, size, dependencies, accessibility, lifecycle, or power.
- `quallens_deep` — sourcemap, freeze, FD, heap, or trace analysis.
- `quallens_query` — bundled QualLens documentation and fault-rule lookup.
- `quallens_design_review` — H7 design review over the current product (UI, theme, color, components, accessibility heuristics).
- `quallens_ui_design` — structured HarmonyOS UI design rendered by the project's own design system.
- `quallens_appgallery` — AppGallery rule catalog/lookup and the deterministic pre-submission check (`check`/`rules`/`rule`). The model review is never enabled.
- `quallens_assets` — device poster generation (`poster`) and poster validation (`validate`). `poster` writes SVG/HTML/PNG plus a manifest under a project-relative output directory, default `.quallens/dsh/assets`. Capture-first: call `quallens_device` `capture` and pass its files as `shots`; do not ask the user for screenshots.
- `quallens_device` — device/emulator listing, `capture` for project-relative screenshots (first screen plus one per label), `crash_analyze` for a project faultlog, plus `emulator_start`, `emulator_stop`, `logs`, and `crash_collect` (default last 10 minutes, PID-scoped hilog).
- `quallens_heavy` — local heavy analysis: `status`, `heap`, `compare`, `native`, `hilog`, `rawheap`, `native_stacks`, `symbolize`, `match_so`.
- `quallens_check` — official DevEco CLI Code Linter / ArkTS check (`official`) and API compatibility locations (`compat`).

## Tool cards

The bundle also ships a browser half (`./client`, `dsh.client` with `platform: web`). It registers a compact card for every `quallens_*` tool under the `tool.call.toolview` slot: status pill, counts, top findings, gaps, artifact links, plus design-review colours and issue groups, asset variants and validation, and device terminal status and log lines. The card reads the bounded `presentationMeta` payload persisted with each result; results without that payload fall back to the rendered text.

## Right sidebar panel

The same browser half registers a `QualLens` right-sidebar tab (`sidebarRightTabs` kind `quallens.dashboard`, body key `@quallens/dsh-plugin/panel`), reachable from the QualLens card on the right Sidebar's start page. The tab type is registered only while the current Session's workspace is a HarmonyOS project: the client asks the host's `GET /api/quallens/context` for the workspace root, and a plain Node folder — or `~` — gets no card and no tab at all. Switching Sessions or Workspaces re-runs that check, so the surface follows the folder instead of appearing everywhere. The panel has a header with the dispatch receipt, a six-tab strip, and one pane per tab:

| Tab | Contents |
|---|---|
| Overview | Status pill and high/medium/low counts from the latest diagnose/scan/status, coverage and gaps, a next step derived from those facts, buttons for scan/diagnose/official check/project status/governance, and recent artifacts |
| UI design | Requirement, scope, devices, colour mode, style and accent; the result shows device frames, the page list, assumptions and design-system checks, with preview, explanation, Markdown export and a revise field |
| Design | Review summary, page and component counts, semantic swatches, issue groups, review dimensions; page and device filters; review again, generate a design brief, open the report |
| Assets | Title/subtitle/CTA/theme/devices/locale/device/page labels/output form; capture-and-generate, manual screenshots behind an advanced toggle, validate; variants and validation results |
| Device | Device and emulator listing, start/stop, log capture, crash analysis and crash collection forms; terminal status, hilog line/app-match counts, time window and gaps |
| AppGallery | Latest precheck's high-risk, manual and material-gap counts; capture-and-precheck when screenshots are empty, run precheck, view rules |

Every colour, radius, type step, hairline, focus ring and scrollbar reads DSH's own tokens (`--dsw-alias-*`, `--dsw-radius-*`, `--dsh-content-font-size`, `--dsh-font-family-*`, `--dsh-hairline-width`, `--dsw-focus-ring-*`, `--dsh-scrollbar-*`), so the panel and cards follow the light, dark and system palettes and the user's font size exactly as the host's own surfaces do.

The panel never runs QualLens itself: every button hands one instruction to the current session's model, which then calls the matching `quallens_*` tool. An instruction carries only the fields its action reads — `action="list"` does not drag log-tuning arguments along. The model host, the approval gate and the TTY gate therefore stay exactly where they were, and the panel cannot bypass a `requiresApproval` result. When the session controller is unavailable the instruction is copied to the clipboard instead, and the header says why.

Panel data comes from two places that agree because both project the same file. Tool cards record their bounded payload in a module-level per-session store as they settle, so a card that scrolls away or a panel opened later still sees it; on first open the panel also asks the host for `GET /api/quallens/results`, which re-projects `<project>/.quallens/dsh/results/*.json` with the same `cardMeta` the cards use, so a restart or a new Session still shows last night's reports. With no results each section shows an empty state next to its runnable buttons.

Report preview is graded by what the artifact is. A design or release report is HTML and a poster is a PNG or SVG, and the file preview renders neither as written; the host serves the workspace's `.quallens/` over its loopback origin (`GET /api/quallens/report`), so those open in a Browser tab and the Assets tab draws its first three posters as thumbnails. Markdown, JSON, logs and directories keep the file preview. That route is GET-only, answers the loopback or registered host, serves nothing outside `.quallens/`, and accepts the cross-site loads a report page makes from the app origin.

The Overview tab compares the newest result of the tool that feeds it with the result it replaced — the session store keeps the previous card — and shows the deltas plus how many findings appeared or disappeared. When the result carries findings, the same tab offers **Preview fix** (the model shows a minimal diff and stops) and **Apply and re-check** (the model applies the safe-local changes and reruns the official check). Both only compose an instruction, so every write still passes DSH's own approval.

A fresh install is discoverable without opening the guide: `/quallens` lists the panel and six one-shot runs (seven rows total), and a dismissible strip above the composer names the panel once per workspace root.

`quallens_ui_design` is the design capability: the model names pages, sections and items, and the project's own design system (`packages/core/src/ui-design`) renders a preview HTML, an explanation document, a spec JSON and a Markdown export under `.quallens/artifacts/ui-design/<designId>/`. Model text never becomes markup, and a thin requirement is answered with the missing fields and a fill-in template instead of a blank page. Revisions pass the previous `designId` as `parentDesignId`, so one design grows version by version.

Every tool card now leads with a conclusion line and two or three metric tiles ("已生成第 1 版 · 2 页 · 2 个设备", "发现 20 个问题，3 个高优先级", "还有 1 项没覆盖，结论要打折"); the findings, gaps, extras and artifacts sit behind a **详情** toggle. A capability that produces something says what it produced; only the checking capabilities talk about problems. Free conversation stays plain text — cards are for tool results only.

The `quallens-harmonyos` skill routes by what the user said, not by tool name: 「整体体检」「扫一下代码」「跑一下 lint」「帮我设计一个页面」「能不能上架」「抓一下日志」 each map to one tool, and an ambiguous request is answered with one question and two or three options rather than a tool list.

## Languages

Card and panel copy lives in the `quallens` namespace of the DSH client locale service, with `zh` and `en` dictionaries registered together. Switching **Settings → General → Language** re-renders both surfaces immediately with no restart, and the instructions the buttons send follow the active language too. Tool-result bodies (coverage dimension names, summaries) are produced by the QualLens CLI or the model and are not translated with the interface.

Read-only tools may write bounded QualLens result JSON under `.quallens/dsh/results/` when the DSH `ctx.fs` capability is available. Only `quallens_assets` (`poster`) and `quallens_appgallery` (`output`) write user-visible files, and only to a project-relative directory. No tool modifies ArkTS/ArkUI source.

## Device approval

`capture`, `emulator_start`, `emulator_stop`, `logs`, and `crash_collect` mutate or capture device state, so they run in two gates:

1. DSH asks through `ctx.approval`; only `allowed-once` continues. Denial returns `requiresApproval` and nothing runs.
2. The CLI is spawned in a real PTY (`ctx.subprocess.spawnTerminal`) because QualLens still requires a genuine TTY. The plugin reads the CLI's `请求 ID：<uuid>` prompt and writes `approve <uuid>` only after the DSH grant.

`list`, `emulator_list`, and `crash_analyze` stay read-only and use the ordinary shell path. If a deployment lacks `ctx.subprocess` or `ctx.approval`, device mutations fail closed with `requiresApproval`.

## Official check sandbox

`quallens_check` runs the DevEco Code Linter, whose helper process is blocked by the DSH file sandbox (`spawn EPERM`). The tool therefore runs that one command outside the file sandbox and redirects `HOME` to `<project>/.quallens/dsh/home`, so its only writes stay inside the project. All other tools keep the session sandbox policy.

## Fix preview

`quallens_scan` findings now carry `fixCapability` (`safe-local` or `manual`) and a compact `fixPlan` (`file`, `edits`, `preview`). Applying a fix still belongs to the CLI TTY flow.

## Configuration

The bundle row `quallens` accepts:

| Field | Default | Meaning |
|---|---|---|
| `cliPath` | empty | Empty uses the bundled runtime; otherwise an absolute script/executable or PATH command. |
| `projectRoot` | empty | Empty resolves the nearest HarmonyOS project from the session cwd. |
| `timeoutMs` | `600000` | Per-call CLI timeout. |
| `maxFindings` | `20` | Maximum findings returned to the model (1–50). |
| `maxArtifactBytes` | `8388608` | Maximum normalized result artifact size. |
| `checkEnvironment` | `false` | Also run `quallens environment check` in status. |

## Boundaries

- `completed` means the QualLens task ran, not that the project is clean or approved.
- `incomplete` preserves missing parser/SDK/evidence gaps.
- Static findings, AI candidates, manual items, and material gaps are distinct.
- Heavy outputs are copies under `.quallens/analysis/...`; the preview is not the full report.
- Official lint diagnostics are not proof that runtime behavior is correct.
- Design review does not replace real-device rendering, screen-reader testing, contrast measurement, font scaling, or RTL checks.
- AppGallery precheck `completed` does not mean Huawei approved the app.
- Source-writing commands (`fix apply`, `init --apply`, `build/sync --apply`, configuration mutation), QualLens model loops (`quallens agent`, `appgallery --ai`), and unrelated write commands remain outside the tool surface; run them yourself in a terminal with the QualLens TTY approval.
