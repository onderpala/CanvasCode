/**
 * What a CanvasCode plugin can do: import { canvas } from '/canvascode.js'
 *
 * Paths are relative to the opened folder, with '/' between the parts, such as
 * 'src/app.ts'. Everything that returns a promise rejects when it is not allowed.
 */

export interface PluginFile {
  path: string
  /** Such as 'typescript' or 'markdown'. */
  language: string
  /** Not shown on the canvas at the moment. */
  hidden: boolean
}

export interface Badge {
  /** A few characters, such as a number. */
  text: string
  /** Shown while the pointer is on it. */
  title?: string
  /** A CSS colour, or one of the app's, such as 'var(--warn)'. */
  color?: string
}

export interface Command {
  /** Unique within the plugin. */
  id: string
  title: string
  /**
   * Endings of files the command is for, such as ['.md'], or ['*'] for all. It is
   * then in the right-click menu of those files. Without this, it is in the
   * Plugins menu.
   */
  files?: string[]
  /** Gets the files that were right-clicked; empty from the Plugins menu. */
  run: (paths: string[]) => void | Promise<void>
}

export interface Canvas {
  files: {
    /** Needs "files:read". */
    list(): Promise<PluginFile[]>
    /** The text as it is in the editor, unsaved edits included. Needs "files:read". */
    read(path: string): Promise<string>
    /** Replace the text in the editor. The user saves it, or undoes it. Needs "files:edit". */
    edit(path: string, text: string): Promise<void>
  }
  /** All of these need "files:read". */
  board: {
    selection(): Promise<string[]>
    select(paths: string[]): Promise<void>
    /** Select a file and move the canvas to it. */
    focus(path: string): Promise<void>
    hide(paths: string[]): Promise<void>
    show(paths: string[]): Promise<void>
    /** A mark next to the name of a file, in the Explorer and on its card. Null removes it. */
    badge(path: string, badge: Badge | null): Promise<void>
  }
  commands: {
    add(command: Command): Promise<void>
  }
  /** The plugin's window, for plugins with a "panel". */
  panel: {
    open(): Promise<void>
    close(): Promise<void>
  }
  theme: {
    readonly name: 'dark' | 'light'
    /** Change colours of the app, such as { '--accent': '#e5484d' }. Needs "theme". */
    set(colours: Record<string, string>): Promise<void>
  }
  /** One line over the canvas. */
  notify(text: string): Promise<void>
  /** Open a web page in the user's browser. Only right after a click or key press. */
  openLink(url: string): Promise<void>
  /** Returns a function that stops listening. */
  on(event: 'selection', listener: (paths: string[]) => void): () => void
  /** Text of a file changed, in the editor or on disk. Needs "files:read". */
  on(event: 'edit', listener: (path: string) => void): () => void
  /** Files were added or removed, or another folder was opened. */
  on(event: 'files', listener: () => void): () => void
  on(event: 'theme', listener: (name: 'dark' | 'light') => void): () => void
}

export const canvas: Canvas
