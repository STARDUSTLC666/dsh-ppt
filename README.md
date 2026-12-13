**简体中文** · [English](README.en.md)

# dsh-ppt · DeepSeek Harness 演示文稿插件

> **从一份报告或一套旧幻灯片开始，做出可编辑的 PPTX。**

把 Markdown 大纲、Word、Excel、PDF 或保存的 HTML 文件导入 DeepSeek Harness，选主题、逐页修改，再导出 PPTX 或离线 HTML 放映稿。已有 PPTX 可以保留原配色，也可以套用公司母版。需要 DSH `>=0.2.2-rc.3`。

[![npm](https://img.shields.io/npm/v/dsh-ppt)](https://www.npmjs.com/package/dsh-ppt) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-downloads.svg)](https://www.npmjs.com/package/dsh-ppt) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-total-downloads.svg)](https://www.npmjs.com/package/dsh-ppt)

[安装](#安装) · [快速上手](#开始使用) · [核心能力](#核心能力) · [风格预览](#风格预览) · [完整说明](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.zh.md)

![一份季度复盘中的封面、核心指标、三项对比和要点回顾](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-review.png)

*从 DSH Web 下载的同一份 PPTX 中选取四页，用 LibreOffice 渲染。图中是示例数据。封面图形和文字可以在 PowerPoint 中分别编辑。*

## 安装

在 DSH 桌面版的「插件」面板搜索 `dsh-ppt`，或按使用环境选择一条命令。需要 DSH `>=0.2.2-rc.3`，安装后重启对应的 DSH。

```bash
# 桌面版
dsh plugin --profile desktop add dsh-ppt

# Web 版
dsh plugin --profile web add dsh-ppt
```

如果已安装 [DSH Suite](https://github.com/STARDUSTLC666/dsh-suite)，请随套件升级。单独安装时，插件默认自动检查更新，安装前由你确认。

## 开始使用

1. 打开 **演示文稿 → 新建演示文稿**，选择「写大纲」「导入资料」或「翻新 PPTX」。第一次可以点「填入示例」试用。只填标题时，空白稿会给出写作提示。
2. 预览 24 套主题，或选「自动匹配」。在灯箱里拖动页面调整顺序，点开单页修改文字和版式，按 `Ctrl/⌘+S` 保存。
3. 需要继续编辑时点 **PPTX**。需要离线放映时选 **导出 → 下载 HTML**。

![Windows 上的 DSH Web 新建窗口与灯箱总览](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-workbench.png)

### 在对话中起稿

- **周报**　把这份周报做成 5 页演示文稿。第一页说清结论，第三页对比各地区的交付量，最后列出待办。
- **公司模板**　按工作区里的 `company-template.pptx` 套用原生母版，把项目汇报整理为 10 页，保留页脚。
- **组会**　把 `paper/main.tex` 整理成 5 页组会汇报，重点讲方法和结果。保留原始公式，标明缺失的图片。

普通对话只显示技能简介。自动化脚本在新对话中先调用 `skill`，将 `name` 设为 `dsh-ppt`。加载成功后，当前对话即可使用 13 个 `ppt_*` 工具。

## 核心能力

| 想做什么 | 可以怎么做 |
| --- | --- |
| 沿用公司模板 | 在「使用参考 PPTX」中提取配色，或勾选「保留并套用公司原模板母版」。封面、章节、正文和封底可分别套用。字体、Logo 和页脚可保存到 `.dsh-ppt/brand-kit.json`。 |
| 讲清数据与过程 | 从 41 种版式中选择指标对比、甘特图、公式或流程图等。可以使用行业蓝图、参考范本，也可以跨项目复用单页。 |
| 整理材料 | 使用本地资料、请助手补充调研，或结合两者。通过对话导入 LaTeX 或 Beamer 时，可保留原分页，检查缺图和不支持的命令。分步动画会合并为静态内容。 |
| 修改和交付 | 并排对照 HTML 与渲染后的 PPTX。可回导修改稿、另存一页摘要、Word 讲稿、Excel 数据，或导出 Remotion 视频分镜。 |
| 现场放映 | 在离线 HTML 中按 `P` 打开提词台，`L` 开启激光笔，`R` 导出批注，`D` 打开画笔，`Ctrl/⌘+K` 搜索内容。 |

## 风格预览

同一份大纲在不同主题下的封面。点击图片查看全部 24 套主题的 PPTX 渲染效果。

[![24 套主题的封面预览](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-themes.jpg)](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-themes.jpg)

<details>
<summary>查看更多示例，包括架构图、甘特图和财务图表</summary>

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

</details>

## 宣传片

[观看 1.0 版工作台演示](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/assets/promo/dsh-ppt-v1.0.0-promo-1080p.mp4)（1080p，约 89 秒）。视频展示的是早期界面。

<sub>♫ <em>Lucid Dreaming</em> by e s c p (<a href="https://www.free-stock-music.com/">Free Stock Music</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, 经剪辑适配片长)</sub>

## 使用说明与反馈

- AI 预审、模拟答辩和视觉审查按需开启。CLI 与工具报错信息为中文。
- [完整说明](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.zh.md) · [更新记录](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/CHANGELOG.md) · [验证范围与历史](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/VALIDATION.md) · [提交问题](https://github.com/STARDUSTLC666/dsh-ppt/issues)
- 反馈时请附上插件和 DSH 版本、系统、打开入口与复现步骤。截图和日志请先移除账号、凭据和私人内容。

## License

[MIT](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/LICENSE)

<a id="依赖与配置"></a>
