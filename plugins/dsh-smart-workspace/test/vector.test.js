import test from 'node:test'
import assert from 'node:assert/strict'
import {
  VECTOR_DIMENSIONS, VECTOR_MODEL, cosineSimilarity, embedText, extractFeatures,
  rankWorkspaces, vectorFingerprint,
} from '../lib/vector.js'

test('向量：固定 384 维、确定性、L2 归一化，空文本为零向量', () => {
  const a = embedText('向量检索与工作区索引')
  const b = embedText('向量检索与工作区索引')
  assert.equal(VECTOR_MODEL, 'hash-ngram-v1')
  assert.equal(a.length, VECTOR_DIMENSIONS)
  assert.deepEqual(a, b)
  const norm = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0))
  assert.ok(Math.abs(norm - 1) < 1e-9, `norm=${norm}`)
  assert.ok(cosineSimilarity(a, a) > 0.999999)
  const empty = embedText('')
  assert.equal(empty.length, VECTOR_DIMENSIONS)
  assert.ok(empty.every((value) => value === 0))
  assert.equal(cosineSimilarity(empty, a), 0)
})

test('向量：非法/不等长输入安全返回 0', () => {
  assert.equal(cosineSimilarity(null, [1]), 0)
  assert.equal(cosineSimilarity([1, 0], [1]), 0)
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0)
  assert.equal(cosineSimilarity([2, 0], [3, 0]), 1)
})

test('向量：语义相近的中文短文本明显比无关文本更接近', () => {
  const query = embedText('栗子账本的向量检索与自动记账')
  const related = embedText('栗子账本 自动记账 数据导入 向量检索')
  const unrelated = embedText('周末去海边露营看日出')
  const relatedScore = cosineSimilarity(query, related)
  const unrelatedScore = cosineSimilarity(query, unrelated)
  assert.ok(relatedScore > unrelatedScore + 0.2, `related=${relatedScore} unrelated=${unrelatedScore}`)
  assert.ok(relatedScore > 0.2, `related=${relatedScore}`)
})

test('向量：英文单词与词形有共享特征，无关主题得分低', () => {
  const query = embedText('vector search for workspace tags')
  const related = embedText('workspace vector search tagging')
  const unrelated = embedText('banana chocolate cookie recipe')
  assert.ok(cosineSimilarity(query, related) > cosineSimilarity(query, unrelated) + 0.15)
  const features = extractFeatures('DSH plugin 智能工作区')
  assert.ok(features.has('w:dsh'))
  assert.ok(features.has('w:plugin'))
  assert.ok(features.has('b:智能'))
  assert.ok(features.has('t:智能工'))
})

test('rankWorkspaces：按向量相似度排序、支持 topK/minScore、空查询不崩溃', () => {
  const candidates = [
    { workspaceId: 'food', title: '周末露营', vector: embedText('周末去海边露营看日出'), updatedAt: '2026-12-24T00:00:00Z' },
    { workspaceId: 'ledger', title: '栗子账本', vector: embedText('栗子账本 自动记账 数据导入 向量检索'), updatedAt: '2026-12-25T00:00:00Z' },
    { workspaceId: 'budget', title: '预算账本', vector: embedText('预算账本 自动记账 向量检索 月度报表'), updatedAt: '2026-12-23T00:00:00Z' },
  ]
  const ranked = rankWorkspaces('自动记账和向量检索', candidates, { topK: 2, minScore: 0.05 })
  assert.equal(ranked.length, 2)
  assert.equal(ranked[0].workspaceId, 'ledger')
  assert.ok(ranked[0].score > ranked[1].score)
  assert.equal(rankWorkspaces('', candidates).length, 3)
  assert.equal(rankWorkspaces('x', candidates, { minScore: 2 }).length, 0)
  assert.equal(rankWorkspaces('x', candidates, { topK: 999 }).length, 3)
  assert.equal(rankWorkspaces('x', [null, { title: 'no id' }]).length, 0)
})

test('vectorFingerprint 提供可读摘要', () => {
  const fingerprint = vectorFingerprint(embedText('智能工作区'))
  assert.match(fingerprint, /^hash-ngram-v1:384d:\d\.\d{3}:[0-9a-f]+$/)
  assert.equal(vectorFingerprint([]), 'empty')
})
