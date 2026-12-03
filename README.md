**简体中文** · [English](README.en.md)

# PPT

> **一句话、文档、表格、流程图或你公司的固定 PPTX 模板 → 一键交付离线 HTML 放映稿与 100% 原生可编辑 PPTX。**

**拒绝截图贴图与“AI 空盒模板感”**：`dsh-ppt` 是专为 DeepSeek Harness（`>=0.2.2-rc.3`）打造的大师级演示文稿引擎与 16:9 实体胶片灯箱工作台。它支持 **1:1 套用公司固定 `.pptx` 母版（直出 PowerPoint 母版视图可编辑的原生 `slideMaster`）**、**41 种双端同构原生矢量图谱**、**三模权威深研（`SLOP-01..15` 自修门禁）**与 **六端逆向 Office 配套交付**。

[![npm](https://img.shields.io/npm/v/dsh-ppt)](https://www.npmjs.com/package/dsh-ppt) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-downloads.svg)](https://www.npmjs.com/package/dsh-ppt) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-total-downloads.svg)](https://www.npmjs.com/package/dsh-ppt)

**[宣传片](#宣传片) · [核心能力](#核心能力) · [公司模板直出](#核心能力) · [风格预览](#风格预览) · [安装](#安装) · [快速上手](#开始使用) · [完整说明](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.zh.md)**

<picture>
  <source media="(prefers-color-scheme: dark) and (max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/docs/assets/intro/workflow-zh-mobile-dark.svg?v=0.36.0">
  <source media="(max-width: 640px)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/docs/assets/intro/workflow-zh-mobile-light.svg?v=0.36.0">
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/docs/assets/intro/workflow-zh-dark.svg?v=0.36.0">
  <img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/docs/assets/intro/workflow-zh-light.svg?v=0.36.0" alt="从文档、表格、流程图或旧 PPTX 出发，经实体胶片灯箱编排与单页精修，一键交付全套产物。 · 流程示意" width="100%">
</picture>

## 宣传片

<p align="center">
  <a href="https://github.com/STARDUSTLC666/dsh-ppt/blob/master/assets/promo/dsh-ppt-v1.0.0-promo-1080p.mp4" title="点击观看完整 1080p 有声宣传片（88.8s）">
    <img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/promo/dsh-ppt-v1.0.0-teaser.webp" alt="dsh-ppt v1.0.0 官方宣传片高光动图预览：点击观看完整 1080p 有声版" width="100%">
  </a>
</p>

<p align="center">
  <strong><a href="https://github.com/STARDUSTLC666/dsh-ppt/blob/master/assets/promo/dsh-ppt-v1.0.0-promo-1080p.mp4">▶ 观看完整 1080p 有声宣传片（88.8s · MP4）</a></strong>
  &nbsp;·&nbsp;
  <a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/promo/dsh-ppt-v1.0.0-cover.webp">查看高清封面海报</a>
  <br>
  <sub>全片实景演示 16:9 实体胶片灯箱、24 套主题实时换肤、41 种原生矢量图谱、双端对照与六端逆向交付。BGM: <em>Lucid Dreaming</em> by e s c p (<a href="https://www.free-stock-music.com/">Free Stock Music</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, 经剪辑适配片长)</sub>
</p>

## 核心能力

| 模块 | 核心特性 |
| :--- | :--- |
| **1:1 公司固定模板母版（`NEW`）** | 显式开启即按 **封面 / 章节 / 正文 / 封底** 4 角色提取公司 `.pptx` 母版，支持 **原生 `slideMaster` 直出**（PowerPoint 母版视图仍可编辑）与 **同构底图**双模式；自动推算占位安全区（`safeInsets`）、反转深浅 WCAG 对比度、让位重复 Logo/页脚、SHA-256 媒体去重，HTML 与 PPTX 1:1 所见即所得，默认关闭零冲突 |
| **41 种原生可编辑图谱** | 100% 原生 PowerPoint 形状/图表/公式 + HTML/SVG 双端同构与中西文排印适配：MECE 议题树、Treemap、OKR 子弹仪、报价矩阵、点阵地图、2.5D 等轴测、魔力象限、雷达、Mermaid（外圈回路避障）、原生 `<m:oMath>` 公式与绝对行距防溢出代码窗 |
| **三模路由与权威深研** | **Mode A** 有资料直出 · **Mode B** 零资料 8 域权威深研（自动排除 25 站营销号）· **Mode C** 本地素材包融合外源对标，配合 `SLOP-13` 9 项信源分级门禁 |
| **设计体系与零模型自修** | 13 个注册工具 · 内置三层「首席艺术总监」导演词与黄金字段速查 · 24 套主题（16 浅 8 深）· 6 套母版骨架 · 8 套品味配方 · 20 套标杆范本 · 61 枚原生矢量图标；落盘前 `SLOP-01..15` 零额外模型开销自检修复，支持整卡联动 PPTX 动效与单页切换 |
| **企业品牌锁与金页拼装** | `.dsh-ppt/brand-kit.json` 永久锁定公司母版、色板、字体、Logo、页脚、保密水印、固定封底与信源黑白名单（`SLOP-14`）；支持 `.dsh-ppt/slide-bank.json` 金页复用与跨工程拼装 |
| **全格式直吞与逆向导出** | 零新增依赖直吞 `.pdf`/`.docx`/`.xlsx`/`.csv`/`.pptx`/图片；按需逆向导出 `.xlsx`、`.docx`、高管质询预案、备忘录、一页纸、社媒长图、字幕与无损双语翻译包 |
| **实体灯箱工作台与联动** | 默认 16:9 发光胶片灯箱总览 + 三栏单页精修（13 套焕新皮肤 × 8 套字体，默认跟随风格专属字）；联动 `dsh-cite` 核验文献、`dsh-remotion` 导出视频分镜，支持 `R` 键离线批注回流修订 |

<details>
<summary>展开查看：41 种图谱分类、多受众改编与现场演示快捷键速查</summary>

- **高管咨询与战略图谱**：MECE 议题树（`issue-tree`）、矩形树图（`treemap`）、OKR 子弹仪（`gauge`）、报价矩阵（`pricing`）、魔力象限（`quadrant`）、价值链、SWOT、哈维球与 TAM。
- **数据可视化与图表**：点阵地图（`map`）、2.5D 等轴测（`isometric`）、多维雷达（`radar`）、哑铃图（`dumbbell`）、热力图（`heatmap`）、桑基图、Marimekko、三线表与 13 类出版级图表。
- **工程与产品展示**：设备样机（`mockup`）、9 语言语法高亮代码窗（`code`）、原生 `<m:oMath>` 公式、Mermaid 连线、甘特图与系统架构图。
- **多受众一键改编（`remixPreset`）**：压缩为高管 5 分钟（6 页）/ 董事会（8 页）/ 客户路演（7 页）副本，折叠要点无损归档至备注；同步支持 `4:5` / `1:1` 社媒长图（`.carousel.html`）。
- **独立 HTML 现场演示快捷键**：`P` 双屏提词台 · `L` 虚拟激光笔 · `R` 离线批注导出 `review-feedback.json` · `D` 白板画笔 · `T` Q&A 倒计时 · `A` 自动字幕导览 · `Ctrl/Cmd+K` 全局速搜（含 `[E#]` 证据）。
- **模板吸收与高级检查**：支持 `ppt_absorb` 批量吸收本地 `.pptx` 沉淀审美 DNA，以及按需开启的数字溯源推演、24 页双层 AI 视觉审查与模拟答辩。

</details>

## 风格预览

以下 9 页高密度结构化画面均由 `dsh-ppt` 生成的 **100% 原生可编辑 `.pptx`** 经 LibreOffice 零缺字直接渲染（覆盖 9 套原生图谱、9 套大师主题与 5 套母版骨架），点击查看大图。

<table>
<tr>
  <th>三层解耦系统架构 + 安全侧翼（Architecture）</th>
  <th>2.5D 四层等轴测架构栈（Isometric Stack）</th>
  <th>9 语言零依赖语法高亮代码窗（Dark Code Split）</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-arch-layered-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-arch-layered-zh.webp" alt="Consulting 蔚蓝战略主题三层解耦系统架构图，含 12 个分层子模块与零信任安全可观测侧翼" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-iso-stack-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-iso-stack-zh.webp" alt="Cobalt Cream 主题 2.5D 四层立体等轴测架构堆叠与右侧配色对齐技术解析卡" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-code-dark-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-code-dark-zh.webp" alt="Linear Dark 暗色主题 macOS 语法高亮代码终端窗，搭配可编辑 Consolas 多色流与玻璃拟态矢量图标解析卡" width="100%"></a></td>
</tr>
<tr>
  <th>FT 财报瀑布利润桥 + 归因卡（Waterfall Split）</th>
  <th>麦肯锡不等宽市场份额图（Marimekko）</th>
  <th>财报级多级损益桑基流向图（Sankey Flow）</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-waterfall-ft-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-waterfall-ft-zh.webp" alt="Financial Times 粉纸主题 6 柱 EBIT 营业利润瀑布桥搭配右侧三张核心归因指标卡" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-marimekko-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-marimekko-zh.webp" alt="BCG Emerald 翡翠战略主题不等宽 Marimekko 市场地图，20 个比例份额区块与加权总盘侧栏" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-sankey-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-sankey-zh.webp" alt="Economist 社论主题多级损益守恒桑基流向图，原生三次贝塞尔丝带呈现营收、毛利、研发与营业利润结构" width="100%"></a></td>
</tr>
<tr>
  <th>中国区域枢纽点阵热力图（Dot-Matrix Map）</th>
  <th>波特端到端价值链 + 利润池（Value Chain）</th>
  <th>四季度多泳道甘特路线图（Gantt Roadmap）</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-geo-map-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-geo-map-zh.webp" alt="Venture Daylight 主题中国五大经济枢纽点阵地图，含脉冲圈、互联虚线与右侧排行进度条卡片" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-value-chain-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-value-chain-zh.webp" alt="霁蓝政务宣纸双线母版波特价值链，含 3 条顶部辅助横梁、5 级互锁五边形基本活动与右侧利润池楔形" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-gantt-roadmap-zh.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-gantt-roadmap-zh.webp" alt="Stripe Craft 主题 Q1–Q4 五泳道云原生迁移甘特排期图，含多色进度条、菱形里程碑与关键路径结论" width="100%"></a></td>
</tr>
</table>

<details>
<summary>查看工作台界面（16:9 实体胶片灯箱与单页精修）</summary>

![workbench example](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/docs/assets/intro/screen-zh.webp?v=0.36.0)

图片来自验证环境的真实界面或示例 PPTX 渲染，使用脱敏示例数据。

</details>

## 安装

在 DSH 桌面版「插件」面板安装 `dsh-ppt`，或使用命令行：

```bash
dsh plugin --profile desktop add dsh-ppt
```

网页版将 `desktop` 改为 `web`，安装后重启对应 DSH。宿主要求：`>=0.2.2-rc.3`。

## 开始使用

直接说「把这份周报做成 5 页演示文稿」，无需切换预设或输入命令。普通聊天只看到技能简介；加载技能后，这个聊天才获得 13 个 PPT 工具，后续可以直接说「把第三页改成图表」。新聊天独立，工作台和命令行不受影响。

如果自动化脚本在新聊天中直接调用 `ppt_create` 等工具，请先调用 `skill`（`name: dsh-ppt`）；加载成功后，在下一步调用 `ppt_*`。

在 DeepSeek Harness 对话中可以直接说“把 `slides.tex` 按原来的 Beamer 分页转成可编辑 PPT”，或者“把 `paper/main.tex` 整理为五页组会汇报，重点讲方法和结果”。DeepSeek 通过 `ppt_from_office` 读取主文件和同一工程中引用的章节、PNG/JPEG，检查来源后可以选页、重排和改写要点。常用公式和简单表格可生成 PowerPoint 原生对象。分步动画会合并为静态内容，缺图、自定义命令及代码绘图会返回导入提示。生成的项目可继续在演示文稿工作台中编辑。

1. **快速起稿**：在左侧栏打开「演示文稿」（点 `? 引导` 可走 4 步导览），一键体验旗舰示例、选用 20 套行业蓝图、拖入 Office/旧 `.pptx`，或直接把文档与 Mermaid 发给对话助手。
2. **灯箱排片 → 单页精修**：打开工程默认进入 16:9 **灯箱总览**（拖拽或 `←/→` 调序、复制、插页）；单击任意胶片进入**单页精修**，双击画布原地改写、切换 41 种图谱并按 `Ctrl/⌘+S` 同步 HTML 与 PPTX。
3. **公司模板直出与翻新**：在「新建」或「风格与母版」上传公司 `.pptx` 并勾选 **保留并套用公司原模板母版**，即可直出原生可编辑 `slideMaster` 并一键存为「企业品牌宪章锁」长期沿用；也支持旧 `.pptx` 翻新与 PowerPoint / WPS 修改稿回导同步（保留撤销历史）。
4. **演练与全套交付**：按需开启 HTML + PPTX 并排对照、AI 叙事预审与模拟答辩；一键导出 PPTX、高管一页纸、Excel/Word/质询预案、社媒长图或 Remotion 视频分镜包。

### 常用对话示例

- **1:1 套用公司固定模板**：`原样保留工作区里 company-template.pptx 的公司原生母版（启用 useTemplateMaster），把这份项目汇报整理成 10 页正式 PPT，并保存为企业品牌宪章锁。`
- **季度复盘**：`把这份材料整理成季度 OKR 复盘演示文稿，结论先行，用 KPI 卡片、价值链和痛点对比排版，输出 HTML 和可编辑 PPTX。`
- **产品路演**：`按明亮易读的投资备忘录风格把这份方案做成 10 页路演 PPT，包含 TAM 市场空间、竞品哈维球矩阵和甘特图。`

## 开始前要知道

- 成品可直接下载；AI 预审、模拟答辩与 24 页视觉审查均按需开启，默认不触发额外模型调用。
- CLI 与工具报错信息均为中文。
- 详细参数、工具清单与排错见 [完整说明](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.zh.md)。

## 插件更新

在工作台或原生插件详情页底部检查更新。默认自动检查，**默认不自动安装**；Suite 管理的组件随整包更新。

## 文档与反馈

- [完整使用、配置与边界](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.zh.md) · [更新记录](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/CHANGELOG.md) · [验证范围与历史](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/VALIDATION.md)
- 欢迎 Star、提交 [Issues](https://github.com/STARDUSTLC666/dsh-ppt/issues) 与 [PR](https://github.com/STARDUSTLC666/dsh-ppt/pulls)（反馈请附版本与复现步骤，并移除凭据）。

## License

[MIT](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/LICENSE)

<a id="依赖与配置"></a>
