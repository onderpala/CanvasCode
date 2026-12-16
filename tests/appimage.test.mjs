import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'

const { outputFiles } = await build({ entryPoints: ['electron/appimage.ts'], bundle: true, format: 'esm', write: false })
const { leaveAppImage } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)

test('programs started from an AppImage get the environment of the system', () => {
  const env = {
    APPDIR: '/tmp/.mount_x', APPIMAGE: '/home/a/x.AppImage', HOME: '/home/a',
    PATH: '/tmp/.mount_x:/tmp/.mount_x/usr/sbin:/usr/bin:/tmp/.mount_xy/bin',
    LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib', XDG_DATA_DIRS: '/tmp/.mount_x/usr/share/::/usr/share/',
  }
  leaveAppImage(env)
  assert.deepEqual(env, { HOME: '/home/a', PATH: '/usr/bin:/tmp/.mount_xy/bin', XDG_DATA_DIRS: '/usr/share/' })
  const plain = { PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib' }
  leaveAppImage(plain)
  assert.deepEqual(plain, { PATH: '/usr/bin', LD_LIBRARY_PATH: '/opt/lib' })
})
