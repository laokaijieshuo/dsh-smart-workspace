// 智能工作区 · 浏览器半边（DSH 原生客户端插件，非 ESM，自注册到 __ModuleLoader__）。
// 两件事：
//   1) 在插件详情的原生配置槽位里提供一张「智能工作区」卡片：状态总览、默认工作区开关、
//      参数保存、以及本地向量索引的实时检索 + 按需读取首层文件预览；
//   2) 给 DSH 的 uiWorkspace 服务加一层很薄的「新会话默认工作区」策略：当用户点「新会话」
//      没有指定工作区、且设置里开启了「默认使用智能工作区」时，把目标切到智能工作区。
//      原生工作区选择器、已有会话和其它显式指定工作区的调用都保持原样。
window.__ModuleLoader__.load({
  id: 'dsh-smart-workspace',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useSyncExternalStore } = React

    const PACKAGE = 'dsh-smart-workspace'
    const ROW_ID = 'smart-workspace'
    const API = '/smart-workspace'
    const WORKSPACE_TITLE = '智能工作区'

    function errorText(error) {
      return error instanceof Error ? error.message : String(error)
    }

    async function apiGet(path, signal) {
      let response
      try {
        response = await fetch(API + path, {
          method: 'GET',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
          signal,
        })
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        throw new Error('无法连接智能工作区后端：' + errorText(error))
      }
      let data
      try {
        data = await response.json()
      } catch {
        throw new Error('后端返回了无法解析的响应（HTTP ' + response.status + '）')
      }
      if (!response.ok || data?.ok === false) {
        throw new Error(data?.error || '请求失败（HTTP ' + response.status + '）')
      }
      return data
    }

    // ---- 一个很小的共享状态仓库：卡片和默认工作区策略读同一份状态 ----
    let state = {
      status: null,
      loading: false,
      error: '',
      enabled: false,
      workspaceId: '',
    }
    let inflight = null
    const listeners = new Set()
    function emit(patch) {
      // 每次产生新的不可变快照，useSyncExternalStore 才会感知变化。
      state = { ...state, ...patch }
      for (const listener of [...listeners]) {
        try { listener() } catch { /* 单个监听器失败不影响其它监听器 */ }
      }
    }
    function subscribeState(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    function getState() {
      return state
    }

    function refreshStatus() {
      if (inflight) return inflight
      if (!state.status) emit({ loading: true })
      inflight = apiGet('/api/status')
        .then((status) => {
          emit({
            status,
            loading: false,
            error: '',
            workspaceId: status.workspace?.id || '',
            enabled: Boolean(status.workspace?.id && status.config?.defaultWorkspace),
          })
          return status
        })
        .catch((error) => {
          emit({ loading: false, error: errorText(error) })
          return null
        })
        .finally(() => { inflight = null })
      return inflight
    }

    function defaultWorkspaceTarget(uiWorkspace) {
      if (!uiWorkspace || !uiWorkspace.workspaces?.list?.getSnapshot) return ''
      let target = ''
      if (state.status) {
        if (!state.enabled || !state.workspaceId) return ''
        target = state.workspaceId
      } else {
        // 状态尚未返回的极短窗口：按默认值 true 处理，用标题在原生工作区里找一次。
        const items = uiWorkspace.workspaces.list.getSnapshot().items || []
        target = items.find((item) => item.title === WORKSPACE_TITLE)?.workspaceId || ''
      }
      if (!target) return ''
      const items = uiWorkspace.workspaces.list.getSnapshot().items || []
      return items.some((item) => item.workspaceId === target) ? target : ''
    }

    // ---- 图标（简单内联 SVG，跟随文字颜色） ----
    function Icon({ path, size = 14 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', style: { flex: 'none' },
      }, ...(Array.isArray(path) ? path.map((d, i) => h('path', { key: i, d })) : [h('path', { key: 0, d: path })]))
    }
    const ICON = {
      search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z', 'm20 20-3.5-3.5'],
      folder: ['M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z'],
      tag: ['M20 13.5 13.5 20a2 2 0 0 1-2.8 0L4 13.3V4h9.3l6.7 6.7a2 2 0 0 1 0 2.8Z', 'M8.5 8.5h.01'],
      refresh: ['M20 11a8 8 0 0 0-14.5-4.5L4 8', 'M4 4v4h4', 'M4 13a8 8 0 0 0 14.5 4.5L20 16', 'M20 20v-4h-4'],
      arrow: ['M5 12h14', 'm13 6 6 6-6 6'],
      file: ['M6 3.5h8l4 4V20a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 20V3.5Z', 'M14 3.5V8h4'],
      spark: ['M12 3.5 14 9l5.5 2-5.5 2-2 5.5L10 13l-5.5-2L10 9l2-5.5Z', 'M19 3v3', 'M20.5 4.5h-3'],
    }

    function Toggle({ checked, disabled, busy, onChange, label }) {
      return h('button', {
        type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label,
        disabled: disabled || busy, onClick: onChange,
        className: 'sw-switch' + (checked ? ' sw-switch--on' : ''),
      }, h('span', { className: 'sw-switch__thumb' }))
    }

    function formatTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    }

    function dirNameOf(directory) {
      return String(directory || '').split(/[\\/]/).filter(Boolean).pop() || ''
    }

    const CSS = `
.sw-card{display:flex;flex-direction:column;gap:14px;min-width:0;color:var(--dsw-alias-label-primary);font:inherit;line-height:1.55;}
.sw-card *{box-sizing:border-box;}
.sw-card p{margin:0;}
.sw-hero{display:flex;align-items:flex-start;gap:12px;flex-wrap:wrap;padding:16px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-interactive-bg-hover);}
.sw-hero__icon{display:flex;align-items:center;justify-content:center;width:34px;height:34px;flex:none;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-state-business-primary);border:.5px solid var(--dsw-alias-border-l2);}
.sw-hero__text{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1 1 220px;}
.sw-hero__title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:15px;font-weight:600;line-height:22px;}
.sw-hero__sub{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.sw-pill{display:inline-flex;align-items:center;gap:5px;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:500;line-height:18px;border:.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-3);white-space:nowrap;}
.sw-pill__dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.55;}
.sw-pill--ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);}
.sw-pill--ok .sw-pill__dot{opacity:1;}
.sw-pill--warn{color:var(--dsw-alias-state-business-primary);}
.sw-pill--off{color:var(--dsw-alias-label-tertiary);}
.sw-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background .15s ease,color .15s ease;}
.sw-iconbtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}
.sw-iconbtn:disabled{opacity:.5;cursor:default;}
.sw-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;}
.sw-stat{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);min-width:0;}
.sw-stat__num{font-size:18px;font-weight:600;line-height:24px;font-variant-numeric:tabular-nums;}
.sw-stat__label{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.sw-facts{display:flex;flex-direction:column;gap:0;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);overflow:hidden;}
.sw-fact{display:grid;grid-template-columns:112px minmax(0,1fr);gap:12px;padding:9px 14px;font-size:12px;align-items:start;}
.sw-fact + .sw-fact{border-top:.5px solid var(--dsw-alias-border-l2);}
.sw-fact__k{color:var(--dsw-alias-label-tertiary);}
.sw-fact__v{color:var(--dsw-alias-label-primary);min-width:0;overflow-wrap:anywhere;}
.sw-mono{font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11.5px;}
.sw-section{display:flex;flex-direction:column;gap:10px;padding:14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);min-width:0;}
.sw-section__head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;}
.sw-section__title{display:flex;align-items:center;gap:7px;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary);}
.sw-section__title svg{color:var(--dsw-alias-label-tertiary);}
.sw-section__hint{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-tertiary);}
.sw-default{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:2px 0 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);}
.sw-default__text{display:flex;flex-direction:column;gap:2px;min-width:0;}
.sw-default__title{font-size:13px;font-weight:500;}
.sw-default__hint{font-size:12px;color:var(--dsw-alias-label-tertiary);}
.sw-switch{position:relative;display:inline-flex;align-items:center;width:36px;height:20px;flex:none;padding:2px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);cursor:pointer;transition:background .16s ease,border-color .16s ease;}
.sw-switch__thumb{width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-label-tertiary);transition:transform .16s ease,background .16s ease;}
.sw-switch--on{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);}
.sw-switch--on .sw-switch__thumb{transform:translateX(16px);background:#fff;}
.sw-switch:disabled{opacity:.5;cursor:default;}
.sw-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px;}
.sw-field{display:flex;flex-direction:column;gap:4px;min-width:0;}
.sw-field--wide{grid-column:1 / -1;}
.sw-field__label{font-size:12px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary);}
.sw-field__hint{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);}
.sw-input,.sw-select{width:100%;height:32px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;line-height:1.5;min-width:0;}
.sw-input:focus-visible,.sw-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);}
.sw-input:disabled,.sw-select:disabled{color:var(--dsw-alias-label-tertiary);opacity:.7;}
.sw-input::placeholder{color:var(--dsw-alias-label-tertiary);opacity:.75;}
.sw-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.sw-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l4);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,opacity .15s ease;}
.sw-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);}
.sw-btn:disabled{opacity:.5;cursor:default;}
.sw-btn--primary{background:var(--dsw-alias-state-business-primary);border-color:var(--dsw-alias-state-business-primary);color:#fff;}
.sw-btn--primary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary);opacity:.9;filter:brightness(1.05);}
.sw-btn--small{height:26px;padding:0 9px;font-size:11.5px;}
.sw-note{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-tertiary);}
.sw-note--ok{color:var(--dsw-alias-state-success-primary);}
.sw-note--error{color:var(--dsw-alias-state-error-primary);}
.sw-searchbar{display:flex;gap:8px;align-items:center;}
.sw-searchbar .sw-input{flex:1 1 auto;height:34px;}
.sw-searchbar .sw-select{width:88px;flex:none;height:34px;}
.sw-results{display:flex;flex-direction:column;gap:8px;}
.sw-result{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);min-width:0;}
.sw-result__head{display:flex;align-items:flex-start;gap:8px;justify-content:space-between;}
.sw-result__title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:13px;font-weight:600;line-height:20px;min-width:0;overflow-wrap:anywhere;}
.sw-result__title svg{color:var(--dsw-alias-label-tertiary);}
.sw-score{flex:none;font-size:11px;font-variant-numeric:tabular-nums;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);border:.5px solid var(--dsw-alias-border-l2);line-height:16px;}
.sw-result__dir{font-size:11.5px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere;}
.sw-result__summary{font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;}
.sw-tags{display:flex;flex-wrap:wrap;gap:5px;}
.sw-tag{display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:17px;}
.sw-result__foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.sw-preview{margin-top:2px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);overflow:hidden;}
.sw-preview__head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l2);font-size:11.5px;color:var(--dsw-alias-label-tertiary);}
.sw-preview pre{margin:0;padding:10px;max-height:260px;overflow:auto;font-family:var(--dsw-font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace);font-size:11.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);}
.sw-recent{display:flex;flex-direction:column;gap:0;}
.sw-recent__row{display:flex;align-items:flex-start;gap:10px;padding:8px 0;border-top:.5px solid var(--dsw-alias-border-l2);min-width:0;}
.sw-recent__row:first-child{border-top:0;padding-top:0;}
.sw-recent__row:last-child{padding-bottom:0;}
.sw-recent__main{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1 1 auto;}
.sw-recent__title{font-size:12.5px;font-weight:500;line-height:19px;overflow-wrap:anywhere;}
.sw-recent__meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary);}
.sw-empty{padding:12px;border:.5px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);font-size:12px;color:var(--dsw-alias-label-tertiary);text-align:center;line-height:1.6;}
.sw-foot{display:flex;align-items:flex-start;gap:7px;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary);}
.sw-foot svg{margin-top:2px;}
.sw-card button:focus-visible,.sw-card a:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px;}
@media(max-width:560px){.sw-stats{grid-template-columns:repeat(2,minmax(0,1fr));}.sw-grid{grid-template-columns:1fr;}.sw-fact{grid-template-columns:1fr;gap:2px;}}
`

    // ---- 参数编辑：所有可改项都通过 DSH 原生 configForms 控制器写回，即时生效 ----
    const EDITABLE_KEYS = ['workspaceRoot', 'workspaceTitle', 'tagInterval', 'maxReadChars', 'llmProvider', 'llmModel']
    const FIELD_META = {
      workspaceRoot: { label: '工作区根目录', hint: '新对话的同名子目录建在这里。修改后会注册新的原生工作区，旧目录不会被删除。', placeholder: '例如 D:\\\\智能工作区', wide: true },
      workspaceTitle: { label: '工作区显示名', hint: '原生工作区选择器里看到的名称。', placeholder: WORKSPACE_TITLE },
      tagInterval: { label: '每 N 轮提炼一次词条', hint: '0 = 关闭；词条 1–2 个，存本地索引。', placeholder: '3' },
      maxReadChars: { label: '单次读取字符预算', hint: 'smart_workspace_read 的上限，1000–16000。', placeholder: '4000' },
      llmProvider: { label: '摘要模型 Provider（可选）', hint: '留空 = 跟随当前对话使用的模型。', placeholder: '留空跟随当前对话' },
      llmModel: { label: '摘要模型 Model（可选）', hint: '与 Provider 成对填写；两者留空最省心。', placeholder: '留空跟随当前对话' },
    }

    function buildServed(snap, status) {
      const raw = snap?.value && typeof snap.value === 'object' ? snap.value : {}
      const cfg = status?.config || {}
      const pick = (key, fallback) => (raw[key] !== undefined ? raw[key] : (cfg[key] !== undefined ? cfg[key] : fallback))
      return {
        workspaceRoot: String(pick('workspaceRoot', '') ?? ''),
        workspaceTitle: String(pick('workspaceTitle', WORKSPACE_TITLE) ?? ''),
        tagInterval: Number(pick('tagInterval', 3)),
        maxReadChars: Number(pick('maxReadChars', 4000)),
        llmProvider: String(pick('llmProvider', '') ?? ''),
        llmModel: String(pick('llmModel', '') ?? ''),
        defaultWorkspace: Boolean(pick('defaultWorkspace', true)),
      }
    }

    function draftFromServed(served) {
      return {
        workspaceRoot: served.workspaceRoot,
        workspaceTitle: served.workspaceTitle,
        tagInterval: String(served.tagInterval),
        maxReadChars: String(served.maxReadChars),
        llmProvider: served.llmProvider,
        llmModel: served.llmModel,
      }
    }

    function buildCard(ctx, form) {
      const formSubscribe = form ? (listener) => form.subscribe(listener) : () => {}
      const EMPTY_FORM = { status: 'unavailable', value: undefined, writable: false }
      const formSnapshot = form ? () => form.getSnapshot() : () => EMPTY_FORM

      return function SmartWorkspaceCard(props) {
        const snap = useSyncExternalStore(formSubscribe, formSnapshot)
        const runtime = useSyncExternalStore(subscribeState, getState)
        const status = runtime.status
        const served = buildServed(snap, status)
        const servedKey = JSON.stringify(served)
        const [draft, setDraft] = useState(() => draftFromServed(served))
        const [busy, setBusy] = useState(false)
        const [note, setNote] = useState(null)
        const [query, setQuery] = useState('')
        const [topK, setTopK] = useState('4')
        const [searching, setSearching] = useState(false)
        const [searchState, setSearchState] = useState({ searched: false, results: [], error: '', query: '' })
        const [readingKey, setReadingKey] = useState('')
        const [readState, setReadState] = useState(null)

        useEffect(() => { void refreshStatus() }, [])
        useEffect(() => {
          const onFocus = () => { void refreshStatus() }
          window.addEventListener('focus', onFocus)
          return () => window.removeEventListener('focus', onFocus)
        }, [])
        // 原生配置或其它地方改了值：让草稿重新跟随服务端，避免旧草稿覆盖新设置。
        useEffect(() => { setDraft(draftFromServed(served)) }, [servedKey])

        if (props?.view === 'summary') return null

        const writable = snap.writable !== false && form !== undefined
        const ready = Boolean(status)
        const formUnavailable = !form || snap.status === 'unavailable'
        const dirty = EDITABLE_KEYS.some((key) => String(draft[key]).trim() !== String(served[key]).trim())

        function patchDraft(key, value) {
          setDraft((previous) => ({ ...previous, [key]: value }))
          setNote(null)
        }

        async function toggleDefault() {
          if (busy || !form) return
          setBusy(true); setNote(null)
          try {
            const ok = await form.set('defaultWorkspace', !served.defaultWorkspace)
            if (!ok) throw new Error('DSH 拒绝了这次配置写入')
            setNote({ kind: 'ok', text: !served.defaultWorkspace ? '已开启：新会话默认进入智能工作区。' : '已关闭：新会话将按 DSH 原有规则选择工作区。' })
            setTimeout(() => { void refreshStatus() }, 250)
            setTimeout(() => { void refreshStatus() }, 1200)
          } catch (error) {
            setNote({ kind: 'error', text: '保存失败：' + errorText(error) })
          } finally { setBusy(false) }
        }

        async function saveSettings(event) {
          event?.preventDefault?.()
          if (busy || !form || !dirty) return
          setNote(null)
          const changed = EDITABLE_KEYS.filter((key) => String(draft[key]).trim() !== String(served[key]).trim())
          const next = {}
          for (const key of changed) {
            const value = String(draft[key]).trim()
            if (key === 'workspaceRoot') {
              if (!value) return setNote({ kind: 'error', text: '根目录不能为空。' })
              if (!/^([A-Za-z]:[\\/]|\\\\|\/)/.test(value)) return setNote({ kind: 'error', text: '根目录必须是绝对路径（例如 D:\\智能工作区）。' })
              next[key] = value
            } else if (key === 'workspaceTitle') {
              if (!value) return setNote({ kind: 'error', text: '工作区显示名不能为空。' })
              next[key] = value
            } else if (key === 'tagInterval') {
              const n = Number(value)
              if (!Number.isInteger(n) || n < 0 || n > 50) return setNote({ kind: 'error', text: '词条间隔必须是 0–50 的整数。' })
              next[key] = n
            } else if (key === 'maxReadChars') {
              const n = Number(value)
              if (!Number.isInteger(n) || n < 1000 || n > 16000) return setNote({ kind: 'error', text: '读取预算必须是 1000–16000 的整数。' })
              next[key] = n
            } else {
              next[key] = value
            }
          }
          setBusy(true)
          try {
            for (const key of changed) {
              const ok = await form.set(key, next[key])
              if (!ok) throw new Error('写入 ' + key + ' 被拒绝')
            }
            setDraft(draftFromServed({ ...served, ...next, tagInterval: next.tagInterval ?? served.tagInterval, maxReadChars: next.maxReadChars ?? served.maxReadChars, workspaceRoot: next.workspaceRoot ?? served.workspaceRoot, workspaceTitle: next.workspaceTitle ?? served.workspaceTitle, llmProvider: next.llmProvider ?? served.llmProvider, llmModel: next.llmModel ?? served.llmModel }))
            setNote({ kind: 'ok', text: '设置已保存并即时生效。' })
            setTimeout(() => { void refreshStatus() }, 300)
            setTimeout(() => { void refreshStatus() }, 1000)
            setTimeout(() => { void refreshStatus() }, 2200)
          } catch (error) {
            setNote({ kind: 'error', text: '保存失败：' + errorText(error) })
          } finally { setBusy(false) }
        }

        async function runSearch(event) {
          event?.preventDefault?.()
          const text = query.trim()
          if (!text || searching) return
          setSearching(true)
          setSearchState((previous) => ({ ...previous, error: '' }))
          setReadState(null)
          try {
            const data = await apiGet('/api/search?q=' + encodeURIComponent(text) + '&topK=' + encodeURIComponent(topK))
            setSearchState({ searched: true, results: data.results || [], error: '', query: text })
          } catch (error) {
            setSearchState({ searched: true, results: [], error: errorText(error), query: text })
          } finally { setSearching(false) }
        }

        async function readResult(item) {
          if (readingKey) return
          setReadingKey(item.sessionId)
          setReadState({ key: item.sessionId, loading: true, error: '', data: null })
          try {
            const data = await apiGet('/api/read?sessionId=' + encodeURIComponent(item.sessionId))
            setReadState({ key: item.sessionId, loading: false, error: '', data })
          } catch (error) {
            setReadState({ key: item.sessionId, loading: false, error: errorText(error), data: null })
          } finally { setReadingKey('') }
        }

        const ws = status?.workspace
        const totals = status?.totals || {}
        const recent = status?.recentSessions || []
        const statePill = runtime.loading && !status
          ? h('span', { className: 'sw-pill' }, h('span', { className: 'sw-pill__dot' }), '读取状态中')
          : status?.workspace?.exists
            ? h('span', { className: 'sw-pill sw-pill--ok' }, h('span', { className: 'sw-pill__dot' }), '运行中')
            : h('span', { className: 'sw-pill sw-pill--warn' }, h('span', { className: 'sw-pill__dot' }), '待初始化')

        return h('section', { className: 'sw-card', 'data-smart-workspace': 'config' },
          h('style', null, CSS),
          // Hero
          h('div', { className: 'sw-hero' },
            h('div', { className: 'sw-hero__icon' }, h(Icon, { path: ICON.spark, size: 18 })),
            h('div', { className: 'sw-hero__text' },
              h('div', { className: 'sw-hero__title' }, '智能工作区', statePill,
                status?.config?.defaultWorkspace && ws?.exists ? h('span', { className: 'sw-pill sw-pill--ok' }, '新会话默认') : null),
              h('p', { className: 'sw-hero__sub' }, '对话自动命名 · 同名目录与工作目录切换 · 每 N 轮提炼特征词条 → 本地向量按需查阅'),
            ),
            h('button', { type: 'button', className: 'sw-iconbtn', title: '刷新状态', 'aria-label': '刷新状态', disabled: runtime.loading, onClick: () => { void refreshStatus() } }, h(Icon, { path: ICON.refresh })),
          ),
          runtime.error ? h('p', { className: 'sw-note sw-note--error' }, '状态刷新失败：' + runtime.error) : null,
          (status?.pending || []).length > 0 ? h('p', { className: 'sw-note sw-note--error' }, '有 ' + status.pending.length + ' 个会话首轮处理待重试；下一轮对话或刷新后会继续。') : null,

          // Stats
          h('div', { className: 'sw-stats', 'aria-label': '智能工作区统计' },
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.activeSessions ?? '—'), h('span', { className: 'sw-stat__label' }, '活跃会话')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.sessions ?? '—'), h('span', { className: 'sw-stat__label' }, '累计会话')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.tags ?? '—'), h('span', { className: 'sw-stat__label' }, '特征词条')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num sw-mono', style: { fontSize: 12.5, lineHeight: '24px' } }, status?.vectorModel || '—'), h('span', { className: 'sw-stat__label' }, '本地向量模型')),
          ),

          // Facts
          h('div', { className: 'sw-facts' },
            h('div', { className: 'sw-fact' }, h('span', { className: 'sw-fact__k' }, '根目录'), h('span', { className: 'sw-fact__v sw-mono' }, ws?.path || (ready ? '未注册' : '读取中…'))),
            h('div', { className: 'sw-fact' }, h('span', { className: 'sw-fact__k' }, '原生工作区'), h('span', { className: 'sw-fact__v' }, ws?.exists ? (ws.title + '（' + ws.id + '）') : '尚未在 DSH 工作区列表中注册')),
            h('div', { className: 'sw-fact' }, h('span', { className: 'sw-fact__k' }, '索引说明'), h('span', { className: 'sw-fact__v' }, '384 维本地哈希 n-gram 向量，零下载、完全离线；只编码标题、摘要和词条，不调用模型。')),
          ),

          // Settings
          h('div', { className: 'sw-section' },
            h('div', { className: 'sw-section__head' },
              h('div', { className: 'sw-section__title' }, h(Icon, { path: ICON.spark }), '默认与参数'),
              h('span', { className: 'sw-section__hint' }, formUnavailable ? '原生配置控制器未就绪' : (writable ? '通过 DSH 原生配置保存 · 即时生效' : '当前配置只读')),
            ),
            h('div', { className: 'sw-default' },
              h('div', { className: 'sw-default__text' },
                h('span', { className: 'sw-default__title' }, '新会话默认使用智能工作区'),
                h('span', { className: 'sw-default__hint' }, '只影响未指定工作区的「新会话」；原生工作区选择器里仍可手动选别的目录。'),
              ),
              h(Toggle, { checked: served.defaultWorkspace, disabled: !writable || formUnavailable, busy, onChange: () => { void toggleDefault() }, label: '新会话默认使用智能工作区' }),
            ),
            h('form', { onSubmit: saveSettings },
              h('div', { className: 'sw-grid' },
                EDITABLE_KEYS.map((key) => {
                  const meta = FIELD_META[key]
                  const isNumber = key === 'tagInterval' || key === 'maxReadChars'
                  return h('label', { key, className: 'sw-field' + (meta.wide ? ' sw-field--wide' : '') },
                    h('span', { className: 'sw-field__label' }, meta.label),
                    h('input', {
                      className: 'sw-input', type: isNumber ? 'number' : 'text',
                      value: draft[key], placeholder: meta.placeholder,
                      min: key === 'tagInterval' ? 0 : (key === 'maxReadChars' ? 1000 : undefined),
                      max: key === 'tagInterval' ? 50 : (key === 'maxReadChars' ? 16000 : undefined),
                      step: key === 'maxReadChars' ? 500 : 1,
                      disabled: !writable || formUnavailable || busy,
                      'aria-label': meta.label,
                      onChange: (event) => patchDraft(key, event.target.value),
                    }),
                    h('span', { className: 'sw-field__hint' }, meta.hint),
                  )
                }),
              ),
              h('div', { className: 'sw-actions', style: { marginTop: 10 } },
                h('button', { type: 'submit', className: 'sw-btn sw-btn--primary', disabled: !writable || formUnavailable || busy || !dirty }, busy ? '保存中…' : '保存设置'),
                h('button', { type: 'button', className: 'sw-btn', disabled: busy || !dirty, onClick: () => { setDraft(draftFromServed(served)); setNote(null) } }, '还原'),
                note ? h('span', { className: 'sw-note ' + (note.kind === 'ok' ? 'sw-note--ok' : 'sw-note--error'), role: 'status' }, note.text) : null,
              ),
            ),
          ),

          // Search
          h('div', { className: 'sw-section' },
            h('div', { className: 'sw-section__head' },
              h('div', { className: 'sw-section__title' }, h(Icon, { path: ICON.search }), '实时查阅 · 本地向量索引'),
              h('span', { className: 'sw-section__hint' }, '先筛目录，再按需读取首层文件'),
            ),
            h('form', { className: 'sw-searchbar', onSubmit: runSearch },
              h('input', {
                className: 'sw-input', type: 'search', value: query,
                placeholder: '例如：上次聊的向量检索、报销流程、某个项目名…',
                'aria-label': '检索历史工作区', disabled: !ready || searching,
                onChange: (event) => setQuery(event.target.value),
              }),
              h('select', { className: 'sw-select', value: topK, 'aria-label': '返回数量', disabled: !ready || searching, onChange: (event) => setTopK(event.target.value) },
                h('option', { value: '3' }, 'Top 3'),
                h('option', { value: '4' }, 'Top 4'),
                h('option', { value: '6' }, 'Top 6'),
                h('option', { value: '8' }, 'Top 8'),
              ),
              h('button', { type: 'submit', className: 'sw-btn sw-btn--primary', disabled: !ready || searching || !query.trim() }, searching ? '检索中…' : '检索'),
            ),
            h('p', { className: 'sw-section__hint' }, '只查本地索引，不读取任何文件。结果只包含标题、摘要与特征词条；点「读取首层」才会按字符预算读取该目录第一层的文本文件（不递归子目录）。'),
            searchState.searched
              ? searchState.error
                ? h('p', { className: 'sw-note sw-note--error' }, '检索失败：' + searchState.error)
                : searchState.results.length === 0
                  ? h('div', { className: 'sw-empty' }, '没有找到足够相关的目录。换个关键词，或先在对话里多聊几轮积累词条。')
                  : h('div', { className: 'sw-results' },
                    searchState.results.map((item) => {
                      const isReading = readingKey === item.sessionId
                      const preview = readState && readState.key === item.sessionId ? readState : null
                      return h('article', { key: item.sessionId, className: 'sw-result' },
                        h('div', { className: 'sw-result__head' },
                          h('div', { className: 'sw-result__title' }, h(Icon, { path: ICON.folder }), item.title,
                            item.current ? h('span', { className: 'sw-pill' }, '当前目录') : null),
                          h('span', { className: 'sw-score', title: '本地向量相似度（含少量标题/词条命中加权）' }, '相关度 ' + Number(item.score).toFixed(2)),
                        ),
                        h('div', { className: 'sw-result__dir sw-mono' }, item.directory),
                        item.summary ? h('p', { className: 'sw-result__summary' }, item.summary) : null,
                        (item.tags || []).length > 0 ? h('div', { className: 'sw-tags' }, ...item.tags.map((tag, index) => h('span', { key: index, className: 'sw-tag' }, tag))) : null,
                        h('div', { className: 'sw-result__foot' },
                          h('span', { className: 'sw-note' }, item.model ? '模型 ' + item.model : ''),
                          h('button', { type: 'button', className: 'sw-btn sw-btn--small', disabled: Boolean(readingKey), onClick: () => { void readResult(item) } },
                            h(Icon, { path: ICON.file, size: 12 }), isReading ? '读取中…' : '读取首层'),
                        ),
                        preview ? h('div', { className: 'sw-preview' },
                          preview.loading ? h('div', { className: 'sw-preview__head' }, '正在读取首层文本…') : preview.error
                            ? h('div', { className: 'sw-preview__head', style: { color: 'var(--dsw-alias-state-error-primary)' } }, '读取失败：' + preview.error)
                            : preview.data
                              ? h(React.Fragment, null,
                                h('div', { className: 'sw-preview__head' },
                                  h('span', null, (preview.data.files || []).length + ' 个文件：' + ((preview.data.files || []).join('、') || '无')),
                                  preview.data.truncated ? h('span', { className: 'sw-pill sw-pill--warn' }, '已按预算截断') : null,
                                ),
                                preview.data.content
                                  ? h('pre', null, preview.data.content)
                                  : h('div', { className: 'sw-preview__head' }, '该目录首层没有可读的文本文件（不递归子目录）。'),
                              )
                              : null,
                        ) : null,
                      )
                    }),
                  )
              : null,
          ),

          // Recent (only when no search has been made, to keep the card calm)
          !searchState.searched && recent.length > 0 ? h('div', { className: 'sw-section' },
            h('div', { className: 'sw-section__head' },
              h('div', { className: 'sw-section__title' }, h(Icon, { path: ICON.tag }), '最近沉淀的会话'),
              h('span', { className: 'sw-section__hint' }, '标题、目录与特征词条都保存在插件后端'),
            ),
            h('div', { className: 'sw-recent' },
              recent.slice(0, 6).map((item) => h('div', { key: item.id, className: 'sw-recent__row' },
                h('div', { className: 'sw-recent__main' },
                  h('div', { className: 'sw-recent__title' }, item.title || '未命名会话'),
                  h('div', { className: 'sw-recent__meta' },
                    item.directory ? h('span', { className: 'sw-mono', title: item.directory }, dirNameOf(item.directory)) : h('span', null, '待建目录'),
                    item.model ? h('span', null, '· ' + item.model) : null,
                    item.updatedAt ? h('span', null, '· ' + formatTime(item.updatedAt)) : null,
                    item.titleSource === 'model' ? h('span', { className: 'sw-tag' }, '模型命名') : null,
                  ),
                  (item.tags || []).length > 0 ? h('div', { className: 'sw-tags' }, ...item.tags.slice(-5).map((tag, index) => h('span', { key: index, className: 'sw-tag' }, tag))) : null,
                ),
              )),
            ),
          ) : null,

          // Footer transparency
          h('div', { className: 'sw-foot' },
            h(Icon, { path: ICON.spark, size: 12 }),
            h('span', null, '只在生成标题和每 N 轮词条时调用对话模型（或你指定的模型）；检索、打标签的向量化与文件读取都在本地完成。状态保存在 ',
              h('span', { className: 'sw-mono' }, status?.stateFile || '~/.dsh/smart-workspace/state.json'), '。'),
          ),
        )
      }
    }

    return {
      inject: ['slots', 'configForms', 'uiWorkspace'],
      apply(ctx) {
        const form = ctx.configForms?.get?.(ROW_ID)
        const Card = buildCard(ctx, form)

        // 1) 原生配置槽：插件详情页中本插件的配置卡片。
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: PACKAGE + '#' + ROW_ID,
        }, Card)), 'dsh-smart-workspace: config card')

        // 2) 默认工作区策略：仅包装 uiWorkspace 实例上的 startSession，不改任何全局原型。
        const uiWorkspace = ctx.get('uiWorkspace')
        const MARK = Symbol.for('dsh-smart-workspace.start-session-wrapper')
        let restore = null
        if (uiWorkspace && typeof uiWorkspace.startSession === 'function') {
          if (!uiWorkspace.startSession[MARK]) {
            const original = uiWorkspace.startSession
            const wrapped = function smartWorkspaceDefaultStartSession(workspaceId, options) {
              const hasExplicitIntent = options && (options.prompt !== undefined || options.agentPreset !== undefined)
              if (workspaceId == null && !hasExplicitIntent) {
                const target = defaultWorkspaceTarget(uiWorkspace)
                if (target) return original.call(this, target, options)
              }
              return original.call(this, workspaceId, options)
            }
            wrapped[MARK] = true
            wrapped.__smartWorkspaceOriginal = original
            uiWorkspace.startSession = wrapped
            restore = () => {
              if (uiWorkspace.startSession === wrapped) uiWorkspace.startSession = original
            }
          }
        } else {
          console.warn('[dsh-smart-workspace] uiWorkspace 服务不可用，新会话默认工作区策略未启用。')
        }
        ctx.effect(() => () => { if (typeof restore === 'function') restore() }, 'dsh-smart-workspace: default workspace policy')

        // 3) 配置变化时刷新状态（用户可能用 DSH 原生配置表单，也可能用我们的卡片）。
        if (form) {
          let timer = null
          const unsubscribe = form.subscribe(() => {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => { void refreshStatus() }, 350)
          })
          ctx.effect(() => () => { if (timer) clearTimeout(timer); try { unsubscribe?.() } catch { /* ignore */ } }, 'dsh-smart-workspace: config sync')
        }

        // 4) 先拉一次状态，默认开关和卡片共用。
        void refreshStatus()
      },
    }
  },
})
