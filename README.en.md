# QualLens

![version](https://img.shields.io/badge/version-0.2.0-2f6feb)
![license](https://img.shields.io/badge/license-Apache--2.0-2f6feb)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-lightgrey)
![node](https://img.shields.io/badge/node-%E2%89%A5%2022-3c873a)

A local-first quality toolchain for HarmonyOS ArkUI development. It keeps "find the problem, locate it, check the evidence, plan the verification" in one chain across coding, build, and in-app debugging.

Three products ship independently: a **DevEco Studio workbench**, the **`quallens` CLI**, and an in-app **Debug Kit HAR**. An optional **DeepSeek Harness plugin** is also available. Static scanning, fault fact extraction, and knowledge search **work without a model**.

[User guides](docs/user/README.md) · [Quick start](docs/quickstart.md) · [Design principles](docs/design.md) · [Architecture](docs/architecture.md) · [中文](README.md)

> This page mirrors the Chinese README. If they diverge, the Chinese version is authoritative.

![QualLens workbench home](docs/evidence/host/light-1.0-460-home.png)

*Screenshot: the QualLens workbench inside DevEco Studio 261 (0.2.0).*

## What it is for

DevEco Studio is strong at single-point debugging, yet quality problems cross phases: state-granularity issues invisible while writing code, package and dependency risks that surface at build time, crashes that will not reproduce during integration, and design or submission gaps found only before release.

QualLens adds that continuity instead of replacing the IDE:

| Phase | Entry point | What you get |
|---|---|---|
| Before coding | Workbench checks, CLI `scan`, Hvigor tasks | Locations, rule rationale, and manual remediation guidance |
| Commit and build | Hvigor quality tasks, SARIF/JUnit, ReleaseGuard | Deterministic results and gates that fit CI |
| In-app | Debug Kit HAR | Flags, Mock, network, logs, component tree, and runtime evidence |

## The three products

| Product | When to use it | Entry point |
|---|---|---|
| IDE plugin | Check, diagnose, read docs, review design, and pre-check AppGallery inside DevEco Studio | **QualLens** tool window |
| CLI | Terminals, scripts, CI, and external agents | `quallens` |
| Debug Kit HAR | Real requests, logs, and performance while the app runs | Initialized in debug builds |
| DSH plugin (optional) | Structured tools and skills inside DeepSeek Harness | Install the TGZ from the plugin page |

## Quick start

The CLI requires Node.js 22+. From the release directory:

```sh
npm install --global --ignore-scripts ./quallens-cli-0.2.0.tgz
quallens environment check
quallens scan --project "/path/to/harmony-project"
```

The IDE plugin targets DevEco Studio 261.\*: open **Settings → Plugins → Install Plugin from Disk**, select `quallens-deveco-plugin-0.2.0.zip`, restart, then open a HarmonyOS project to find the **QualLens** workbench. Start with **Set up environment** on the home page.

Debug Kit is added to a consumer project's debug build and removed from production builds at build time. Verify the release files before installing:

```sh
shasum -a 256 -c SHA256SUMS
```

## Capabilities

| Capability | What you can do |
|---|---|
| Code checks | Check the current file, product, or change set across 12 static dimensions, with locations, rationale, and remediation guidance |
| Fault analysis | Import a faultlog or problem package to get log facts, rule candidates, and evidence gaps; missing evidence returns `incomplete` |
| Deep analysis | SourceMap resolution, Freeze wait chains, FD, Heap clustering and version comparison, hitrace frame timings |
| Component docs | Generate HTML, Markdown, JSON, and a multi-page static site; public examples are verified by real compilation |
| Design review and UI design | `/design-preview` reviews the current project; `/design` generates multi-device, multi-page HTML previews and specification documents |
| AppGallery pre-check | Scan code, configuration, resources, and the HAP along the dependency chain; separate definite issues, candidates, manual checks, and material gaps |
| Release assets | Capture screenshots on a device or emulator, then generate device posters with SVG/HTML/PNG, layout validation, and an upload checklist |
| Quality governance | 14 read-only analyses: impact, tests, privacy, size, dependencies, accessibility, lifecycle, power, release config, multi-device, app config, state migration, architecture, and web security |
| In-app debugging | Debug Kit panel: environments and flags, Mock, network, logs, storage, ArkWeb, component tree, performance, and memory |
| For agents | Stable JSON from the CLI; the IDE, CLI, and diagnostics share `TaskSpec` / `TaskReport` |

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
| CLI | Node.js 22+; macOS, Linux, Windows (Windows hardware validation pending) |
| Debug Kit | HarmonyOS 6.0.0 (API20) or later; API26 toolchain recommended |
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
| [Release notes](docs/legal/RELEASE-NOTES.md) · [Changelog](CHANGELOG.md) | Version contents and known limitations |
| [Performance and stability](docs/performance.md) | Benchmark protocol and measurements |

## Known limitations

- Independent human evaluation by non-authors is not complete; the capability matrix stays `incomplete`.
- HarmonyOS 6.0.0 (API20) runtime evidence is still missing; current devices and emulators run API26.
- Windows code paths are implemented but lack hardware validation.
- Attributable power readings and FD allocation stacks are not available yet.
- Design review, UI previews, and poster previews are not evidence of device acceptance, screen-reader support, contrast, or store approval.

See the [capability matrix](docs/acceptance/STATUS.md) for full status and evidence scope.

## Contributing

File bugs with a minimal reproduction; add positive and negative examples, applicable versions, and missing-evidence cases with new rules. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and the [code of conduct](CODE_OF_CONDUCT.md). Report security issues privately via [SECURITY.md](SECURITY.md); privacy and data handling are covered by [PRIVACY.md](PRIVACY.md) and the [data processing statement](docs/legal/DATA-PROCESSING.md).

## License

[Apache-2.0](LICENSE). License boundaries for third-party dependencies, knowledge corpora, and heavy tools are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
