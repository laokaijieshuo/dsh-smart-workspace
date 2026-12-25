import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, symlink, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { SmartWorkspaceStore } from '../lib/store.js'
import { VECTOR_MODEL } from '../lib/vector.js'
import {
  defineSmartWorkspaceTools, readArea, resolveAreaDirectory, searchAreas,
} from '../lib/tools.js'
import { ensureSmartWorkspace, samePath } from '../lib/workspace.js'

// 测试内可能留下延迟写盘的 store；清理前先等所有 store 的写盘队列结束，
// 避免 Windows 上后台写 state.json 与 rm 临时目录竞态（ENOTEMPTY）。
const openStores = new Set()

function createStore(...args) {
  const store = new SmartWorkspaceStore(...args)
  openStores.add(store)
  return store
}

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-sw-test-'))
  t.after(async () => {
    const stores = [...openStores]
    openStores.clear()
    await Promise.allSettled(stores.map((store) => store.close()))
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 40 })
  })
  return dir
}

test('store：持久化、标题/摘要、词条去重、按模型聚合并重载重建索引', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'smart-workspace', 'state.json')
  const store = createStore(file)
  await store.load()
  assert.equal(store.listSessions().length, 0)

  await store.trackSession({ id: 's1', workspaceId: 'ws1', createdAt: Date.parse('2026-12-25T01:00:00Z') })
  assert.equal(store.getSession('s1').status, 'pending')
  store.setSessionModel('s1', { provider: 'fake', model: 'm1' })
  assert.equal(store.getSession('s1').modelKey, 'fake/m1')
  store.updateSessionTitle('s1', {
    title: '栗子账本', summary: '设计账本', dirName: '栗子账本',
    directory: join(dir, 'root', '栗子账本'), titleSource: 'llm',
  })
  assert.equal(store.getSession('s1').status, 'pending')
  assert.equal(store.getWorkspace('ws1'), undefined, '未激活的会话不进入工作区索引')
  store.setSessionActive('s1')
  assert.equal(store.getSession('s1').status, 'active')

  const added = store.addSessionTags('s1', ['向量检索', '数据导入', '向量检索', 'dsh 插件'], 3)
  assert.deepEqual(added, ['向量检索', '数据导入', 'dsh 插件'])
  const addedAgain = store.addSessionTags('s1', ['DSH 插件', '新词条'], 6)
  assert.deepEqual(addedAgain, ['新词条'], '大小写不敏感去重')
  assert.equal(store.getSession('s1').lastTagTurn, 6)
  assert.equal(store.getSession('s1').tags.length, 4)

  const workspace = store.getWorkspace('ws1')
  assert.ok(workspace.vector.length === 384)
  assert.equal(workspace.models['fake/m1'].provider, 'fake')
  assert.deepEqual(workspace.models['fake/m1'].sessionIds, ['s1'])
  assert.deepEqual(workspace.models['fake/m1'].tags, ['向量检索', '数据导入', 'dsh 插件', '新词条'])

  // 第二个模型/第二个会话
  await store.trackSession({ id: 's2', workspaceId: 'ws1', createdAt: Date.parse('2026-12-25T02:00:00Z') })
  store.setSessionModel('s2', { provider: 'fake', model: 'm2' })
  store.updateSessionTitle('s2', { title: '旅行计划', summary: '五日行程', dirName: '旅行计划', directory: join(dir, 'root', '旅行计划'), titleSource: 'llm' })
  store.setSessionActive('s2')
  store.addSessionTags('s2', ['机票预订', '酒店'], 3)
  assert.deepEqual(Object.keys(store.getWorkspace('ws1').models).sort(), ['fake/m1', 'fake/m2'])
  assert.equal(store.takenDirectoryNames().has('旅行计划'), true)
  await store.flush()

  const raw = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(raw.version, 1)
  assert.equal(raw.vectorModel, VECTOR_MODEL)
  assert.equal(raw.sessions.s1.tags[2].text, 'dsh 插件')

  // 重新加载：workspaces 是派生索引，应从 sessions 重建
  const reloaded = createStore(file)
  await reloaded.load()
  assert.equal(reloaded.listSessions().length, 2)
  assert.equal(reloaded.getWorkspace('ws1').models['fake/m2'].tags[0], '机票预订')
  assert.ok(reloaded.getSession('s1').tags[3].text === '新词条')
  assert.ok(reloaded.getSession('s2').directory.endsWith('旅行计划'))
  await reloaded.close()
})

test('store：边界值与错误状态', async (t) => {
  const dir = await tempDir(t)
  const store = createStore(join(dir, 'state.json'))
  await store.load()
  await store.trackSession({ id: 's1', workspaceId: 'ws1' })
  assert.equal(store.updateSessionTitle('missing', { title: 'x' }), undefined)
  assert.equal(store.setSessionActive('missing'), undefined)
  store.setSessionError('s1', 'x'.repeat(1000))
  assert.equal(store.getSession('s1').lastError.length, 500)
  assert.equal(store.addSessionTags('missing', ['a'], 3)[0], undefined)
  store.updateWorkspaceMeta({ rootDirectory: 'D:\\root', workspaceId: 'ws1', workspaceTitle: '新名字' })
  assert.equal(store.state.workspaceTitle, '新名字')
  assert.equal(store.addSessionTags('s1', ['  ', ' 有效 '], 3)[0], '有效')
  await store.flush()
  await store.close()
  // close 之后不再接受写盘
  await store.scheduleSave()
})

test('store：损坏的状态文件会备份并重建，不阻断插件', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'state.json')
  await writeFile(file, '{ not valid json', 'utf8')
  const warnings = []
  const store = createStore(file, { logger: { warn: (message) => warnings.push(message) } })
  await store.load()
  assert.equal(store.listSessions().length, 0)
  assert.equal(warnings.length, 1)
  const files = await readdir(dir)
  assert.ok(files.some((name) => name.startsWith('state.json.corrupt-')))
})

test('store：旧向量模型触发重建并标记保存；草稿不进入状态', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'state.json')
  await writeFile(file, JSON.stringify({
    version: 1, vectorModel: 'old-model', rootDirectory: 'D:\\root', workspaceId: 'ws1',
    sessions: {
      s1: {
        id: 's1', workspaceId: 'ws1', status: 'active', title: '旧会话', summary: '', dirName: '旧会话',
        directory: 'D:\\root\\旧会话', modelKey: 'p/m', provider: 'p', model: 'm', tags: [{ text: '旧词条', turn: 3, at: '' }],
      },
    },
  }), 'utf8')
  const store = createStore(file)
  await store.load()
  assert.equal(store.state.vectorModel, VECTOR_MODEL)
  assert.equal(store.getWorkspace('ws1').vector.length, 384)
  await store.flush()
  const saved = JSON.parse(await readFile(file, 'utf8'))
  assert.equal(saved.vectorModel, VECTOR_MODEL)
  assert.ok(store.getWorkspace('ws1'))
})

test('searchAreas：向量排序、标签/标题命中加权、当前会话标记与阈值', async (t) => {
  const dir = await tempDir(t)
  const store = createStore(join(dir, 'state.json'))
  await store.load()
  async function add(id, title, summary, tags, model = 'm') {
    await store.trackSession({ id, workspaceId: 'ws1' })
    store.setSessionModel(id, { provider: 'fake', model })
    store.updateSessionTitle(id, { title, summary, dirName: title, directory: join(dir, 'root', title), titleSource: 'llm' })
    store.setSessionActive(id)
    store.addSessionTags(id, tags, 3)
  }
  await add('ledger', '栗子账本第一版方案', '设计栗子账本的自动记账与数据导入', ['栗子账本', '数据导入'])
  await add('travel', '旅行计划', '规划海边露营与机票酒店', ['旅行计划', '机票预订'], 'm2')
  await add('pending', '', '', [], 'm3')
  store.setSessionError('pending', 'x')
  // 让 pending 回到 pending 状态（updateTitle 不改状态，但为了严谨直接改 session）
  store.getSession('pending').status = 'pending'

  const top = searchAreas(store, '栗子账本的数据导入', { topK: 4, currentSessionId: 'ledger' })
  assert.equal(top[0].sessionId, 'ledger')
  assert.equal(top[0].current, true)
  assert.equal(top[0].model, 'fake/m')
  assert.equal(top.some((item) => item.sessionId === 'travel'), false)
  assert.equal(top.some((item) => item.sessionId === 'pending'), false)
  assert.ok(top[0].score > 0.04)
  assert.ok(sizeOfVectorInSnapshot(store) === 384)

  const all = searchAreas(store, '旅行计划', { topK: 1 })
  assert.equal(all.length, 1)
  assert.equal(all[0].sessionId, 'travel')
  assert.equal(all[0].current, false)
  assert.deepEqual(searchAreas(store, '   '), [])
  assert.deepEqual(searchAreas(store, 'qqqqzzzzxxxxvvvv'), [])
  assert.equal(searchAreas(store, '栗子账本', { topK: 999 }).length >= 1, true)
})

function sizeOfVectorInSnapshot(store) {
  // snapshot 仅用于调试，recentSessions 不暴露向量；这里从内存派生索引确认维度。
  return store.getWorkspace('ws1').vector.length
}

test('readArea：只读根目录直接子目录的第一层文本，不递归、跳过隐藏/二进制/超大文件', async (t) => {
  const base = await tempDir(t)
  const root = join(base, 'root')
  const area = join(root, '栗子账本')
  await mkdir(join(area, 'nested'), { recursive: true })
  await writeFile(join(area, 'README.md'), '# 栗子账本\n第一层说明', 'utf8')
  await writeFile(join(area, 'notes.txt'), '账单导入规则', 'utf8')
  await writeFile(join(area, 'nested', 'secret.md'), 'SECRET_NESTED', 'utf8')
  await writeFile(join(area, '.hidden'), 'HIDDEN', 'utf8')
  await writeFile(join(area, 'image.png'), 'PNGDATA', 'utf8')
  await writeFile(join(area, 'binary.dat'), Buffer.from([0x61, 0x00, 0x62]))
  await writeFile(join(area, 'big.txt'), 'x'.repeat(300 * 1024), 'utf8')
  await mkdir(join(base, 'outside'), { recursive: true })
  await writeFile(join(base, 'outside', 'outside.md'), 'OUTSIDE', 'utf8')
  await rm(join(root, 'empty'), { recursive: true, force: true })
  await mkdir(join(root, 'empty'), { recursive: true })
  await writeFile(join(root, 'top.md'), 'ROOT_FILE', 'utf8')

  const store = createStore(join(base, 'state.json'))
  await store.load()
  await store.trackSession({ id: 's1', workspaceId: 'ws1' })
  store.updateSessionTitle('s1', { title: '栗子账本', summary: '', dirName: '栗子账本', directory: area, titleSource: 'llm' })
  store.setSessionActive('s1')

  const all = await readArea(store, root, { directory: '栗子账本', maxChars: 4000 })
  assert.deepEqual(all.files, ['notes.txt', 'README.md'])
  assert.equal(all.directoryName, '栗子账本')
  assert.ok(all.content.includes('第一层说明'))
  assert.ok(all.content.includes('账单导入规则'))
  assert.ok(!all.content.includes('SECRET_NESTED'))
  assert.ok(!all.content.includes('HIDDEN'))
  assert.ok(!all.content.includes('PNGDATA'))
  assert.ok(!all.content.includes('ROOT_FILE'))
  assert.ok(!all.content.includes('OUTSIDE'))
  assert.equal(all.truncated, false)

  const byId = await readArea(store, root, { sessionId: 's1', maxChars: 4000 })
  assert.deepEqual(byId.files, ['notes.txt', 'README.md'])

  const tiny = await readArea(store, root, { directory: '栗子账本', maxChars: 50 })
  assert.equal(tiny.truncated, true)
  assert.equal(tiny.files.length >= 1, true)
  assert.ok(tiny.content.length <= 50 + 80, `budget overshoot: ${tiny.content.length}`)

  const empty = await readArea(store, root, { directory: 'empty', maxChars: 4000 })
  assert.deepEqual(empty.files, [])
  assert.equal(empty.content, '')
  assert.equal(empty.truncated, false)

  await assert.rejects(() => readArea(store, root, { sessionId: 'missing' }), /找不到该会话/)
  await assert.rejects(() => readArea(store, root, { title: '栗子账本' }), /请提供 directory/)
})

test('resolveAreaDirectory：只允许直接子目录，阻止根目录/嵌套目录/.. 越界/文件', async (t) => {
  const base = await tempDir(t)
  const root = join(base, 'root')
  await mkdir(join(root, 'good', 'nested'), { recursive: true })
  await mkdir(join(base, 'outside'), { recursive: true })
  await writeFile(join(root, 'file.md'), 'x', 'utf8')
  await writeFile(join(root, 'good', 'nested', 'x.md'), 'x', 'utf8')

  const ok = await resolveAreaDirectory(root, 'good')
  assert.ok(samePath(ok.realTarget, join(root, 'good')))
  const abs = await resolveAreaDirectory(root, join(root, 'good'))
  assert.ok(samePath(abs.realTarget, join(root, 'good')))

  await assert.rejects(() => resolveAreaDirectory(root, '.'), /根目录本身/)
  await assert.rejects(() => resolveAreaDirectory(root, root), /根目录本身/)
  await assert.rejects(() => resolveAreaDirectory(root, 'good/nested', join(root, 'good', 'nested')), /直接子目录/)
  await assert.rejects(() => resolveAreaDirectory(root, '../outside'), /直接子目录/)
  await assert.rejects(() => resolveAreaDirectory(root, 'file.md'), /直接子目录|不是目录/)
  await assert.rejects(() => resolveAreaDirectory(root, 'missing'), /目标目录不存在/)
  await assert.rejects(() => resolveAreaDirectory(join(base, 'missing-root'), 'good'), /根目录不存在/)
  await assert.rejects(() => resolveAreaDirectory(root, ''), /请提供/)

  try {
    await symlink(join(base, 'outside'), join(root, 'link-out'), 'junction')
  } catch {
    // Windows 上创建 junction 可能需要权限；失败时跳过该断言，其余越界用例仍覆盖逻辑。
  }
  if (await stat(join(root, 'link-out')).then(() => true, () => false)) {
    await assert.rejects(() => resolveAreaDirectory(root, 'link-out'), /直接子目录/)
  }
})

test('defineSmartWorkspaceTools：schema、execute、render、字符预算与失败返回', async (t) => {
  const base = await tempDir(t)
  const root = join(base, 'root')
  const area = join(root, '栗子账本')
  await mkdir(area, { recursive: true })
  await writeFile(join(area, 'README.md'), '栗子账本说明：支持账单导入与统计。', 'utf8')
  const store = createStore(join(base, 'state.json'))
  await store.load()
  await store.trackSession({ id: 's1', workspaceId: 'ws1' })
  store.setSessionModel('s1', { provider: 'fake', model: 'm1' })
  store.updateSessionTitle('s1', { title: '栗子账本', summary: '记账工具', dirName: '栗子账本', directory: area, titleSource: 'llm' })
  store.setSessionActive('s1')
  store.addSessionTags('s1', ['栗子账本', '数据导入'], 3)

  let maxReadChars = 4000
  const [searchTool, readTool] = defineSmartWorkspaceTools({
    store,
    getRuntime: () => ({ root, config: { maxReadChars } }),
  })
  assert.equal(searchTool.name, 'smart_workspace_search')
  assert.equal(readTool.name, 'smart_workspace_read')
  assert.equal(searchTool.parameters.required[0], 'query')
  assert.equal(readTool.parameters.properties.maxChars.maximum, 16000)

  const exec = { agent: { id: 's1' } }
  const search = await searchTool.execute({ query: '栗子账本的账单导入', topK: 3 }, exec)
  assert.equal(search.ok, true)
  assert.equal(search.results[0].sessionId, 's1')
  assert.equal(search.results[0].current, true)
  assert.deepEqual(search.results[0].tags, ['栗子账本', '数据导入'])
  assert.match(searchTool.output.render({}, search)[0].text, /栗子账本/)
  assert.equal(searchTool.output.render({}, search)[0].type, 'text')

  const emptyQuery = await searchTool.execute({ query: '   ' }, exec)
  assert.equal(emptyQuery.ok, false)
  assert.deepEqual(emptyQuery.results, [])
  const miss = await searchTool.execute({ query: 'qqqqzzzzxxxxvvvv' }, exec)
  assert.equal(miss.ok, true)
  assert.deepEqual(miss.results, [])
  assert.match(searchTool.output.render({}, miss)[0].text, /没有找到/)

  const read = await readTool.execute({ directory: '栗子账本' }, exec)
  assert.equal(read.ok, true)
  assert.deepEqual(read.files, ['README.md'])
  assert.ok(read.content.includes('账单导入'))
  assert.match(readTool.output.render({}, read)[0].text, /目录：/)
  assert.equal(readTool.output.render({}, { ok: false, summary: '失败' })[0].text, '失败')

  maxReadChars = 1000
  const blocked = await readTool.execute({ directory: '../outside', maxChars: 16000 }, exec)
  assert.equal(blocked.ok, false)
  assert.deepEqual(blocked.files, [])
  assert.equal(blocked.directory, '')
  assert.match(blocked.summary, /直接子目录/)

  const clamped = await readTool.execute({ sessionId: 's1', maxChars: 500 }, exec)
  assert.equal(clamped.ok, true)
  assert.deepEqual(clamped.files, ['README.md'])
})

test('ensureSmartWorkspace：创建/复用原生工作区、置顶、沿用已有名称、拒绝文件根目录', async (t) => {
  const base = await tempDir(t)
  const root = join(base, 'root')
  const warnings = []
  const workspace = (id, title, path) => ({ id, title, path })
  const other = workspace('other', '其他', join(base, 'other'))
  const list = [other]
  const registry = {
    async resolveByPath(path) {
      return list.find((item) => samePath(item.path, path))
    },
    async create(path, title) {
      const item = workspace(`ws-${list.length + 1}`, title, path)
      list.push(item)
      return item
    },
    list: () => [...list],
    async insertBefore(id, beforeId) {
      const index = list.findIndex((item) => item.id === id)
      const before = list.findIndex((item) => item.id === beforeId)
      if (index >= 0 && before >= 0) {
        const [item] = list.splice(index, 1)
        list.splice(before, 0, item)
      }
    },
  }
  const ctx = { workspaceRegistry: registry }
  const created = await ensureSmartWorkspace(ctx, { root, title: '智能工作区', defaultWorkspace: true }, { warn: (m) => warnings.push(m) })
  assert.equal(created.created, true)
  assert.equal(created.title, '智能工作区')
  assert.equal(list[0].id, created.id, '默认工作区应置于原生列表首位')
  assert.equal(warnings.length, 0)

  const again = await ensureSmartWorkspace(ctx, { root, title: '智能工作区', defaultWorkspace: true }, { warn: (m) => warnings.push(m) })
  assert.equal(again.created, false)
  assert.equal(again.id, created.id)
  assert.equal(list.filter((item) => item.path === created.path).length, 1)

  // 同名路径已存在但标题不同：DSH 原生注册表不支持改名，应沿用现名并告警
  await ensureSmartWorkspace(ctx, { root, title: '别的名字', defaultWorkspace: false }, { warn: (m) => warnings.push(m) })
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /不支持改名/)

  // 根目录是普通文件时明确失败
  const fileRoot = join(base, 'afile')
  await writeFile(fileRoot, 'x', 'utf8')
  await assert.rejects(() => ensureSmartWorkspace(ctx, { root: fileRoot, title: 'x' }), /不是文件夹/)
  await assert.rejects(() => ensureSmartWorkspace({}, { root, title: 'x' }), /workspaceRegistry/)
})

test('samePath 对 Windows 路径大小写与斜杠不敏感', () => {
  assert.equal(samePath('D:\\Root\\A', 'd:/root/a'), process.platform === 'win32')
  assert.equal(samePath('', 'D:\\root'), false)
  assert.equal(samePath('D:\\a', 'D:\\b'), false)
})

// 避免 dirname 在部分平台未使用告警（同时验证路径解析）
test('路径工具基础：join/dirname 对测试根目录一致', () => {
  assert.equal(dirname(join('a', 'b', 'c')), join('a', 'b'))
})
