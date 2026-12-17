# QualLens

![version](https://img.shields.io/badge/version-0.8.0-2f6feb)
![license](https://img.shields.io/badge/license-Apache--2.0-2f6feb)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![node](https://img.shields.io/badge/node-%E2%89%A5%2022-3c873a)

A local-first quality toolchain for HarmonyOS ArkUI development. It keeps "find the problem, locate it, check the evidence, plan the verification" in one chain across coding, build, and in-app debugging.

Three products ship independently: a **DevEco Studio workbench**, the **`quallens` CLI**, and an in-app **Debug Kit HAR**. An optional **DeepSeek Harness plugin** is also available. Static scanning, fault fact extraction, and knowledge search **work without a model**.

[User guides](docs/user/README.md) · [Quick start](docs/quickstart.md) · [Design principles](docs/design.md) · [Architecture](docs/architecture.md) · [中文](README.md)

The source version is 0.8.0. See the [release notes](docs/releases/0.8.0.md) and [verification status](docs/acceptance/0.8.0.md).

> This page mirrors the Chinese README. If they diverge, the Chinese version is authoritative.

## What it is for

DevEco Studio is strong at single-point debugging, yet quality problems cross phases: state-granularity issues invisible while writing code, package and dependency risks that surface at build time, crashes that will not reproduce during integration, and design or submission gaps found only before release.

QualLens adds that continuity instead of replacing the IDE:

| Phase | Entry point | What you get |
|---|---|---|
| Before coding | Workbench checks, CLI `scan`, Hvigor tasks | Locations, rule rationale, and manual remediation guidance |
| Commit and build | Hvigor quality tasks, SARIF/JUnit, ReleaseGuard | Deterministic results and gates that fit CI |
| In-app | Debug Kit HAR | Flags, Mock, network, logs, component tree, and runtime evidence |

## The four products

| Product | When to use it | Entry point |
|---|---|---|
| IDE plugin | Check, diagnose, read docs, review design, and pre-check AppGallery inside DevEco Studio | **QualLens** tool window |
| CLI | Terminals, scripts, CI, and external agents | `quallens` |
| Debug Kit HAR | Real requests, logs, and performance while the app runs | Initialized in debug builds |
| DSH plugin | Structured tools and skills inside DeepSeek Harness | Install the TGZ from the plugin page |

## Install

Download published packages and checksums from [AtomGit Releases](https://atomgit.com/qq_44924880/ohmate-arkui-quality/releases). Verify the downloaded files first:

```sh
shasum -a 256 quallens-deveco-plugin-0.8.0.zip quallens-cli-0.8.0.tgz \
  quallens-debug-kit-0.8.0.har quallens-dsh-plugin-0.8.0.tgz
```

### IDE plugin

1. In DevEco Studio, open **Settings → Plugins → Install Plugin from Disk**.
2. Select `quallens-deveco-plugin-0.8.0.zip` and restart DevEco Studio.
3. Open a HarmonyOS project and find the **QualLens** tool window on the right or at the bottom.

Once the plugin is approved and listed, you can also install it from **Settings → Plugins → Marketplace**; if it is not searchable yet, use the local ZIP. See the [IDE plugin guide](docs/user/ide-plugin.md).

### CLI

```sh
npm install --global --ignore-scripts ./quallens-cli-0.8.0.tgz
quallens --version
```

When the package is available on npm, `npm install --global --ignore-scripts @quallens/cli` also works. See the [CLI guide](docs/user/cli.md).

### Debug Kit HAR

Declare the dependency in the consuming module's `oh-package.json5`, then install:

```json5
{
  "dependencies": {
    "@quallens/debug-kit": "^0.8.0"
  }
}
```

```sh
ohpm install
```

If `ohpm info @quallens/debug-kit@0.8.0` cannot find the registry version, download `quallens-debug-kit-0.8.0.har` from the release page, place it in the project (for example `entry/libs/`), switch the dependency to `"@quallens/debug-kit": "file:./libs/quallens-debug-kit-0.8.0.har"`, and run `ohpm install` again. Debug Kit is for debug builds only; see the [Debug Kit HAR guide](docs/user/debug-kit-har.md) for initialization.

### DeepSeek Harness plugin

In DSH Desktop, **Plugins → Add plugin** accepts the package name `@quallens/dsh-plugin` once the npm version is available. You can also install the release TGZ directly:

```sh
dsh plugin --profile desktop add ./quallens-dsh-plugin-0.8.0.tgz
```

To browse by keyword, add `https://atomgit.com/qq_44924880/ohmate-arkui-quality/raw/master/docs/dsh-market-index.json` under **Plugins → Discover → Index sources**. See the [DSH plugin guide](docs/user/dsh-plugin.md).

## Quick start

The CLI requires Node.js 22+; see [Install](#install). After installation, run:

```sh
quallens environment check
quallens scan --project "/path/to/harmony-project" --archive
quallens report compare "<run-id>" --project "/path/to/harmony-project"
```

Install steps for the IDE plugin, Debug Kit, and DSH plugin are in [Install](#install). Debug Kit is initialized in debug builds only and removed from production builds at build time.

## Capabilities

| Capability | What you can do |
|---|---|
| Code checks | Check the current file, product, or change set across 13 static dimensions, including resource lifecycle leak leads, with locations, rationale, and remediation guidance; `--official` merges official lint/arkts, `--codescanner` merges official CodeScanner, and `--compat-target` adds API compatibility |
| Symbol navigation | Query definitions, references, implementations, call chains and workspace symbols through the official `serve mcp`; findings jump to source, and a project that is not ready is reported as incomplete |
| Fault analysis | Import a faultlog or problem package to get log facts, rule candidates, and evidence gaps; missing evidence returns `incomplete` |
| Deep analysis | SourceMap resolution, Freeze wait chains and EventHandler tasks, FD, Heap clustering and version comparison, hitrace frame timings, Native memory PSS/DMA/GPU distribution and version comparison |
| Component docs | Generate HTML, Markdown, JSON, and a multi-page static site; public examples are verified by real compilation |
| Design review and UI design | `/design-preview` reviews the current project; `/design` generates multi-device, multi-page HTML previews and specification documents |
| Functional verification | Run a natural-language plan on a device or emulator and separate passed, failed, unsupported, and insufficient evidence; `--network`/`--location` set the environment first and restore it afterwards |
| Official test services | Pass through DevEco Testing (memory leak, stability, performance, UX, AppGallery pre-check) and return the task id and report directory; exit code 0 is never treated as a pass |
| Device environment | Capture light and dark series in one run, reset the app first, simulate weak networks and locations, create emulators, and list displays |
| AppGallery pre-check | Scan code, configuration, resources, and the HAP along the dependency chain; separate definite issues, candidates, manual checks, and material gaps |
| Release assets | Capture screenshots on a device or emulator, then generate device posters with SVG/HTML/PNG, layout validation, and an upload checklist |
| Quality governance | 14 read-only analyses: impact, tests, privacy, size, dependencies, accessibility, lifecycle, power, release config, multi-device, app config, state migration, architecture, and web security |
| In-app debugging | Debug Kit panel: environments and flags, Mock, network, logs, storage, ArkWeb, component tree, performance, and memory |
| For agents | Stable JSON from the CLI; the IDE, CLI, and diagnostics share `TaskSpec` / `TaskReport`; `quallens serve mcp` exposes read-only tools to Claude Code, Cursor, Codex, and other agents |

## How it works

- **Local-first**: scanning, rule matching, fault fact extraction, and knowledge search run locally by default. No built-in telemetry, no default upload of source or logs.
- **Evidence-first**: reports separate observed facts, rule candidates, references, and model opinions. Missing evidence yields `incomplete`; "nothing found" is never rewritten as "nothing wrong".
- **Deterministic-first**: static rules, log facts, and governance results come from deterministic code. Models may explain and suggest within existing candidates and evidence.
- **One task contract**: the same result is consumable by the IDE, CLI, Hvigor, and external agents.
- **Bounded resources**: scans, logs, Heap, Trace, knowledge reads, and model context all have limits; truncation is marked incomplete.
- **Minimal edit**: diagnosis and manual guidance by default. `safe-local` fixes touch only the current file, support preview and undo, and rerun checks afterwards.

Static risks, Heap growth, and frame timings cannot prove a business root cause on their own. Automated edits are limited to `safe-local` Quick Fixes for deterministic rules; cross-file fixes, semantic diff, and state-management migration are not provided.

## Requirements

| Item | Requirement |
|---|---|
| IDE plugin | DevEco Studio 261.\* |
| CLI | Node.js 22+; macOS, Linux, Windows (Windows logic checks passed; native validation pending) |
| Debug Kit | HarmonyOS 6.0.0 (API20) or later; API26 toolchain recommended. See [release verification](docs/acceptance/0.8.0.md). |
| Device features | A device or emulator; missing dependencies produce incomplete results, never invented findings |
| Model | Optional; scanning, search, and fault fact analysis need no model |

## Documentation

| Document | Contents |
|---|---|
| [Documentation index](docs/README.md) | Entry point for every document |
| [Why QualLens](docs/why-quallens.md) · [FAQ](docs/faq.md) | Positioning against built-in checks and CI tools, plus common questions |
| [User guides](docs/user/README.md) | IDE plugin, CLI, Debug Kit, DSH plugin, AppGallery material, and Windows compatibility |
| [Troubleshooting](docs/troubleshooting.md) | Route errors, `incomplete` results, approvals, and build blocks to the right guide |
| [Quick start](docs/quickstart.md) | A 10-minute review path that needs no device |
| [Fact snapshot](docs/_generated/facts.md) | Single source for version, dimensions, rules, governance, and knowledge volume |
| [Compatibility](docs/compatibility.md) · [Glossary](docs/glossary.md) | Supported environments and shared terminology |
| [Design principles](docs/design.md) · [Architecture](docs/architecture.md) | Trade-offs, boundaries, module duties, and data flow |
| [Capability matrix](docs/acceptance/STATUS.md) | Logic, host, device, and independent evaluation status per capability |
| [Roadmap](docs/roadmap.md) | Direction, work in progress, and explicit non-goals |
| [Release notes](docs/legal/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) | Version contents and changes |
| [Performance and stability](docs/performance.md) | Benchmark protocol and measurements |

## Contributing

File bugs or suggestions through [Issues](https://atomgit.com/qq_44924880/ohmate-arkui-quality/issues) using the "缺陷报告" or "功能建议" template; blank issues are disabled and the templates require version, affected entry, reproduction steps, and redacted evidence. File bugs with a minimal reproduction; add positive and negative examples, applicable versions, and missing-evidence cases with new rules. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and the [code of conduct](CODE_OF_CONDUCT.md). Report security issues privately via [SECURITY.md](SECURITY.md); privacy and data handling are covered by [PRIVACY.md](PRIVACY.md) and the [data processing statement](docs/legal/DATA-PROCESSING.md).

## License

[Apache-2.0](LICENSE). License boundaries for third-party dependencies, knowledge corpora, and heavy tools are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
