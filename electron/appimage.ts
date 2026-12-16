const OWN_VARIABLES = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD']

/**
 * An AppImage puts its own folders first in PATH, LD_LIBRARY_PATH and others. The
 * app has used them by now; passed on, programs such as Claude Code, git and the
 * browser would load libraries from inside the AppImage.
 */
export function leaveAppImage(env: NodeJS.ProcessEnv): void {
  const dir = env.APPDIR
  if (!dir) return
  for (const name of ['PATH', 'LD_LIBRARY_PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    const kept = (env[name] ?? '').split(':').filter((part) => part && part !== dir && !part.startsWith(`${dir}/`))
    if (kept.length > 0) env[name] = kept.join(':')
    else delete env[name]
  }
  for (const name of OWN_VARIABLES) delete env[name]
}
