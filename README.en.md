# QualLens

QualLens (质镜) is a local-first quality toolchain for HarmonyOS ArkUI development. It provides a DevEco Studio workbench, a CLI, a Hvigor quality plugin, and an in-app Debug Kit HAR.

Version: **0.1.0**. Static scanning, crash fact extraction, and knowledge search work without a model.

## Capabilities

| Capability | Scope |
|---|---|
| ArkUI static scan | 5 dimensions and 35 rules using real ETS AST and SDK declarations |
| Component docs and examples | HTML, Markdown, JSON, static site, and real compilation status |
| Debug Kit | Environments, `hot/restart/next-launch` flags, Mock rules, logs, performance, memory, Web, component inspection, issue package |
| Crash analysis | JS/Native/Freeze facts, deterministic candidates, optional model review, eight-field reproduction report |
| Deep analysis | SourceMap, Freeze wait chain, FD, Heap, hitrace frame analysis |
| Quality governance | Impact, tests, privacy, size, dependencies, accessibility, resource lifecycle, power |
| Knowledge | Hashed offline references and 141 fault rules |
| Task contract | Shared `TaskSpec` and `TaskReport` across IDE, CLI, and diagnostics |

## Quick start

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm check
pnpm test
pnpm test:all
```

The checks above run without DevEco Studio or a device. Static scanning, component example compilation, host UI tests, and the Debug Kit demo require DevEco Studio 261, the HarmonyOS SDK, and a device or emulator.

## CLI

```sh
npm install --global --ignore-scripts ./dist/quallens-0.1.0/quallens-cli-0.1.0.tgz
quallens --version
quallens docs search "ArkUI state management"
quallens scan --project "/path/to/harmony-project"
```

Scanning requires DevEco CLI and a HarmonyOS SDK. Without them, QualLens returns an incomplete result instead of fabricating findings.

## Documentation

- [Chinese README](README.md)
- [Architecture](docs/architecture.md)
- [Design principles](docs/design.md)
- [Quick start for reviewers](docs/quickstart.md)
- [User guides](docs/user/README.md)
- [Acceptance report](QualLens验收报告.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Privacy](PRIVACY.md)

## Known limitations

- Non-author independent review and real development exposure are not complete.
- HarmonyOS 6.0.0 (API20) runtime evidence is not complete.
- Power attribution, FD allocation stacks, and service-card rendering remain incomplete.
- The bundled knowledge corpus has not confirmed redistribution permission for every source.
- The self-built frozen set is not a substitute for official independent evaluation.

These limitations are not acceptance claims.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
