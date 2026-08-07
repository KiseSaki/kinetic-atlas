# KINETIC / 动作图谱

一个基于 Expo Router、React Native 和 TypeScript 的跨平台健身动作知识库。项目直接消费仓库内的真实动作数据，提供动作检索、人体肌群导航、详情教学、个性化推荐、收藏、历史记录和动作比较。

## 已实现功能

- 1,324 条真实动作数据标准化，保留中英文说明、图片、GIF 和署名字段
- 中文名、器械、肌群、难度、动作类型、侧别、环境与动作模式搜索/筛选
- 首页快捷入口、最近搜索、最近查看、收藏和每日推荐
- 正反面人体肌群图，支持点击进入肌群详情；轮廓用于导航，不作为医学解剖图
- 动作详情：静态图、按需 GIF、步骤、呼吸、教练提示、常见错误、安全说明
- 替代动作按同目标、同模式、新手、徒手、哑铃、固定器械、退阶和进阶分类
- 可解释推荐评分，考虑目标、经验、地点、可用/排除器械、偏好部位和回避模式
- 个人偏好本地持久化；支持 2–3 个动作横向比较
- 明确区分人工精选增强信息与规则推导信息

## 技术栈

- Expo SDK 57 / React Native 0.86 / React 19
- Expo Router 文件路由
- Zustand + AsyncStorage 本地状态
- TanStack Query 数据读取
- FlashList 长列表
- TypeScript 严格模式、ESLint、Vitest

## 快速开始

要求安装 Node.js 与 pnpm。

```bash
pnpm install
pnpm data:import
pnpm dev:all
```

`dev:all` 会同时启动 Expo 与本地媒体服务。Web 默认访问 Expo 输出的地址，图片和 GIF 默认由 `http://localhost:4173` 提供。

也可以分开运行：

```bash
pnpm media
pnpm web
```

原生平台：

```bash
pnpm android
pnpm ios
```

真机不能使用电脑自身的 `localhost`。请复制 `.env.example` 为 `.env`，将媒体地址改成同一局域网内电脑的 IP，例如：

```env
EXPO_PUBLIC_EXERCISE_ASSET_BASE_URL=http://192.168.1.10:4173/dataset
```

## 常用脚本

| 命令 | 用途 |
| --- | --- |
| `pnpm data:import` | 从原始数据生成标准化数据与审计报告 |
| `pnpm media` | 启动图片/GIF 静态服务 |
| `pnpm dev:all` | 同时启动媒体服务与 Expo |
| `pnpm typecheck` | TypeScript 类型检查 |
| `pnpm lint` | 代码规范检查 |
| `pnpm test` | 运行单元测试 |
| `pnpm build:web` | 导出 Web 静态产物 |

## 数据流

```text
dataset/data/exercises.json
        +
src/data/enrichment/*.json
        ↓
scripts/import-dataset.mjs
        ↓
src/data/normalized/exercises.normalized.json
        ↓
搜索 / 筛选 / 推荐 / 肌群页 / 动作详情
```

原始字段不会在增强流程中被伪造覆盖。中文动作知识优先读取人工精选增强层，其余动作使用可追踪的规则回退；页面会显示对应置信度。

## 目录结构

```text
app/                         Expo Router 页面
src/components/              通用界面组件
src/data/enrichment/         中文知识增强与分类表
src/data/normalized/         生成后的标准化数据和审计报告
src/services/                搜索、筛选、推荐和媒体解析
src/stores/                  用户偏好与本地持久化
scripts/                     数据导入与媒体服务
dataset/                     原始动作数据；图片和 GIF 仅保留在获授权的本地环境
tests/                       关键业务逻辑测试
```

## 推荐逻辑说明

推荐分数不是用户热度，也不是医疗建议。评分由目标肌群匹配、活动幅度、渐进负荷、稳定性、学习成本、器械可获得性、难度可调节性和场景适配组成；训练目标改变各项权重。人工精选动作可附加少量专家评分，但不会绕过用户设置的排除器械或回避动作模式。

## 数据与许可

本项目基于 [hasaneyldrm/exercises-dataset](https://github.com/hasaneyldrm/exercises-dataset) 构建，并对其数据做了独立的标准化、中文知识增强和产品化展示。上游版权声明、MIT 许可文本与媒体说明保留在 [`dataset/LICENSE`](dataset/LICENSE)、[`dataset/NOTICE.md`](dataset/NOTICE.md) 和 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 中。

上游的代码、数据结构和动作说明文本适用 MIT License。使用或再分发这些内容时，必须保留：

- `Copyright (c) 2026 Hasan Emir Yıldırım`；
- 上游 MIT License 的版权声明与许可文本；
- 原始动作记录中的 `attribution` 字段。

### 图片和 GIF 不随公开仓库发布

`dataset/images/` 和 `dataset/videos/` 中的媒体归 **Gym visual** 所有，不属于上游 MIT License。上游明确说明，其书面再分发许可不会因克隆仓库而自动转授给下游项目。因此本项目的 `.gitignore` 默认排除这两个目录，也不应通过 Git LFS、Release 压缩包或其他方式重新分发这些媒体。

如需在本地或正式产品中使用媒体，请自行阅读 [Gym visual 使用条款](https://gymvisual.com/content/3-terms-and-conditions-of-use)，在需要时取得独立许可，并保留 `© Gym visual — https://gymvisual.com/` 署名。获得合法媒体后，可放入本地的 `dataset/images/` 和 `dataset/videos/`，无需提交到 Git。

本项目自身代码目前没有在仓库根目录声明独立的开源许可证。将 GitHub 仓库设为 Public 只代表代码公开可见，不自动授予他人复制、修改或再发布本项目代码的权利。如果希望把本项目正式开源，应由仓库所有者再选择并添加根目录 `LICENSE`，例如 MIT 或 Apache-2.0。

本应用用于训练信息整理，不替代医生、物理治疗师或持证教练的个体化判断。出现疼痛、麻木、眩晕或既往伤病相关症状时应停止训练并寻求专业帮助。
