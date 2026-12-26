import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, symlink, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { SmartWorkspaceStore } from '../lib/store.js'
import { VECTOR_MODEL } from '../lib/vector.js'
import {
  defineSmartWorkspaceTools, enrichSearchResults, readArea, resolveAreaDirectory, searchAreas,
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

  const vectorBeforeTags = store.getWorkspace('ws1').vector
  const added = store.addSessionTags('s1', ['向量检索', '数据导入', '向量检索', 'dsh 插件'], 3)
  assert.deepEqual(added, ['向量检索', '数据导入', 'dsh 插件'])
  const addedAgain = store.addSessionTags('s1', ['DSH 插件', '新词条'], 6)
  assert.deepEqual(addedAgain, ['新词条'], '大小写不敏感去重')
  assert.notEqual(store.getWorkspace('ws1').vector, vectorBeforeTags, '标题/词条变化后重新计算工作区向量')
  assert.equal(store.getSession('s1').lastTagTurn, 6)
  assert.equal(store.getSession('s1').tags.length, 4)

  const workspace = store.getWorkspace('ws1')
  assert.ok(workspace.vector.length === 384)
  const workspaceVector = workspace.vector
  store.setSessionModel('s1', { provider: 'fake', model: 'm1' })
  assert.equal(store.getWorkspace('ws1').vector, workspaceVector, '仅模型元数据变化时复用已算好的工作区向量')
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

test('homes 可读：搜索同时给出标题目录与实际 home；sessionId / home 路径可读，链接缺失自动回退，越界仍拒绝', async (t) => {
  const base = await tempDir(t)
  const root = join(base, 'root')
  const outside = join(base, 'outside')
  const homes = join(root, '.smart-workspace', 'homes')
  const homeLinked = join(homes, 's-linked')
  const homeMissing = join(homes, 's-missing')
  const homeEvil = join(homes, 's-evil')
  const titleLinked = join(root, '股市速览单页PPT生成')
  const titleMissing = join(root, '家庭账本方案')
  await mkdir(join(homeLinked, 'renders'), { recursive: true })
  await mkdir(homeMissing, { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(join(homeLinked, 'page-01.svg'), '<svg>股市速览第一页</svg>', 'utf8')
  await writeFile(join(homeLinked, 'spec.md'), '单页 PPT 大纲', 'utf8')
  await writeFile(join(homeLinked, 'renders', 'secret.svg'), 'SECRET_NESTED', 'utf8')
  await writeFile(join(outside, 'outside.md'), 'OUTSIDE_SECRET', 'utf8')
  await writeFile(join(homeMissing, 'ledger.md'), '# 家庭账本\n第一层记录', 'utf8')

  let linked = true
  try { await symlink(homeLinked, titleLinked, 'junction') } catch { linked = false }
  const store = createStore(join(base, 'state.json'))
  await store.load()
  await store.trackSession({ id: 's-linked', workspaceId: 'ws1', home: homeLinked })
  await store.trackSession({ id: 's-missing', workspaceId: 'ws1', home: homeMissing })
  store.updateSessionTitle('s-linked', {
    title: '股市速览单页PPT生成', summary: '生成股市速览单页 PPT。', dirName: '股市速览单页PPT生成', directory: titleLinked, titleSource: 'llm',
  })
  store.addSessionTags('s-linked', ['股市速览', '单页PPT'], 3)
  store.setSessionActive('s-linked')
  store.updateSessionTitle('s-missing', {
    title: '家庭账本方案', summary: '设计家庭账本。', dirName: '家庭账本方案', directory: titleMissing, titleSource: 'llm',
  })
  store.addSessionTags('s-missing', ['家庭账本', '收支记录'], 3)
  store.setSessionActive('s-missing')

  // 索引/状态都持久化了真实物理 home。
  assert.equal(store.getSession('s-linked').home, homeLinked)
  assert.equal(store.getWorkspace('ws1').sessions['s-linked'].homeDirectory, homeLinked)
  const found = searchAreas(store, '股市速览 单页PPT', { topK: 3 })
  assert.equal(found[0].sessionId, 's-linked')
  assert.ok(samePath(found[0].directory, titleLinked))
  assert.ok(samePath(found[0].homeDirectory, homeLinked))
  assert.equal('available' in found[0], false, 'searchAreas 排序阶段不探测文件系统')
  const foundView = await enrichSearchResults(store, root, found)
  assert.equal(foundView[0].available, true)
  const old = searchAreas(store, '家庭账本 收支记录', { topK: 3 })
  assert.equal(old[0].sessionId, 's-missing')
  assert.ok(samePath(old[0].homeDirectory, homeMissing))
  assert.ok(samePath(store.getWorkspace('ws1').sessions['s-linked'].home, homeLinked), '聚合索引也保留 home')

  // 旧版遗留：既无受管 home、根下标题目录也不存在。搜索仍可召回，但必须明确标记为不可读，界面不再给「读取首层」。
  const ghostDir = join(root, '旧版失效目录')
  await store.trackSession({ id: 's-ghost', workspaceId: 'ws1' })
  store.updateSessionTitle('s-ghost', {
    title: '旧版失效目录', summary: '旧版本遗留的失效条目。', dirName: '旧版失效目录', directory: ghostDir, titleSource: 'llm',
  })
  store.setSessionActive('s-ghost')
  store.addSessionTags('s-ghost', ['失效目录'], 3)
  const ghost = searchAreas(store, '失效目录', { topK: 8 })
  assert.equal(ghost[0].sessionId, 's-ghost')
  assert.equal('available' in ghost[0], false, '搜索排序不等同于可读性结论')
  const ghostView = await enrichSearchResults(store, root, ghost)
  assert.equal(ghostView[0].available, false, '仅由 topK 补全阶段给出不可读标记')

  // 根下存在用户自己的同名真实目录（与受管 home 冲突）：不能被当作会话入口，搜索回退到真实 home，目录原样保留。
  const conflictHome = join(root, '.smart-workspace', 'homes', 's-conflict')
  const conflictTitle = join(root, '冲突保留的账本')
  await mkdir(conflictHome, { recursive: true })
  await mkdir(conflictTitle, { recursive: true })
  await writeFile(join(conflictHome, 'mine.md'), '真实会话产物', 'utf8')
  await writeFile(join(conflictTitle, 'mine.txt'), '用户自己的目录', 'utf8')
  await store.trackSession({ id: 's-conflict', workspaceId: 'ws1', home: conflictHome })
  store.updateSessionTitle('s-conflict', {
    title: '冲突保留的账本', summary: '验证同名真实目录冲突时的安全回退。', dirName: '冲突保留的账本', directory: conflictTitle, titleSource: 'llm',
  })
  store.addSessionTags('s-conflict', ['同名冲突'], 3)
  store.setSessionActive('s-conflict')
  const enrichedConflict = await enrichSearchResults(store, root, searchAreas(store, '冲突保留的账本', { topK: 1 }))
  assert.equal(enrichedConflict[0].sessionId, 's-conflict')
  assert.ok(samePath(enrichedConflict[0].directory, conflictHome), '同名真实目录冲突时 directory 回退为真实 home')
  assert.ok(samePath(enrichedConflict[0].homeDirectory, conflictHome))
  assert.equal(enrichedConflict[0].entryAvailable, false)
  assert.equal(enrichedConflict[0].available, true)
  assert.equal(await readFile(join(conflictTitle, 'mine.txt'), 'utf8'), '用户自己的目录', '不覆盖用户同名目录')

  // 标题入口缺失：搜索/工具展示和读取都回退到真实 home，不再给出不存在的目录。
  const enrichedMissing = await enrichSearchResults(store, root, searchAreas(store, '家庭账本 收支记录', { topK: 1 }))
  assert.equal(enrichedMissing[0].sessionId, 's-missing')
  assert.ok(samePath(enrichedMissing[0].directory, homeMissing), '入口缺失时 directory 回退为真实 home')
  assert.equal(enrichedMissing[0].entryAvailable, false)
  assert.equal(enrichedMissing[0].available, true)

  // 根下标题链接存在：按 sessionId、标题目录、home 绝对路径、两种相对写法都读到同一物理目录。
  if (linked) {
    const bySession = await readArea(store, root, { sessionId: 's-linked', maxChars: 4000 })
    assert.ok(samePath(bySession.directory, titleLinked))
    assert.ok(samePath(bySession.homeDirectory, homeLinked))
    assert.deepEqual(bySession.files, ['page-01.svg', 'spec.md'])
    assert.ok(bySession.content.includes('股市速览第一页'))
    assert.ok(!bySession.content.includes('SECRET_NESTED'), '只读一层，不进 renders')
    const byTitle = await readArea(store, root, { directory: titleLinked, maxChars: 4000 })
    assert.deepEqual(byTitle.files, ['page-01.svg', 'spec.md'])
    assert.ok(samePath(byTitle.homeDirectory, homeLinked))
    const byAbs = await readArea(store, root, { directory: homeLinked, maxChars: 4000 })
    assert.deepEqual(byAbs.files, ['page-01.svg', 'spec.md'])
    assert.ok(samePath(byAbs.homeDirectory, homeLinked))
    const byAlias = await readArea(store, root, { directory: '.smart-workspace/homes/s-linked', maxChars: 4000 })
    assert.deepEqual(byAlias.files, ['page-01.svg', 'spec.md'])
    const byShort = await readArea(store, root, { directory: 'homes/s-linked', maxChars: 4000 })
    assert.deepEqual(byShort.files, ['page-01.svg', 'spec.md'])
    const parsedDirect = await resolveAreaDirectory(root, '.smart-workspace/homes/s-linked')
    assert.ok(samePath(parsedDirect.homeDirectory, homeLinked))
    assert.equal(parsedDirect.isHome, true)
  }

  // 根下标题链接缺失：按 sessionId 或索引里的标题目录读取都要回退到 home，而不是报「目录不存在」。
  const fallbackBySession = await readArea(store, root, { sessionId: 's-missing', maxChars: 4000 })
  assert.deepEqual(fallbackBySession.files, ['ledger.md'])
  assert.ok(fallbackBySession.content.includes('第一层记录'))
  assert.ok(samePath(fallbackBySession.homeDirectory, homeMissing))
  const fallbackByTitle = await readArea(store, root, { directory: titleMissing, maxChars: 4000 })
  assert.deepEqual(fallbackByTitle.files, ['ledger.md'])
  assert.ok(samePath(fallbackByTitle.homeDirectory, homeMissing))
  assert.ok(samePath(fallbackByTitle.directory, homeMissing), '链接不存在时展示真实可读的 home 路径')

  // 安全边界：隐藏目录本身、homes 根、home 嵌套目录仍拒绝；home 下的外链也不能越界。
  await assert.rejects(readArea(store, root, { directory: '.smart-workspace' }), /隐藏工作目录/)
  await assert.rejects(readArea(store, root, { directory: '.smart-workspace/homes' }), /homes 根目录/)
  await assert.rejects(readArea(store, root, { directory: 'homes/s-linked/renders' }), /嵌套子目录/)
  await assert.rejects(readArea(store, root, { directory: join(homeLinked, 'renders') }), /嵌套子目录/)
  let evil = true
  try { await symlink(outside, homeEvil, 'junction') } catch { evil = false }
  if (evil) {
    await assert.rejects(readArea(store, root, { directory: homeEvil }), /受管会话目录|链接不能/)
    assert.equal(await stat(homeEvil).then(() => true, () => false), true)
  }
  await assert.rejects(readArea(store, root, { directory: outside }), /直接子目录|受管会话目录/)

  // 工具层：搜索文本展示目录入口/实际存储及回退；read 支持 home 绝对路径并返回 homeDirectory。
  const [searchTool, readTool] = defineSmartWorkspaceTools({ store, getRuntime: () => ({ root, config: { maxReadChars: 4000 } }) })
  const search = await searchTool.execute({ query: '股市速览 单页PPT', topK: 3 }, { agent: { id: 's-missing' } })
  const searchText = searchTool.output.render({}, search)[0].text
  assert.ok(search.results[0].homeDirectory)
  if (linked) {
    assert.equal(search.results[0].entryAvailable, true)
    assert.match(searchText, /目录：.*股市速览单页PPT生成/)
    assert.match(searchText, /sessionId=s-linked/)
    assert.ok(!searchText.includes('实际存储：'), '入口正常时不再重复打印实际存储路径')
  }
  const fallbackSearch = await searchTool.execute({ query: '家庭账本 收支记录', topK: 1 }, {})
  assert.equal(fallbackSearch.results[0].entryAvailable, false)
  assert.ok(samePath(fallbackSearch.results[0].directory, homeMissing))
  const fallbackSearchText = searchTool.output.render({}, fallbackSearch)[0].text
  assert.match(fallbackSearchText, /实际存储：.*回退/)
  assert.ok(!fallbackSearchText.includes(titleMissing), '不再把不存在的入口路径交给模型')
  const conflictSearch = await searchTool.execute({ query: '冲突保留的账本', topK: 1 }, {})
  assert.equal(conflictSearch.results[0].entryAvailable, false)
  assert.ok(samePath(conflictSearch.results[0].directory, conflictHome))
  const ghostResult = await searchTool.execute({ query: '失效目录', topK: 8 }, {})
  assert.equal(ghostResult.results[0].available, false)
  assert.match(searchTool.output.render({}, ghostResult)[0].text, /旧版遗留条目，目录不可读/)
  const readHome = await readTool.execute({ directory: homeLinked, maxChars: 4000 }, {})
  assert.equal(readHome.ok, true)
  assert.deepEqual(readHome.files, ['page-01.svg', 'spec.md'])
  assert.ok(samePath(readHome.homeDirectory, homeLinked))
  const readHomeText = readTool.output.render({}, readHome)[0].text
  assert.ok(readHomeText.includes(`目录：${homeLinked}`), '直接按 home 路径读取时展示真实物理目录')
  if (linked) {
    const readLinked = await readTool.execute({ sessionId: 's-linked', maxChars: 4000 }, {})
    const readLinkedText = readTool.output.render({}, readLinked)[0].text
    assert.ok(readLinkedText.includes(`目录：${titleLinked}`), '按 sessionId 读取时展示标题目录')
    assert.ok(!readLinkedText.includes('实际目录：'), '读取文本不再重复输出实际目录，homeDirectory 仍保留在结构化结果中')
    assert.ok(samePath(readLinked.homeDirectory, homeLinked))
  }
  const readFallback = await readTool.execute({ sessionId: 's-missing', maxChars: 4000 }, {})
  assert.equal(readFallback.ok, true)
  assert.deepEqual(readFallback.files, ['ledger.md'])
  assert.ok(samePath(readFallback.homeDirectory, homeMissing))
})

test('searchAreas：向量缓存随标题/摘要/词条变化失效，查询结果不陈旧', async (t) => {
  const dir = await tempDir(t)
  const store = createStore(join(dir, 'state.json'))
  await store.load()
  const add = async (id, title, summary, tags) => {
    await store.trackSession({ id, workspaceId: 'ws1' })
    store.updateSessionTitle(id, { title, summary, dirName: title, directory: join(dir, title), titleSource: 'llm' })
    if (tags?.length) store.addSessionTags(id, tags, 3)
    store.setSessionActive(id)
  }
  await add('s-travel', '旅行计划', '五日行程与机票酒店', ['机票预订', '行程'])
  await add('s-project', '项目排期', '整理本周任务与里程碑', ['周报整理'])

  const before = searchAreas(store, '账单导入 分类', { topK: 4 })
  assert.equal(before.length, 0, '无关会话不进入结果')
  assert.equal(searchAreas(store, '机票酒店', { topK: 4 })[0].sessionId, 's-travel')

  // 标题/摘要/词条变化应让缓存失效：同一个 store 立即搜到新主题。
  store.updateSessionTitle('s-project', {
    title: '账单导入方案', summary: '设计账单导入与自动分类', dirName: '账单导入方案', directory: join(dir, '账单导入方案'), titleSource: 'llm',
  })
  store.addSessionTags('s-project', ['账单导入', '分类'], 3)
  const afterTitle = searchAreas(store, '账单导入 分类', { topK: 4 })
  assert.equal(afterTitle[0].sessionId, 's-project')
  assert.ok(afterTitle[0].score > 0.2)

  // 仅新增词条也要触发重算。
  await add('s-weather', '周末安排', '周末出门前的准备', [])
  assert.equal(searchAreas(store, '量子计算', { topK: 4 }).some((item) => item.sessionId === 's-weather'), false)
  store.addSessionTags('s-weather', ['量子计算'], 3)
  assert.equal(searchAreas(store, '量子计算', { topK: 4 })[0].sessionId, 's-weather')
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

test('forgetSession：只删向量索引（摘要/词条清空、移出检索与聚合），真实目录与文件保留，重载后仍保持', async (t) => {
  const dir = await tempDir(t)
  const file = join(dir, 'smart-workspace', 'state.json')
  const root = join(dir, 'root')
  const store = createStore(file)
  await store.load()
  await store.trackSession({ id: 's1', workspaceId: 'ws1' })
  store.setSessionModel('s1', { provider: 'fake', model: 'm1' })
  const folder = join(root, '栗子账本')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'note.md'), 'keep me', 'utf8')
  store.updateSessionTitle('s1', {
    title: '栗子账本', summary: '设计栗子账本', dirName: '栗子账本', directory: folder, titleSource: 'llm',
  })
  store.setSessionActive('s1')
  store.addSessionTags('s1', ['栗子账本', '数据导入'], 3)
  await store.trackSession({ id: 's2', workspaceId: 'ws1' })
  store.updateSessionTitle('s2', {
    title: '旅行计划', summary: '规划海边露营', dirName: '旅行计划', directory: join(root, '旅行计划'), titleSource: 'llm',
  })
  store.setSessionActive('s2')
  store.addSessionTags('s2', ['旅行计划'], 3)
  await store.flush()

  assert.equal(searchAreas(store, '栗子账本 数据导入', { topK: 4 }).some((item) => item.sessionId === 's1'), true)
  assert.ok(store.getWorkspace('ws1').sessions.s1)

  const forgotten = store.forgetSession('s1')
  assert.equal(forgotten.indexed, false)
  assert.ok(forgotten.forgottenAt)
  assert.equal(forgotten.summary, '')
  assert.deepEqual(forgotten.tags, [])
  assert.equal(forgotten.lastTagTurn, 0)
  assert.equal(forgotten.title, '栗子账本', '标题与目录名保留，仅用于目录归属')
  assert.equal(forgotten.directory, folder)
  assert.equal(searchAreas(store, '栗子账本 数据导入', { topK: 4 }).some((item) => item.sessionId === 's1'), false)
  assert.equal(store.getWorkspace('ws1').sessions.s1, undefined)
  assert.equal(store.getWorkspace('ws1').models['fake/m1'], undefined)
  assert.ok(store.getWorkspace('ws1').sessions.s2, '其它会话的索引不受影响')
  assert.equal(store.takenDirectoryNames().has('栗子账本'), true, '目录名仍被占用，避免新会话撞名')
  assert.equal(await readFile(join(folder, 'note.md'), 'utf8'), 'keep me', '真实文件夹与文件未被触碰')
  assert.equal(store.forgetSession('missing'), undefined)
  const again = store.forgetSession('s1')
  assert.equal(again.indexed, false, '重复删除幂等')
  assert.equal(again.forgottenAt, forgotten.forgottenAt, '重复删除不刷新时间')

  await store.flush()
  const reloaded = createStore(file)
  await reloaded.load()
  assert.equal(reloaded.getSession('s1').indexed, false)
  assert.deepEqual(reloaded.getSession('s1').tags, [])
  assert.ok(reloaded.getSession('s1').forgottenAt.length > 0)
  assert.equal(searchAreas(reloaded, '栗子账本 数据导入', { topK: 4 }).some((item) => item.sessionId === 's1'), false)
  assert.equal(reloaded.getWorkspace('ws1').sessions.s1, undefined)
  assert.equal(searchAreas(reloaded, '旅行计划', { topK: 4 }).some((item) => item.sessionId === 's2'), true)
})
