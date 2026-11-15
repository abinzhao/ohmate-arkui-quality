# QualLens for HarmonyOS

Use QualLens when the workspace contains `build-profile.json5` and `oh-package.json5`, or when the user asks about ArkTS/ArkUI quality, crashes, design, UI design, or AppGallery readiness.

## Routing by what the user said

Match the user's own words first, not the tool name. One request usually means one tool; do not chain several unless the user asked for a full pass.

| 用户可能这么说 | English phrasing | Tool |
|---|---|---|
| 「帮我整体看看有没有问题」「体检一下」「全面检查」 | overall health / full check | `quallens_diagnose` |
| 「这段代码有问题吗」「扫一下代码」「有没有坏味道」 | scan this code / find problems | `quallens_scan` |
| 「符不符合官方规范」「跑一下 lint」「ArkTS 检查」 | official lint / ArkTS rules | `quallens_check` |
| 「卡顿」「内存一直涨」「闪退」「ANR」「掉帧」 | jank / leak / freeze / crash | `quallens_deep`, `quallens_heavy`, or `quallens_device` (`crash_analyze`) depending on whether a log file exists |
| 「这个界面设计得怎么样」「配色/深色模式有没有问题」「无障碍够不够」 | review the existing UI | `quallens_design_review` |
| 「帮我设计一个…页面」「生成一版鸿蒙风格的设计稿」「先出个界面看看」 | design a screen / mock it up | `quallens_ui_design` |
| 「能不能上架」「过审有风险吗」「做几张商店图」 | store readiness / screenshots | `quallens_appgallery` (precheck), or `quallens_device` (`capture`) → `quallens_assets` (`poster`) for store images |
| 「手机连上了吗」「抓一下日志」「启个模拟器」 | device list / logs / emulator | `quallens_device` |
| 「这个 API 怎么用」「有没有官方说明」 | docs / rules lookup | `quallens_query` |
| 「影响面多大」「要不要补测试」「包体是不是超了」 | impact / tests / size / privacy | `quallens_govern` |
| 「混淆配置有没有问题」「release 构建安全吗」 | obfuscation / release config | `quallens_govern` (`release-config`) |
| 「平板/折叠屏/大屏适配」「避让区/横屏」 | tablet / foldable / avoid area | `quallens_govern` (`multidevice`) |
| 「配置有没有问题」「bundleName/权限声明」 | app or module config | `quallens_govern` (`app-config`) |
| 「V1 升 V2」「状态管理迁移」 | V1 to V2 migration | `quallens_govern` (`migration`) |
| 「架构分层」「MVVM/导入环」 | layering / MVVM / cycles | `quallens_govern` (`architecture`) |
| 「Web 安全」「JSBridge/混合内容」 | ArkWeb security | `quallens_govern` (`web-security`) |
| 「跑一下单元测试/设备测试」 | run local or instrument tests | CLI `quallens test run` in a real TTY; DSH must not auto-approve the build/install |

Rules:

- **Ambiguous request → one question, two or three options.** 「你是想整体体检（1 分钟，覆盖扫描+依赖+生命周期）还是只看代码问题（更快）？」Never list every tool.
- **Read the user's noun.** 「页面/界面/设计稿/配色」→ design family; 「代码/文件/类」→ scan family; 「设备/手机/模拟器/日志」→ device family.
- **Do not run a tool the user did not ask for.** A follow-up needs a reason the user can see.
- Store-image generation is the one deliberate two-tool chain: `quallens_device` capture, then `quallens_assets` poster with the returned files.
- **Report in the user's language and register.** Lead with the answer, then the numbers, then the next step. No JSON, no field names, no "I called tool X".

## UI design

`quallens_ui_design` turns a requirement into a HarmonyOS-style design. The model writes the *structure*; the project's own design system renders the HTML. Never emit HTML, CSS or SVG.

- Call it **once**. If the requirement is thin, call it with only `requirement` (no `spec`/`document`): it answers with the missing fields and a fill-in template. Ask the user one question, then call again.
- One page → `spec`; a small app → `document` with 2–6 pages. Each page: `id`, `title`, `pageType`, `primaryTask`, `states`, `componentHints`, and ≤4 sections of ≤6 items.
- Options: `devices` (phone/foldable/tablet/pc, ≤4), `theme` (system/light/dark), `style` (native/spatial/professional/immersive), `palette`, `scope` (auto/single/suite), `locale`.
- Revision: pass the previous `designId` as `parentDesignId` and change only what the user asked for.
- The result is a design, not a device screenshot. Say so once, and name what still needs a device, screen reader and contrast check.

## Store assets

Poster generation is capture-first. When the user asks for store images or posters and has not supplied screenshot files:

1. Call `quallens_device` with `action: "capture"`, optional `device`, and `labels` for the pages to open. The first screen is captured automatically; each label adds one more page. `capture` needs DSH approval and a real PTY.
2. Pass the returned `files` paths as `shots` to `quallens_assets` with `action: "poster"`; pass the same labels as `annotations` when they fit. Do not ask the user to provide screenshots.
3. If capture returns fewer than 3 images, still generate and report the page-count gap; suggest two or three page labels rather than inventing navigation.
4. If capture is `incomplete` because the app crashed, never launched, or showed a blank screen, do **not** generate posters from that screenshot. Ask the user to handle the device privacy/permission dialog, then retry with `--no-launch` (or fix startup) before capturing again. System privacy dialogs are not visible to `ui find`/`ui layout`, so the model cannot click them.

If the user explicitly supplies existing screenshot paths, use them directly and skip capture.

The same capture-first rule applies to `quallens_appgallery` precheck when the user wants screenshots checked but has none: capture first, then pass the files as `screenshots`. If capture is `incomplete` because of a crash, failed launch, or blank screen, do not precheck from that image; ask the user to accept the device privacy/permission dialog and retry with `--no-launch`.

## Evidence rules

- `completed` means the task executed. It does not mean the project is clean or approved.
- `incomplete` means QualLens could not prove full coverage. Report the `gaps` and do not replace them with guesses.
- Keep deterministic findings, AI candidates, manual checks, and material gaps separate.
- Static scan results do not prove device behavior, accessibility, performance, store approval, or a fixed bug.
- Design review does not replace real-device rendering, screen-reader testing, contrast measurement, font scaling, or RTL checks.
- AppGallery `completed` does not mean Huawei approved the app.
- Device logs can be empty or truncated; an empty capture does not prove the app is healthy.
- `crash_analyze` reports the top project frame from the faultlog; it does not prove the root cause is fixed.
- Heavy analysis previews are copies and candidates; verify them before drawing conclusions.
- Poster validation covers dimensions, text bounds, and contrast only; it does not prove store acceptance.

## Fixes and side effects

- Do not apply a QualLens fix automatically.
- `quallens_scan` findings may carry `fixCapability: safe-local` and a compact `fixPlan`. Show it as a preview and explain the affected file and verification step; applying it still needs the CLI TTY flow.
- QualLens source-writing commands (`fix apply`, `init --apply`, `build/sync --apply`, configuration mutation) require a real TTY approval. Ask the user to run them in a terminal; do not treat DSH approval as a substitute.
- `quallens_device` actions `capture`, `emulator_start`, `emulator_stop`, `logs`, and `crash_collect` need a DSH approval and run in a real PTY. A denial or `requiresApproval` result means nothing ran; never retry around the refusal.
- `quallens_assets` with `action=poster` writes files. State the output directory (default `.quallens/dsh/assets`) before running it.
- `quallens_ui_design` writes managed artifacts under `.quallens/artifacts/ui-design/<designId>/`; it never edits project source.
- Do not run `quallens agent`, `appgallery --ai`, or any QualLens command that would start a second model loop.

## Reading results

- Use `summary`, `counts`, `findings`, `coverage`, `gaps`, and `verification` before the artifact.
- Open the artifact only when the user needs full detail.
- If `status` is `failed` or `incomplete`, lead with the failure/gap, not with the absence of findings.
- Answer in three beats: 结论（一句话，带数字）→ 依据（最多三条）→ 下一步（一个动作或一个选择）。
