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
- To edit a diagram in Reading view, or in a callout in Live Preview, point to it and click the button in its lower corner.

You can open diagrams in callouts, quotes, lists, and popout windows in the same way. [Limits](#limits) lists the exceptions.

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
- Colors become `style` statements.

A set keeps its original size until you resize its circle. An overlap keeps its original size until you move or resize one of its circles.

## Limits

- Mermaid stores sizes, not positions. Obsidian can rotate or mirror your arrangement. The **Result in the note** preview shows the final layout.
- With four or more sets, Obsidian approximates the overlaps.
- The editor supports up to 8 sets.
- Comments and directives inside the block move to its top when you save.
- In Live Preview, a double-click does not open a diagram in a callout, because the first click makes Obsidian show the source. Use the button.
- In Live Preview, Obsidian shows a diagram in a quote as source. Put the cursor in the code block and run the command.
- In Reading view, a diagram in a footnote has no button. Use the command.
- The plugin opens a diagram only if it can tell which code block the diagram comes from. Otherwise the button is missing, or it shows a message. Open the note that contains the code block, put the cursor in the block, and run the command. This happens in two cases:
  - The same callout, quote, or list contains a Mermaid block that Obsidian does not draw, for example in a comment. It can also contain a code block that shows other code fences, or HTML with a `mermaid` class.
  - Another note embeds a part of the note, such as `![[Note#^id]]`, and that part is indented or occurs twice in the note.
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
