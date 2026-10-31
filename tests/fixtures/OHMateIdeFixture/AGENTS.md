# OHMateIdeFixture Agent Instructions

## Project Identity

- App name: `OHMateIdeFixture`
- Bundle name: `io.ohmate.ide.fixture`
- Application model: Stage
- API level: `26`
- SDK version: `26.0.0`
- Model version: `26.0.0`
- API source: `sdk_pkg`
- Project root markers: `build-profile.json5`, `oh-package.json5`, `hvigorfile.ts`, `AppScope/app.json5`
- Initial module: `entry`
- Module markers: `entry/build-profile.json5`, `entry/oh-package.json5`, `entry/hvigorfile.ts`, `entry/src/main/module.json5`

## Fixture Purpose

- 本工程用于 OHMate IDE 的真实宿主和 Hvigor 接入验收，不作为面向用户的正式应用。
- `EntryAbility` 加载 `pages/Index`，`main_pages.json` 声明同一路径；单 Entry HAP，default product/target，phone。
- `Index.ets` 使用 V2 与标准 Column/Text；连续重复 width 为安全修复正例，后一 Text 为反例。
- `components/QualityCard.ets` 的公开 V2 参数/事件和 `utils/QualityMath.ets` 的函数/公开方法用于文档与真实示例编译。验证页仅生成在临时副本，不改变正式 pages 入口。
- 不新增网络、账号、权限、存储或 HDS 依赖。API 26 仅是本机 fixture；不能代表 API 20 兼容通过。

## Required Development Baseline

- Use HarmonyOS Stage model and preserve the generated project structure unless an approved architecture change requires otherwise.
- New ArkTS UI uses state management V2. Do not introduce V1 decorators.
- Prefer documented HDS capabilities, then system preset components, then standard ArkUI components.
- Verify API signatures, versions, devices, permissions and system capabilities against the current SDK and matching HarmonyOS skills.
- Do not add dependencies, modules, permissions, routes or compatibility layers without a real requirement and verification plan.

## Project Facts To Maintain

- Keep this file synchronized with the actual products, modules, package types, public entry points and dependency directions.
- Record target devices, window forms, orientation, regions, network/account prerequisites and real-device requirements when they become known.
- Record the launch Ability, first page, navigation mode, external entry points, state/data/storage choices and permission inventory when implemented.
- Record project-specific HDS fallback decisions, accessibility/localization scope, performance budgets and release constraints when established.
- Record exact validated lint, build, test, run, UI and log commands when the project introduces custom products, modules or targets.

## Change Synchronization

- Review this `AGENTS.md` for every APP or module change.
- Update it in the same change whenever architecture, API baseline, devices, modules, dependencies, commands, routes, state/data design, permissions, public contracts, performance budgets, validation matrix or known constraints change.
- If a change does not alter durable project facts, do not add timestamps or task logs; report that this file was reviewed and required no update.
- Never store passwords, tokens, certificates, private keys, real accounts, device identifiers or transient command output here.

## Verification

- Before editing, run the HarmonyOS project preflight through `harmonyos-deveco-cli`.
- After changes, run affected-path lint, affected module build and the tests required by the change risk.
- UI and user-flow changes require application run, UI/layout evidence and error-log checks on an appropriate emulator or authorized device.
- Build success alone does not prove tests, UI, functionality, performance or real-device behavior.
- Mark unavailable checks as unverified and document the remaining risk.
