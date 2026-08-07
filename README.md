<div align="center">
  <h1>💪 KINETIC ATLAS</h1>
  <p><strong>基于 Expo Router、React Native 和 TypeScript 构建的跨平台健身动作图谱与训练管理工具</strong></p>

  <p>
    <img src="https://img.shields.io/badge/React_Native-0.86-blue?logo=react&logoColor=white" alt="React Native" />
    <img src="https://img.shields.io/badge/Expo-57-black?logo=expo&logoColor=white" alt="Expo" />
    <img src="https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript&logoColor=white" alt="TypeScript" />
    <img src="https://img.shields.io/badge/PRs-Welcome-brightgreen.svg" alt="PRs Welcome" />
  </p>
</div>

---

## ✨ 核心特性 (Features)

### 动作检索与学习
- 📊 **海量标准数据**：1,324 条真实动作数据标准化，保留完整中英文说明、图片、GIF 和署名字段。
- 🔍 **多维智能检索**：支持按中文名、器械、肌群、难度、动作类型、侧别、环境与动作模式进行精准搜索与多重筛选。
- 🗺️ **可视化肌群导航**：提供正反面人体肌群交互图，点击即可进入对应肌群详情（*注：轮廓仅用于导航，不作为医学解剖参考*）。
- 📖 **全方位动作教学**：动作详情页包含静态图、按需加载的 GIF 演示、步骤拆解、呼吸指导、教练提示、常见错误及安全说明。
- 🔄 **智能替代与进退阶**：按同目标、同模式、新手友好、徒手、哑铃、固定器械、退阶和进阶等维度推荐替代动作。
- 🧠 **可解释性推荐算法**：基于训练目标、经验水平、场地、可用器械、偏好部位等因素，提供附带解释分数的智能推荐。
- ⚙️ **动作横向比较**：支持 2–3 个动作的直观对比与收藏管理。

### 训练计划与打卡
- 🔁 **循环训练计划**：创建三至七分化的循环计划，训练按周期推进，不绑定自然周；完成打卡后自动进入下一练。
- ✅ **训练打卡**：首页"打卡"卡片支持开始/继续训练，逐组记录热身/正式/递减/计数组，带出上次同动作数据。
- 📅 **训练日历与历史**：日历按本地日期展示真实打卡记录与周期完成标记，可查看单次训练详情与历史快照。
- 📝 **计划管理**：支持编辑、复制、归档、还原计划；手动调整下一练；带原因的跳过记录；减量训练单元标记。

### 训练分析
- 📈 **训练统计**：周/月/季打卡次数、周期完成数、平均周期耗时、总组数与容量趋势。
- 🔥 **连续天数**：轻量连续训练反馈，不施压、不惩罚。
- 📊 **容量趋势图**：近 8 周每周总组数柱状图，正式组与递减组计入统计。

### 智能辅助
- 📋 **计划模板**：推拉腿、上下肢等基础模板；根据训练目标、器械、偏好部位与回避模式智能推荐。
- 💡 **可解释推荐**：推荐展示原因与限制，不声称模板适合所有人或具有治疗功效。

### 数据管理
- 💾 **本地优先**：全部用户数据通过 Zustand + AsyncStorage 离线存储，无需账号。
- 🔄 **导入导出**：JSON 格式本地备份，支持版本迁移，旧数据导入不丢失。
- ☁️ **WebDAV 远程同步**：手动上传/下载到自建 WebDAV 服务器，支持冲突检测与三向合并。
- 🏆 **训练成就**：从历史日志重算解锁，里程碑式正向激励，不排名、不施压。
- 🔔 **训练提醒**：Android 本地每日定时通知，与周期推进完全解耦，不经过 FCM/APNs。

## 🛠️ 技术栈 (Tech Stack)

| 领域 | 选型 |
| --- | --- |
| **框架** | Expo SDK 57, React Native 0.86, React 19 |
| **路由** | Expo Router (基于文件系统的路由) |
| **状态管理** | Zustand + AsyncStorage，含 6 版显式迁移 |
| **数据同步** | TanStack Query |
| **通知** | expo-notifications (仅 Android 本地通知) |
| **UI/性能** | FlashList (高性能长列表) |
| **工程化** | TypeScript (严格模式), ESLint, Prettier, Vitest |

## 🚀 快速开始 (Getting Started)

### 前置要求
- [Node.js](https://nodejs.org/) (推荐 v20+)
- [pnpm](https://pnpm.io/) (v11.5.2)

### 1. 安装与初始化

```bash
# 安装依赖
pnpm install

# 从原始数据生成标准化数据与审计报告
pnpm data:import
```

### 2. 本地运行

最简单的方式是启动完整开发环境（同时启动 Expo 及其本地媒体服务）：

```bash
pnpm dev:all
```
> **提示**：Web 端默认访问 Expo 提供的地址，图片和 GIF 默认由 `http://localhost:4173` 本地服务提供。

如果希望分离运行服务，也可以单独启动：

```bash
pnpm media    # 仅启动图片/GIF 静态服务
pnpm web      # 仅启动 Expo Web 端
pnpm android  # 启动 Android 原生端
pnpm ios      # 启动 iOS 原生端
```

### 📱 真机调试注意事项

在真机上预览时，手机无法访问电脑自身的 `localhost`。需要配置本机的局域网 IP：
1. 复制 `.env.example` 并重命名为 `.env`。
2. 将媒体地址修改为电脑的局域网 IP：

```env
# 替换为真实的局域网 IP
EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL=http://192.168.1.10:4173/dataset
```

## 📜 常用命令 (Scripts)

```bash
pnpm data:import   # 生成标准化数据
pnpm media         # 启动媒体静态服务
pnpm dev:all       # 启动媒体服务与 Expo
pnpm typecheck     # 运行 TypeScript 类型检查
pnpm lint          # 运行代码规范检查
pnpm test          # 运行单元测试 (Vitest)
pnpm build:web     # 导出 Web 端静态产物
```

## 🏗️ 架构与数据流 (Data Flow)

采用离线优先的数据增强策略，通过 Node 脚本将原始数据和本地增强数据融合成最终的标准数据格式供客户端消费。

```mermaid
graph TD
    A[原始数据<br/>dataset/data/exercises.json] --> C
    B[中文知识库<br/>src/data/enrichment/*.json] --> C
    C[处理脚本<br/>scripts/import-dataset.mjs]
    C --> D[标准化产物<br/>src/data/normalized/exercises.normalized.json]
    D --> E((客户端业务))
    E --> F[搜索 / 筛选]
    E --> G[智能推荐]
    E --> H[肌群导航]
    E --> I[动作详情]
```
> **注意**：中文动作知识优先读取**人工精选增强层**，其余动作使用规则回退，页面会清晰展示数据置信度来源。

## 📂 目录结构 (Structure)

```text
kinetic-atlas/
├── app/                         # Expo Router 页面路由
│   ├── (tabs)/                  # 首页 / 动作库 / 肌群 / 收藏 / 我的
│   ├── plans/                   # 循环计划列表、创建与编辑
│   ├── workout/                 # 训练打卡与历史记录详情
│   ├── calendar.tsx             # 训练日历
│   ├── compare.tsx              # 动作横向比较
│   ├── personalization.tsx      # 个性化偏好设置
│   ├── templates.tsx            # 计划模板与智能辅助
│   └── settings/                # 备份 / 同步 / 成就 / 提醒 / 版权
├── src/
│   ├── components/              # 通用及业务 UI 组件
│   ├── data/
│   │   ├── enrichment/          # 中文知识增强与分类表
│   │   └── normalized/          # 生成的最终消费数据
│   ├── services/                # 纯函数业务层（15 个服务模块）
│   ├── stores/                  # Zustand 用户状态与版本迁移
│   ├── theme/                   # 深色主题 token
│   └── types/                   # 领域类型（动作 / 训练 / 用户 / 成就）
├── scripts/                     # 数据导入与媒体服务 Node 脚本
├── tests/                       # Vitest 单元测试（13 文件 117 测试）
└── dataset/                     # 原始动作数据（.gitignore 忽略媒体文件）
```

## ⚖️ 数据许可与免责声明

### 原始数据来源
本项目基于 [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) 构建，并做了独立的标准化、中文知识增强与产品化展示。
- 上游的代码、数据结构和动作说明文本适用 **MIT License**。
- 相关声明已保留在 `dataset/LICENSE`、`dataset/NOTICE.md` 和 `THIRD_PARTY_NOTICES.md` 中。
- **版权声明**：`Copyright (c) 2026 Hasan Emir Yıldırım`，必须保留动作数据中的 `attribution` 字段。

### ⚠️ 媒体文件限制 (Gym visual)
`dataset/images/` 和 `dataset/videos/` 中的媒体文件归 **Gym visual** 所有，**不属于** MIT License 授权范围。
仓库的 `.gitignore` 已忽略这些目录，线上仓库不包含任何 Gym visual 媒体内容。
如需使用该媒体资产，请自行前往 [Gym visual](https://gymvisual.com/content/3-terms-and-conditions-of-use) 阅读条款并获取独立许可。

### ⚕️ 医学免责声明
本应用提供的信息**仅用于训练资料整理，不能替代医生、物理治疗师或持证教练的个体化判断**。如果在训练过程中出现疼痛、麻木、眩晕或既往伤病相关症状，请立即停止训练并寻求专业医疗帮助。
