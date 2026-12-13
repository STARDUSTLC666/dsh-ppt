[简体中文](README.md) · **English**

# dsh-ppt for DeepSeek Harness

> **Start with a report or an existing slide deck and produce an editable PPTX.**

Import a Markdown outline, Word document, Excel workbook, PDF or saved HTML file into DeepSeek Harness. Choose a theme, edit individual slides and export PowerPoint or an offline HTML presentation. You can also refresh an existing deck or reuse a company template. Requires DSH `>=0.2.2-rc.3`.

[![npm](https://img.shields.io/npm/v/dsh-ppt)](https://www.npmjs.com/package/dsh-ppt) [![downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-downloads.svg)](https://www.npmjs.com/package/dsh-ppt) [![total downloads](https://raw.githubusercontent.com/STARDUSTLC666/dsh-suite/npm-downloads/assets/dsh-ppt-total-downloads.svg)](https://www.npmjs.com/package/dsh-ppt)

[Install](#install) · [Start using it](#start-using-it) · [Features](#features) · [Style previews](#style-previews) · [Full guide](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.en.md)

![Cover, key metrics, comparison and recap from a quarterly review](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-review.png)

*Four slides from one sample deck exported in DSH Web and rendered with LibreOffice. The example uses fictional data. The cover artwork and text are separate editable PowerPoint objects.*

## Install

Search for `dsh-ppt` in the desktop app’s **Plugins** panel, or run the command for your profile. Requires DSH `>=0.2.2-rc.3`. Restart that profile after installation.

```bash
# Desktop
dsh plugin --profile desktop add dsh-ppt

# Web
dsh plugin --profile web add dsh-ppt
```

If you installed [DSH Suite](https://github.com/STARDUSTLC666/dsh-suite), update the suite to get this plugin. Standalone installations check for updates automatically and let you choose when to install.

## Start using it

1. Open **Presentations → New presentation** and choose **Outline**, **Import** or **Restyle**. Try **+ Sample** for a filled outline. Starting with just a title gives you writing prompts.
2. Preview 24 themes or choose **Automatic**. Drag slides to reorder them in the lightbox. Open a slide to edit its text and layout, then press `Ctrl/⌘+S` to save.
3. Select **PPTX** to keep editing in PowerPoint, or download the HTML file from the output menu to present offline.

![New presentation and lightbox in DSH Web for Windows with the Chinese interface](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-workbench.png)

### Start in a chat

- **Weekly report** — Turn this report into five slides. Lead with the main finding, compare deliveries by region on slide three and end with open actions.
- **Company template** — Apply the native master from `company-template.pptx` in my workspace. Make a ten-slide project review and keep the footer.
- **Lab meeting** — Turn `paper/main.tex` into five slides about methods and results. Preserve the equations and flag missing figures.

A new chat starts with a brief skill description. For automation, call `skill` with `name` set to `dsh-ppt` first. Once it loads, the 13 `ppt_*` tools are available in that conversation.

## Features

| Goal | How it works |
| --- | --- |
| Use a company template | Import colors from a reference PPTX or apply its native master. Use distinct layouts for the cover, section breaks, content and closing. Save fonts, logos and footers in `.dsh-ppt/brand-kit.json`. |
| Explain data and processes | Choose from 41 layouts including metrics, Gantt charts, equations and flowcharts. Start from a blueprint, follow an example deck or reuse slides across projects. |
| Prepare source material | Work from local files, ask the assistant to research a topic or combine both. Import LaTeX or Beamer through chat with frame boundaries and warnings about missing images and unsupported commands. Overlays become static content. |
| Review and deliver | Compare HTML and rendered PPTX side by side. Import edits, export a one-page summary, Word notes or Excel data, or pass a storyboard to Remotion. |
| Present offline | Use `P` for the presenter console, `L` for the laser pointer, `R` for review notes, `D` for the pen and `Ctrl/⌘+K` to search. |

## Style previews

The same outline in 24 themes. Open the image to inspect each PowerPoint cover.

[![All 24 theme covers rendered from PPTX](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-themes.jpg)](https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v130-themes.jpg)

<details>
<summary>Explore architecture diagrams, Gantt charts and financial layouts</summary>

<table>
<tr>
  <th>3-Tier System Architecture + Sidecar</th>
  <th>2.5D Isometric 4-Layer Stack</th>
  <th>Dark Syntax-Highlighted Code Split</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-arch-layered-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-arch-layered-en.webp" alt="Strategy Navy three-tier decoupled system architecture with 12 nested module tiles and a zero-trust observability sidecar" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-iso-stack-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-iso-stack-en.webp" alt="Cobalt Cream 2.5D four-layer isometric architecture prism stack connected to color-keyed specification cards" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-code-dark-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-code-dark-en.webp" alt="Linear Dark macOS syntax-highlighted code terminal with native editable Consolas runs and glass vector-icon callout cards" width="100%"></a></td>
</tr>
<tr>
  <th>FT Salmon EBIT Waterfall + Callouts</th>
  <th>Variable-Width Market Map (Marimekko)</th>
  <th>Multi-Layer P&amp;L Sankey Flow</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-waterfall-ft-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-waterfall-ft-en.webp" alt="Financial Times salmon-paper six-bar EBIT profit bridge waterfall paired with three attribution KPI cards" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-marimekko-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-marimekko-en.webp" alt="BCG Emerald variable-width 100% stacked Marimekko market map with 20 proportional share tiles and weighted total summary" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-sankey-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-sankey-en.webp" alt="Economist editorial multi-layer P&amp;L Sankey diagram using native cubic-Bezier ribbons for revenue, gross margin, R&amp;D, and EBIT" width="100%"></a></td>
</tr>
<tr>
  <th>Global Strategic Dot-Matrix Map</th>
  <th>Porter Value Chain + Margin Wedge</th>
  <th>4-Quarter Multi-Track Gantt Roadmap</th>
</tr>
<tr>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-geo-map-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-geo-map-en.webp" alt="Venture Daylight global dot-matrix footprint map with pulsing regional hubs, dashed links, and ranked progress cards" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-value-chain-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-value-chain-en.webp" alt="Imperial Slate Porter Value Chain featuring three support beams, five interlocking primary chevrons, detail cards, and margin wedge" width="100%"></a></td>
  <td width="33%"><a href="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-gantt-roadmap-en.webp"><img src="https://raw.githubusercontent.com/STARDUSTLC666/dsh-ppt/master/assets/gallery/v100-gantt-roadmap-en.webp" alt="Stripe Craft four-quarter five-track cloud-native migration Gantt schedule with diamond milestones and critical-path takeaway" width="100%"></a></td>
</tr>
</table>

</details>

## Launch Film

[Watch the 1.0 launch film](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/assets/promo/dsh-ppt-v1.0.0-promo-1080p.mp4) (1080p, 89 seconds). The film shows the earlier interface.

<sub>♫ <em>Lucid Dreaming</em> by e s c p (<a href="https://www.free-stock-music.com/">Free Stock Music</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, trimmed/edited for runtime)</sub>

## Documentation and feedback

- AI review, rehearsal and visual checks are optional. CLI and tool error messages are in Chinese.
- [Full guide](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/REFERENCE.en.md) · [Release notes](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/CHANGELOG.md) · [Validation history](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/docs/VALIDATION.md) · [Report an issue](https://github.com/STARDUSTLC666/dsh-ppt/issues)
- Include the plugin and DSH versions, operating system, entry point and steps to reproduce. Remove account details, credentials and private material from screenshots and logs.

## License

[MIT](https://github.com/STARDUSTLC666/dsh-ppt/blob/master/LICENSE)

<a id="what-it-does"></a>
<a id="requirements-and-configuration"></a>
