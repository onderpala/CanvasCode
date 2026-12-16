# Writing plugins for CanvasCode

A plugin is a folder with a `plugin.json`, a script, a page, or both. No build step, no
restart: the app notices each saved file and reloads only that plugin.

## Start

1. Open the **Plugins** panel (`Ctrl+Shift+P`) and choose **Create plugin**.
2. Say what it should do. **Create with Claude** has your own Claude Code write it in a
   terminal next to your work, and gives it all it needs to know about plugins; **Create a starting point only** gives you a small plugin that works.
3. It is on from the start. **Show folder** opens its files; **Edit files** opens them on the canvas.

You can also make a folder yourself in the plugins folder (**Open folder** in the panel), or
put a link there to a folder you keep elsewhere. [Two examples](../examples/plugins) come with
the app, under **Ready to add**.

## plugin.json

```json
{
  "id": "markdown-preview",
  "name": "Markdown Preview",
  "version": "1.0.0",
  "description": "Shows the selected Markdown file as formatted text.",
  "author": "Your name",
  "api": 1,
  "main": "main.js",
  "panel": "panel.html",
  "panelSize": { "width": 620, "height": 720 },
  "permissions": ["files:read"],
  "network": ["https://api.example.com"]
}
```

| Field | |
|---|---|
| `id` | Required. The same as the name of the folder: small letters, digits and dashes, starting with a letter. |
| `api` | Required. `1`. |
| `main` | A script that runs while the plugin is on: add commands and badges here. |
| `panel` | A page for the plugin's window, which can be on the screen or on the canvas. It only runs while the window is open. |
| `panelSize` | Size of the window at first. |
| `permissions` | `files:read`, `files:edit`, `theme`. Ask for as little as you can: the user sees the list. |
| `network` | Sites the plugin may connect to, such as `https://*.example.com`, or `"*"`. Without it there is no network at all. |

A plugin needs `main`, `panel` or both. When a new version asks for more than before, it waits
until the user agrees.

## What a plugin can do

```js
import { canvas } from '/canvascode.js'

canvas.commands.add({
  id: 'count',
  title: 'Count Words',
  files: ['.md'], // in the right-click menu of these files; leave out for the Plugins menu
  async run([path]) {
    const text = await canvas.files.read(path)
    canvas.notify(`${text.split(/\s+/).filter(Boolean).length} words`)
  },
})
```

| | |
|---|---|
| `canvas.files` | `list()`, `read(path)`, `edit(path, text)`. Reading gives the text in the editor, unsaved edits included. An edit is unsaved too, and can be undone. |
| `canvas.board` | `selection()`, `select(paths)`, `focus(path)`, `hide(paths)`, `show(paths)`, `badge(path, badge)` |
| `canvas.commands` | `add({ id, title, files, run })` |
| `canvas.panel` | `open()`, `close()` |
| `canvas.theme` | `name`, `set({ '--accent': '#e5484d' })` |
| `canvas.on(event, fn)` | `'selection'`, `'edit'`, `'files'`, `'theme'` |
| Others | `notify(text)`, `openLink(url)` |

[`canvascode.d.ts`](../src/plugins/client/canvascode.d.ts) describes each one. Paths are relative
to the opened folder, with `/` between the parts.

## Good to know

- **Looks.** `<link rel="stylesheet" href="/canvascode.css">` gives a page the looks of the app.
  The colours are always there as `--surface`, `--surface-raised`, `--border`, `--text`, `--muted`,
  `--accent`, `--good`, `--warn` and `--bad`, and follow the light and dark theme. Use these
  instead of fixed colours.
- **Start without waiting for an event.** Events tell what changes. Ask for the selection or the
  files once when the page opens.
- **Both parts are separate pages.** The script and the window do not share variables, but do share
  `localStorage` and `BroadcastChannel`.
- **Libraries.** There is no package manager at run time and no loading from a CDN. Put a file
  that works in browsers in the folder and import it with its path, `./lib/name.js`.
- **Text from files is data.** Escape it before using `innerHTML`.
- **Problems** show on the plugin's card and, for plugins made in the app, in `.canvascode/log.txt`.
- **Limits.** The list has the text files on the board: at most 2,000, each up to 400 KB, no images.
  There is no way to create, rename or delete files, run programs, or go to a line. Text on a badge is cut at 8 characters.
  Commands and badges go away when the page that added them reloads or closes, so add those that should stay in `main`.
  `alert`, `confirm`, `prompt` and new windows do not work in a plugin; downloads do.
- **`edit` comes while typing,** up to eight times a second. Wait for a pause before doing something slow.
- The folder `.canvascode` is made by the app and is not part of the plugin. It has this guide, the types, and `BRIEF.md`:
  the API, the rules, examples and your request in one file. Claude gets it with the first message; give it to any
  other assistant you work with.

## How plugins are kept apart

Each plugin runs in frames of its own, with its own origin, and can only use what is described
here. It cannot reach the app's page, the file system, the terminal or other plugins, and cannot
connect to sites that are not in `network`. It can still do harm with what it was given: one with
`files:read` and `network` can send your code to those sites. Install plugins you trust.

## Sharing a plugin

1. Put the folder in a public Git repository, with `plugin.json` at the top.
2. Add a `README.md` with what it does and a picture, and a license.
3. Give the repository the topic `canvascode-plugin` on GitHub, so others can find it.

Others install it with its address, through **Install…**, and get your changes with **Update**.
Raise `version` with each change people should know about.

To have a plugin come with the app as an example, see [CONTRIBUTING.md](../CONTRIBUTING.md).
