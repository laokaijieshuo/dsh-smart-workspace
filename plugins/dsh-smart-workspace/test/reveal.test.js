import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { lstat, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureSessionHome, homeForSession, HIDDEN_DIR, linkTitleDirectory } from '../lib/session-home.js'
import { openInFileManager, resolveEntryDisplay, resolveRevealTarget } from '../lib/reveal.js'

async function rootFixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'dsh-sw-reveal-'))
  const root = join(base, '智能工作区')
  await mkdir(root, { recursive: true })
  t.after(async () => { await rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 40 }) })
  return { base, root }
}

test('reveal：优先打开根目录下的标题入口，并同时返回物理 home', async (t) => {
  const { root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-title')
  const title = join(root, '季度复盘')
  await linkTitleDirectory(root, 's-title', title)
  const target = await resolveRevealTarget({ root, sessionId: 's-title', entry: { title: '季度复盘', directory: title, home } })
  assert.equal(target.kind, 'title')
  assert.equal(target.path, title)
  assert.equal(target.homeDirectory, home)
  assert.equal(target.title, '季度复盘')
  assert.equal(target.sessionId, 's-title')
})

test('reveal：标题入口被删但 home 仍在时自动补回链接，用户仍能从根目录按标题找到', async (t) => {
  const { root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-heal')
  const title = join(root, '账本方案')
  await linkTitleDirectory(root, 's-heal', title)
  await rm(title, { recursive: true, force: true })
  await assert.rejects(stat(title))
  const target = await resolveRevealTarget({ root, sessionId: 's-heal', entry: { title: '账本方案', directory: title, home } })
  assert.equal(target.kind, 'title')
  assert.equal(target.path, title)
  assert.equal((await stat(home)).isDirectory(), true)
  // 自愈后是真实可达的目录（junction/symlink），且不会覆盖同名的真实目录
  assert.equal((await stat(title)).isDirectory(), true)
})

test('reveal：同名真实目录已存在时自愈失败不破坏它，仍回退到受管 home', async (t) => {
  const { root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-conflict')
  const title = join(root, '已有目录')
  await mkdir(title)
  await writeFile(join(title, 'mine.txt'), 'keep me', 'utf8')
  const target = await resolveRevealTarget({ root, sessionId: 's-conflict', entry: { title: '已有目录', directory: title, home } })
  assert.equal(target.kind, 'home', '用户同名真实目录不是该会话的产物入口')
  assert.equal(target.path, home, '必须回退到该会话受管 home，不能打开错误的同名目录')
  assert.equal((await stat(title)).isDirectory(), true, '已有的真实目录没有被替换成链接')
  assert.equal((await lstat(title)).isSymbolicLink(), false, '真实目录没有被改成 junction')
  assert.equal(await readFileText(join(title, 'mine.txt')), 'keep me')
})

test('reveal：指向别处的链接不算入口；resolveEntryDisplay 只读回退、不补建链接', async (t) => {
  const { base, root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-wrong-link')
  const other = join(base, '别处目录')
  await mkdir(other)
  const title = join(root, '被改指的入口')
  await symlink(other, title, 'junction')
  const entry = { title: '被改指的入口', directory: title, home }
  const target = await resolveRevealTarget({ root, sessionId: 's-wrong-link', entry, heal: false })
  assert.equal(target.kind, 'home')
  assert.equal(target.path, home)

  await rm(title, { recursive: true, force: true })
  const display = await resolveEntryDisplay({ root, sessionId: 's-wrong-link', entry })
  assert.equal(display.entryAvailable, false)
  assert.equal(display.available, true)
  assert.equal(display.directory, home, '入口缺失时展示实际存储')
  assert.equal(display.homeDirectory, home)
  assert.equal(await stat(title).then(() => true, () => false), false, '只读展示不能擅自创建链接')

  // 用户主动打开时才自愈：恢复根下入口并指向真实 home。
  const healed = await resolveRevealTarget({ root, sessionId: 's-wrong-link', entry })
  assert.equal(healed.kind, 'title')
  assert.equal(healed.path, title)
  const shown = await resolveEntryDisplay({ root, sessionId: 's-wrong-link', entry })
  assert.equal(shown.entryAvailable, true)
  assert.equal(shown.directory, title)
})

test('reveal：伪造为其他会话的 home 不会被采信', async (t) => {
  const { root } = await rootFixture(t)
  const otherHome = await ensureSessionHome(root, 'someone-else')
  const entry = { title: '冒名', directory: '', home: otherHome }
  await assert.rejects(resolveRevealTarget({ root, sessionId: 'victim', entry }), (error) => error.status === 409)
  const display = await resolveEntryDisplay({ root, sessionId: 'victim', entry })
  assert.equal(display.available, false)
  assert.equal(display.entryAvailable, false)
})

async function readFileText(path) {
  const { readFile } = await import('node:fs/promises')
  return readFile(path, 'utf8')
}

test('reveal：没有标题入口但受管 home 存在时回退到 home；旧版遗留会话给出可理解错误', async (t) => {
  const { root } = await rootFixture(t)
  const home = await ensureSessionHome(root, 's-home-only')
  const target = await resolveRevealTarget({ root, sessionId: 's-home-only', entry: { title: '只有 home', directory: '', home } })
  assert.equal(target.kind, 'home')
  assert.equal(target.path, home)
  assert.equal(target.homeDirectory, home)

  await assert.rejects(resolveRevealTarget({ root, sessionId: 'missing', entry: undefined }), (error) => error.status === 404 && /没有找到这个会话的目录记录/.test(error.message))
  await assert.rejects(resolveRevealTarget({
    root, sessionId: 's-old', entry: { title: '旧记录', directory: join(root, '不存在的老目录'), home: join(HIDDEN_DIR, 'homes', 's-old') },
  }), (error) => error.status === 409 && /没有可打开的产物目录/.test(error.message))
})

test('reveal：拒绝状态里的越界路径，绝不打开根目录之外或隐藏存储父目录', async (t) => {
  const { base, root } = await rootFixture(t)
  const outside = join(base, '外部目录')
  await mkdir(outside)
  const escapedEntry = { title: '越界', directory: outside, home: outside }
  await assert.rejects(resolveRevealTarget({ root, sessionId: 'evil', entry: escapedEntry }), /没有可打开的产物目录/)
  // directory 看起来在根下但通过 junction 指向根外：同样不可作为标题入口
  const home = await ensureSessionHome(root, 's-link-out')
  const trap = join(root, '指向外面')
  await symlink(outside, trap, 'junction')
  const target = await resolveRevealTarget({ root, sessionId: 's-link-out', entry: { title: '链接越界', directory: trap, home } })
  assert.equal(target.kind, 'home')
  assert.equal(target.path, home)
  // home 字段被伪造为另一个非受管目录时不会被采信
  await assert.rejects(resolveRevealTarget({ root, sessionId: 'evil2', entry: { title: '伪造 home', directory: '', home: outside } }), /没有可打开的产物目录/)
  // 根路径本身不是「直接子目录入口」
  await assert.rejects(resolveRevealTarget({ root, sessionId: 'evil3', entry: { title: 'root', directory: root, home: '' } }), /没有可打开的产物目录/)
})

function fakeSpawn(outcome = 'spawn') {
  const calls = []
  const state = { unrefed: false }
  const spawnImpl = (command, args, options) => {
    const child = new EventEmitter()
    child.unref = () => { state.unrefed = true }
    calls.push({ command, args, options })
    process.nextTick(() => child.emit(outcome, outcome === 'error' ? new Error('spawn ENOENT') : undefined))
    return child
  }
  return { spawnImpl, calls, state }
}

test('openInFileManager：按平台选择 explorer.exe / open / xdg-open，参数数组传递不过 shell', async () => {
  const target = 'C:\\工作区\\标题目录'
  const win = fakeSpawn()
  assert.deepEqual(await openInFileManager(target, { platform: 'win32', spawnImpl: win.spawnImpl }), { command: 'explorer.exe', path: target })
  assert.deepEqual(win.calls, [{ command: 'explorer.exe', args: [target], options: { detached: true, stdio: 'ignore', windowsHide: false } }])
  assert.equal(win.state.unrefed, true)

  const mac = fakeSpawn()
  assert.equal((await openInFileManager('/tmp/a b', { platform: 'darwin', spawnImpl: mac.spawnImpl })).command, 'open')
  assert.deepEqual(mac.calls[0].args, ['/tmp/a b'])
  const linux = fakeSpawn()
  assert.equal((await openInFileManager('/tmp/x', { platform: 'linux', spawnImpl: linux.spawnImpl })).command, 'xdg-open')
  assert.deepEqual(linux.calls[0].args, ['/tmp/x'])
})

test('openInFileManager：拒绝相对路径，正确传播同步/异步启动错误', async () => {
  await assert.rejects(openInFileManager('relative\\dir', { platform: 'win32', spawnImpl: fakeSpawn().spawnImpl }), /绝对路径/)
  await assert.rejects(openInFileManager('', { platform: 'win32', spawnImpl: fakeSpawn().spawnImpl }), /绝对路径/)
  await assert.rejects(openInFileManager('/tmp/x', { platform: 'linux', spawnImpl: () => { throw new Error('boom') } }), /boom/)
  await assert.rejects(openInFileManager('/tmp/x', { platform: 'linux', spawnImpl: fakeSpawn('error').spawnImpl }), /spawn ENOENT/)
})
