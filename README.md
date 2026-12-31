# Mermaid Venn Editor

An Obsidian plugin that lets you draw Venn diagrams on a canvas. It saves them in your note as Mermaid `venn-beta` code blocks.

![The editor with three overlapping sets, and a preview of the result](docs/editor.png)

The canvas above produces this code:

````markdown
```mermaid
venn-beta
  title Team
  set A["Frontend"]:20
    text t1["React"]
  set B["Backend"]:12
  set C["インフラ"]:18.2
  union A,B["Shared"]:3
    text t2["OpenAPI"]
  union A,C:3.29
  union B,C:2.8
  union A,B,C["認証"]:0.841
  style A,B fill:#ffd166
```
````

Obsidian draws the block without the plugin.

## Open the editor

- To insert a diagram, run **Insert or edit Venn diagram** from the command palette, the ribbon, or the editor context menu.
- To edit a diagram in Live Preview, double-click it. You can also put the cursor in its code block and run the same command.
- To edit a diagram in Reading view, point to it and click the button in its lower corner.

## Draw

| Tool | Key | Action |
| --- | --- | --- |
| Select | `V` | Drag a circle to move it. Drag its handle to resize it. Click an overlap to select it. Drag text to another region. |
| Circle | `C` | Click or drag to add a set. |
| Text | `T` | Click a set or an overlap to add text to it. |

The arrow keys move the selected circle, and `Delete` removes the selection. `Ctrl/Cmd+Z` undoes, `Ctrl/Cmd+Shift+Z` redoes, and `Ctrl/Cmd+Enter` saves.

## How the drawing becomes Mermaid

- Each circle becomes a `set`. Its area becomes the size.
- Each visible overlap becomes a `union`. The overlapping area becomes the size.
- The first text in an overlap becomes the `union` label. Other texts become `text` nodes.
- Text in a circle that is inside another one becomes a `text` node of the inner `set`, because Mermaid draws a `union` label over the name of that set.
- Colors become `style` statements.

A set keeps its original size until you resize its circle. An overlap keeps its original size until you move or resize one of its circles.

An existing label on a `union` of nested sets also stays as it is until you move or resize one of the circles, or put text in one of them. The label then moves below the name of the inner set, and a text color that you wrote for the `union` no longer applies to it.

The color of an inner circle can belong to its overlap with the outer one. If you move the circle out and save, that color is lost.

## Limits

- Mermaid stores sizes, not positions. Obsidian can rotate or mirror your arrangement. The **Result in the note** preview shows the final layout.
- With four or more sets, Obsidian approximates the overlaps.
- If most of a circle is inside another one, Obsidian draws the name of its set at the center of the circle. Text in an overlap that covers the center can then cover the name.
- The editor supports up to 8 sets.
- Comments and directives inside the block move to its top when you save.
- The plugin needs Obsidian 1.15 or later, which draws Mermaid with [Pele](https://github.com/obsidianmd/pele). It reads the circles from Pele's SVG output, so a change to that output can break editing of existing blocks.
- The plugin has been tested on Obsidian 1.16.2 for macOS. It has not been tested on mobile.

## Install from source

The plugin is not in the community plugin directory. To build it, you need Node.js 24 or later.

```sh
git clone https://github.com/s0110w/obsidian-mermaid-venn-editor.git
cd obsidian-mermaid-venn-editor
npm ci
npm run build
```

1. Copy `main.js`, `manifest.json`, and `styles.css` to `.obsidian/plugins/mermaid-venn-editor/` in your vault.
2. Turn on **Mermaid Venn Editor** in **Settings → Community plugins**.

## Test your changes

| Command | What it does |
| --- | --- |
| `npm test` | Tests the conversion with the Pele engine that Obsidian uses. Obsidian does not start. |
| `npm run sandbox` | Opens the plugin in your installed Obsidian, with a separate profile and a sample vault. Your own vaults are not touched. |
| `npm run test:obsidian` | Starts a clean sandbox, drives the editor with mouse and keyboard events, and quits. |

While a sandbox runs, Obsidian listens on a local debugging port without a password, so other programs on your computer can control the sandbox. A sandbox can also disconnect the `obsidian` command-line tool from your own Obsidian. Restart your own Obsidian to connect it again.

The sandbox files are in `.sandbox/`. Delete that folder to start again. To run two sandboxes at once, use a separate clone or worktree for each and set `SANDBOX_PORT` to a free port. On Windows and Linux, set `OBSIDIAN_PATH` to the Obsidian executable. The sandbox has been tested on macOS only.

## License

[MIT](LICENSE)
