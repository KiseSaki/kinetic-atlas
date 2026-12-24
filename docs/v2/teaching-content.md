# 教学内容维护

[百项优先清单](teaching-priority.json)是 B34a–e 的固定工作清单。每包 20 个唯一动作 ID，按 `pack` 取项，不随教学补写重新分包。

## 来源与复核

| 文件或字段 | 用途 |
| --- | --- |
| `dataset/data/exercises.json` | 上游原文和结构化步骤、器械、媒体路径及署名。导入按稳定动作 ID 关联，不用翻译覆盖英文原名或原始步骤。 |
| [中文名称与教学目录](../../src/data/enrichment/exercise-enrichment.zh-CN.json) | 应用读取的有效增补。已有名称和内容原样保留。目录中的 `confidence` 是既有推荐数据标签，字段复核另行登记。 |
| `src/data/enrichment/exercise-relations.json` | 历史备用关系表。只供核对，应用以中文名称与教学目录中的关系字段为准。 |
| [复核与草稿台账](../../src/data/enrichment/teaching-review.json) | `drafts` 存待审内容，`reviews` 存对有效字段的复核记录。应用不读取草稿。 |

新动作的中文名称由规则生成，`nameOrigin: "rule-derived"` 标明出处。生成器保留目录的已有行，包括上游已移除但仍留有本地修订的条目。此类 ID 列在 `inactiveIds`，不进入标准化动作库。旧脚本保留的少量边界名称记为 `legacy-override`，复核依然取决于台账证据。

草稿填写 `exerciseId`、`field`、`value`、`origin` 和 `status: "pending"`。补写前按 ID 阅读实际原始资料。只有核对到足够证据的内容才写入应用读取的目录。全库复用的通用提示继续使用通用来源标识。

复核记录填写 `exerciseId`、`field`、`status`、`source.reference`、`source.locator`、`reviewer`、`reviewedOn` 和 `valueSha256`。出处写实际资料路径或页面，定位写到具体条目、原文段落或时刻。复核人及日期使用真实记录。状态可为 `confirmed` 或 `correction-needed`。同一动作、同一字段只保留一条当前复核。审计的 `--inspect` 选项返回生效值及散列。字段改动后旧散列会失效，重新对照来源后才能确认新值。

`exercisesWithConfirmedField` 统计至少一字段已确认的动作。`fullyConfirmedExercises` 要求英文名、中文名、步骤、器械、媒体记录、提示、常见错误、呼吸和注意事项均已确认，同时复核动作中实际提供的节奏和进退阶、替代关系。媒体字段复核记录对应路径和署名。审计按有效值核对，已提供的字段名和所需字段列表均在报告中。

## 分包待审内容

五包按[百项优先清单](teaching-priority.json)的固定顺序记录，每个 ID 一条。各包的 `entries[].exerciseId` 列出这批核对的 20 个动作 ID。

- `nameCheck` 记录英文名、当前中文名及译名判断。`contentCheck` 对照原文、旧专项和演示，其中 `publicConflict` 标记需要在详情提示的明确资料分歧。
- `fields` 分别记录关键步骤、提示、错误和纠正、器械要求。每个字段为 `pending` 草稿或 `missing` 缺项，并附出处或缺项原因。定位中的 `raw` 对应上游 JSON，`catalog` 对应现有中文目录，`media` 对应上游记录所列的本地图或 GIF。定位中的数组下标从 0 起算。
- `relations` 逐一核对当前目录的进阶、退阶和替代。每项包含目标 ID、目标英文步骤下标 `targetStep`、理由和来源 `origin`。`catalog` 是现有关系，`new` 是新提议。`candidate` 待核，`hold` 暂缓。没有可列关系时记录 `gap`。

草稿仅在本地阅读包文件。应用只读取[已观察到的资料分歧](../../src/data/enrichment/exercise-source-conflicts.json)，提示用户并允许展开查看原始教学。原始动作、有效中文目录和推荐关系保持现有值。草稿转入有效目录和登记真实字段复核是两个操作。

## 本地重放

在仓库根目录运行。原始数据和图像文件来自本机 `dataset`。输出可放入被忽略的目录。

```powershell
node scripts/generate-chinese-enrichment.mjs --output .expo/teaching-audit/catalog.json
node scripts/import-dataset.mjs --enrichment .expo/teaching-audit/catalog.json --output-dir .expo/teaching-audit
node scripts/audit-teaching-content.mjs --normalized .expo/teaching-audit/exercises.normalized.json --enrichment .expo/teaching-audit/catalog.json --inspect 0025,0001,0585
```

两个导入脚本接受 `--dataset-dir`，可指向包含 `data`、`images` 和 `videos` 的夹具。生成命令省略 `--output` 时更新所指定的名称目录；本次没有新增条目时跳过原地写入。导入审计记录固定的原始数据散列。教学审计输出 `teaching-quality.json` 和一份重新计算的 `teaching-priority.json`，均可通过 `--output-dir` 另存。B34 使用已提交的百项清单。

原始库可用时，教学审计额外输出 `teaching-packs.json`，核对分包顺序、累计唯一 ID、来源、原文和本地媒体定位、目录关系覆盖及缺项，并列出待审数量和有效字段的真实复核覆盖。可以显式指定 `--dataset-dir`。未安装原始库时，标准化库审计仍可运行，终端将分包核对标为 `original-data-unavailable`。

报告包含每字段分母、来源、缺失 ID、重复提示 ID、关系问题和复核覆盖。关系审计核对重复、自指、失效 ID 及进退阶循环。对同一条关系，进阶方向和反向记载的退阶方向视为同一条从易到难的边。

## 优先级依据

- 将 B19 已有专项提示的 18 项固定为基线，其中包括俯卧撑、杠铃全幅度深蹲、哑铃侧平举、引体向上和哑铃坐姿肩推举。现有资料是优先复查的依据，复核结论由台账确定。
- 以默认居家、常见健身房器械和户外徒手三种配置运行真实模板候选和初始预览。按实际首选次数、槽位前三名次数、可用槽位和场地宽度排序，稳定动作 ID 用于最终破平局。先补齐基线未覆盖的可用槽位。
- 补足 100 项时，按各动作模式可用槽位数的平方根调节名额，再均衡同模式的器械组和难度。清单逐项记录入选阶段、可用槽位、首选示例、前三次数和分层数据。排序使用的是可回放的工程代理值，依据模板行为和动作库字段。

## B33 首次实测

本地原始库共 1,324 条。两轮隔离重建的名称目录、标准化动作、导入审计及教学审计输出分别逐字节一致。与仓库基线相比，标准化动作字节一致，中文目录的 1,324 条记录和值均相同，隔离输出加一个末尾换行。原始字段、1,324 张图片及 1,324 个 GIF 均可在本地核对。

提示、常见错误、呼吸和注意事项各有 18 项专项内容、1,306 项通用内容。专项节奏 6 项，有效退阶 15 项、进阶 16 项、替代 18 项。生效关系检查未发现失效、自指、重复或进退阶循环。备用表共有四处字段值或先后顺序差异。例如杠铃卧推 `0025` 的退阶在应用中使用 `0289` 和 `0577`，备用表列 `0577` 和 `0662`。

十套模板共有 114 个槽，三种配置覆盖全部槽位。优先清单共 100 项，其中 41 项实际入选过模板预览。台账初始确认 0 个字段，至少一字段已确认 0 项，整项所需字段已复核 0 项。

## B34 五包累计结果

已将固定清单中的 100 个唯一动作逐项对照英文原文、中文资料和本地演示。`teaching-packs.json` 的五包累计审计没有发现 ID、出处或关系定位问题。

| 分包及 ID 清单 | 优先位置 | 待审字段 | 缺项 | 待核关系 | 暂缓关系 | 详情冲突提示 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [B34a](../../src/data/enrichment/teaching-packs/b34a.json) | 1–20 | 68 | 12 | 38 | 43 | 6 |
| [B34b](../../src/data/enrichment/teaching-packs/b34b.json) | 21–40 | 60 | 20 | 29 | 18 | 11 |
| [B34c](../../src/data/enrichment/teaching-packs/b34c.json) | 41–60 | 59 | 21 | 28 | 20 | 11 |
| [B34d](../../src/data/enrichment/teaching-packs/b34d.json) | 61–80 | 67 | 13 | 31 | 20 | 10 |
| [B34e](../../src/data/enrichment/teaching-packs/b34e.json) | 81–100 | 63 | 17 | 27 | 22 | 14 |
| 合计 | 100 个唯一 ID | 317 | 83 | 153 | 123 | 52 |

83 个缺项包含 26 个步骤、29 个专项提示、28 个常见错误及纠正。全部 100 项都有待审器械说明，其中仍有需要按实际器械或体位复核的内容。名称判断和资料分歧单独记录。人工确认 0 个字段，至少一字段已确认 0 项，整项复核完成 0 项。

全库 1,324 项中还有 1,224 项在这次百项核对范围之外。扩充到 200 项待质量评估后单列。复核关系时可用目标 ID 查看后续包的证据。例如 B34b 中 `0091 → 0603` 是待核退阶，B34e 已发现 `0603` 的坐姿与站姿演示冲突，实际关系仍待核实。

52 项明确资料分歧有详情提示，可以点「查看原始教学资料」展开对应资料。B34e 示例包括史密斯机卧推 `0748` 的取杠译义差异，以及劈腿俄挺 `3298` 的静态悬撑与动态下放分歧。 [详情冲突标记](../../src/data/enrichment/exercise-source-conflicts.json)
