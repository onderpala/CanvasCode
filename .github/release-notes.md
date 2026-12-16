## What's new

- **Linux downloads**, next to the ones for Windows.
- **Claude Code in a window.** Press `Ctrl+J` to run your own Claude Code inside CanvasCode, connected to the canvas: it knows which files you selected, and the canvas shows the file it is working on. Needs [Claude Code](https://code.claude.com/docs) installed.
- **See what changed.** Files changed by Claude or another program are listed and highlighted. Compare before and after side by side, then keep or undo each file.
- **Sign in to GitHub** with your own account to open your repositories, private ones too: *File → Open from GitHub…*
- **Git panel** (`Ctrl+Shift+G`): branches, commit, pull and push. Claude can write the commit message. Needs [git](https://git-scm.com) installed.
- **Commit kept changes by itself**, and push them: two settings in the Git panel, off until you turn them on.

## Download for Windows

- **CanvasCode-Setup** installs the app, with a Start menu entry. No administrator rights needed.
- **CanvasCode-Portable** is a single file that runs without installing. It takes a little longer to start.

You do not need Node.js or npm. Git and Claude Code are only needed for the features that use them. 64-bit Windows 10 or 11.

The files are not signed with a paid certificate, so Windows may show "Windows protected your PC" the first time. Choose **More info**, then **Run anyway**. `SHA256SUMS.txt` lets you check the download.

## Download for Linux

- **The .deb file** is for Ubuntu 22.04, Debian 12 and newer, and systems based on them: `sudo apt install ./canvascode_*_amd64.deb`
- **The .AppImage file** is for other distributions and runs without installing: allow it to run with `chmod +x CanvasCode-*.AppImage`, then open it.

64-bit Intel and AMD computers.

## Good to know

This is an early version. It edits the real files in the folder you open, so keep your work in git or another backup.

Known issue: on PCs without a working graphics driver (some virtual machines and remote desktops), a white box can appear on the canvas. If you see one, turn off **GPU Canvas** in the Plugins panel.
