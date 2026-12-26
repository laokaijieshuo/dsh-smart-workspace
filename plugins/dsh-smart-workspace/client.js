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
    const PANEL_ID = 'smart-workspace'
    const SETTINGS_SECTION_ID = 'dsh-smart-workspace'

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

    async function apiPost(path, body, signal) {
      let response
      try {
        response = await fetch(API + path, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(body || {}),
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

    async function writeClipboard(text) {
      const value = String(text || '')
      if (!value) throw new Error('没有可复制的路径')
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(value)
          return
        }
      } catch { /* 某些浏览器/权限设置下退回 execCommand */ }
      const area = document.createElement('textarea')
      area.value = value
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.top = '-1000px'
      area.style.opacity = '0'
      document.body.appendChild(area)
      let copied = false
      try {
        area.focus()
        area.select()
        copied = document.execCommand('copy')
      } finally {
        area.remove()
      }
      if (!copied) throw new Error('浏览器不允许写入剪贴板，请手动选中路径复制')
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
      info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 11v5', 'M12 8h.01'],
      copy: ['M9 9h10v11H9z', 'M5 15V4.5h10'],
      external: ['M14 4h6v6', 'M20 4l-9 9', 'M10 5H5V19h14v-5'],
      check: ['m5 12.5 4.2 4.2L19 7'],
      trash: ['M4 7h16', 'M9 7V4.5h6V7', 'M6.5 7l.8 12.5h9.4L17.5 7', 'M10 11v5', 'M14 11v5'],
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

    function pathsDiffer(left, right) {
      const normalize = (value) => String(value || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()
      return Boolean(left && right && normalize(left) !== normalize(right))
    }

    // 左侧主导航（sidebar.panellist）对应的主面板页面。页面自己承担纵向滚动，
    // 内容列与 DSH 的插件页对齐为 960px，卡片本身仍由 buildCard 渲染。
    const PANEL_CSS = `
.sw-panel-page{display:flex;flex:1;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base,#f7f7f8);color:var(--dsw-alias-label-primary,#111114);}
.sw-panel-scroll{flex:1;min-width:0;min-height:0;overflow:auto;scrollbar-gutter:stable;}
.sw-panel-content{box-sizing:border-box;max-width:calc(960px + 2 * clamp(24px, 4vw, 48px));min-height:100%;margin:0 auto;padding:28px clamp(24px, 4vw, 48px) 48px;}
.sw-bundle-config{scroll-margin-top:14px;}
@media(max-width:767px){.sw-panel-content{padding:20px 20px 36px;}}
`

    const CSS = `
.sw-card{
  --sw-ink:#111114;--sw-body:#1d1d1f;--sw-titanium:#63636a;--sw-tertiary:#707078;
  --sw-hair:rgba(17,17,20,.07);--sw-hair-strong:rgba(17,17,20,.12);
  --sw-jade:#1a9e6f;--sw-jade-ink:#0f7a54;--sw-jade-wash:rgba(26,158,111,.11);
  --sw-ember:#d9480f;--sw-ember-wash:rgba(217,72,15,.08);
  --sw-tile:#f4f4f6;--sw-glass:rgba(255,255,255,.56);
  --sw-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display","PingFang SC","Segoe UI Variable","Segoe UI","Microsoft YaHei",sans-serif;
  --sw-mono:ui-monospace,"SF Mono","SFMono-Regular",Menlo,Consolas,"Cascadia Mono",monospace;
  position:relative;isolation:isolate;display:flex;flex-direction:column;gap:12px;min-width:0;
  padding:20px;border-radius:32px;color:var(--sw-ink);font-family:var(--sw-font);line-height:1.5;
  color-scheme:light;letter-spacing:-.005em;overflow:clip;
  background:
    radial-gradient(120% 90% at 0% 0%,#e4ecf4 0%,rgba(228,236,244,0) 52%),
    radial-gradient(90% 80% at 100% 0%,#e3f0ea 0%,rgba(227,240,234,0) 48%),
    radial-gradient(90% 80% at 88% 100%,#f1eeea 0%,rgba(241,238,234,0) 52%),
    linear-gradient(150deg,#f7f8fa 0%,#eef1f5 100%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.88),0 24px 56px -36px rgba(17,17,20,.28);
}
.sw-card *{box-sizing:border-box;}
.sw-card p{margin:0;}
.sw-card .sw-mono{font-family:var(--sw-mono);font-size:11.5px;letter-spacing:0;}

/* Hero — the one floating Liquid Glass surface at the top of the stack. */
.sw-hero{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:14px 16px;border-radius:24px;
  background:var(--sw-glass);border:1px solid rgba(255,255,255,.78);
  -webkit-backdrop-filter:blur(24px) saturate(170%);backdrop-filter:blur(24px) saturate(170%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.95),inset 0 -1px 0 rgba(255,255,255,.28),0 12px 32px -22px rgba(17,17,20,.28);}
.sw-hero__icon{display:flex;align-items:center;justify-content:center;width:46px;height:46px;flex:none;border-radius:14px;color:#fff;
  background:linear-gradient(150deg,#34343a 0%,#151518 58%,#111114 100%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.24),inset 0 -1px 0 rgba(0,0,0,.35),0 8px 18px -10px rgba(17,17,20,.55);}
.sw-hero__text{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 260px;}
.sw-hero__eyebrow{font-size:10px;font-weight:600;line-height:14px;letter-spacing:.15em;color:var(--sw-tertiary);text-transform:uppercase;}
.sw-hero__title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:22px;font-weight:650;line-height:30px;letter-spacing:-.025em;color:var(--sw-ink);}
.sw-hero__sub{margin-top:1px;font-size:13px;line-height:19px;color:var(--sw-titanium);letter-spacing:0;}
.sw-pill{display:inline-flex;align-items:center;gap:5px;height:23px;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:550;line-height:21px;letter-spacing:0;
  border:1px solid rgba(17,17,20,.08);background:rgba(255,255,255,.58);color:var(--sw-titanium);white-space:nowrap;}
.sw-hero__title .sw-pill{font-size:11px;height:22px;}
.sw-pill__dot{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.6;flex:none;}
.sw-pill--ok{color:var(--sw-jade-ink);background:var(--sw-jade-wash);border-color:rgba(26,158,111,.14);}
.sw-pill--ok .sw-pill__dot{background:var(--sw-jade);opacity:1;box-shadow:0 0 0 3px rgba(26,158,111,.12);}
.sw-pill--warn{color:var(--sw-ember);background:var(--sw-ember-wash);border-color:rgba(217,72,15,.14);}
.sw-pill--off{color:var(--sw-tertiary);}
.sw-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;flex:none;border-radius:50%;cursor:pointer;color:var(--sw-ink);
  border:1px solid rgba(255,255,255,.85);background:rgba(255,255,255,.5);
  -webkit-backdrop-filter:blur(16px) saturate(160%);backdrop-filter:blur(16px) saturate(160%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.95),0 4px 12px -8px rgba(17,17,20,.28);
  transition:background .18s ease,transform .18s ease,color .18s ease;}
.sw-iconbtn:hover:not(:disabled){background:rgba(255,255,255,.82);}
.sw-iconbtn:active:not(:disabled){transform:scale(.94);}
.sw-iconbtn:disabled{opacity:.45;cursor:default;}

/* Calm, inline notices. */
.sw-banner{display:flex;align-items:flex-start;gap:8px;padding:10px 14px;border-radius:14px;font-size:12.5px;line-height:1.55;letter-spacing:0;}
.sw-banner svg{flex:none;margin-top:2px;}
.sw-banner--error{color:var(--sw-ember);background:var(--sw-ember-wash);border:1px solid rgba(217,72,15,.12);}
.sw-banner--warn{color:#9a5a20;background:rgba(241,238,234,.72);border:1px solid rgba(17,17,20,.06);}
.sw-banner--ok{color:var(--sw-jade-ink);background:var(--sw-jade-wash);border:1px solid rgba(26,158,111,.14);}

/* Four quiet metric cards — content layer, never glass. */
.sw-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;}
.sw-stat{display:flex;flex-direction:column;gap:3px;min-width:0;padding:15px 16px 14px;border-radius:20px;
  background:rgba(255,255,255,.88);border:1px solid rgba(255,255,255,.92);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.98),0 10px 22px -20px rgba(17,17,20,.24);}
.sw-stat__num{display:block;font-size:27px;font-weight:640;line-height:33px;letter-spacing:-.035em;color:var(--sw-ink);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.sw-stat__num--model{font-family:var(--sw-mono);font-size:12px;font-weight:500;line-height:33px;letter-spacing:-.01em;color:#3a3a3c;}
.sw-stat__label{font-size:12px;line-height:17px;font-weight:500;color:var(--sw-tertiary);letter-spacing:0;}

/* Workspace facts — a single white content card with hairline rows. */
.sw-facts{display:flex;flex-direction:column;border-radius:22px;overflow:hidden;background:rgba(255,255,255,.88);border:1px solid rgba(255,255,255,.92);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.98),0 10px 22px -22px rgba(17,17,20,.22);}
.sw-fact{display:grid;grid-template-columns:112px minmax(0,1fr);gap:14px;padding:11px 18px;align-items:baseline;font-size:12.5px;line-height:1.55;letter-spacing:0;}
.sw-fact + .sw-fact{border-top:1px solid var(--sw-hair);}
.sw-fact__k{color:var(--sw-tertiary);font-weight:500;}
.sw-fact__v{color:var(--sw-body);min-width:0;overflow-wrap:anywhere;}

/* Settings + search live on separate white content cards. */
.sw-section{display:flex;flex-direction:column;gap:14px;min-width:0;padding:20px;border-radius:24px;
  background:rgba(255,255,255,.88);border:1px solid rgba(255,255,255,.94);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.98),0 16px 34px -28px rgba(17,17,20,.26);}
.sw-section__head{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;flex-wrap:wrap;}
.sw-section__title{display:flex;align-items:center;gap:10px;font-size:17px;font-weight:640;line-height:24px;letter-spacing:-.018em;color:var(--sw-ink);}
.sw-section__icon{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex:none;border-radius:9px;color:#fff;background:linear-gradient(150deg,#333339,#111114);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 4px 10px -6px rgba(17,17,20,.42);}
.sw-section__hint{font-size:12px;line-height:1.5;color:var(--sw-tertiary);letter-spacing:0;}

/* Default-workspace switch row as an inset tile. */
.sw-default{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:13px 15px;border-radius:17px;background:var(--sw-tile);border:1px solid rgba(17,17,20,.035);}
.sw-default__text{display:flex;flex-direction:column;gap:2px;min-width:0;}
.sw-default__title{font-size:14.5px;font-weight:600;line-height:21px;letter-spacing:-.01em;color:var(--sw-ink);}
.sw-default__hint{font-size:12px;line-height:17px;color:var(--sw-tertiary);letter-spacing:0;}
.sw-switch{position:relative;display:inline-flex;align-items:center;width:44px;height:27px;flex:none;padding:2px;border-radius:999px;cursor:pointer;
  border:1px solid rgba(17,17,20,.08);background:#d7d8dd;box-shadow:inset 0 1px 2px rgba(17,17,20,.1);transition:background .2s ease,border-color .2s ease;}
.sw-switch__thumb{display:block;width:21px;height:21px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(17,17,20,.22),0 0 0 .5px rgba(17,17,20,.08);transition:transform .22s cubic-bezier(.3,.7,.4,1),background .2s ease;}
.sw-switch--on{background:var(--sw-ink);border-color:var(--sw-ink);box-shadow:inset 0 1px 2px rgba(0,0,0,.35),0 3px 8px -5px rgba(17,17,20,.45);}
.sw-switch--on .sw-switch__thumb{transform:translateX(17px);}
.sw-switch:disabled{opacity:.42;cursor:default;}

/* Native form controls, restyled as soft Apple fields. */
.sw-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px;}
.sw-field{display:flex;flex-direction:column;gap:5px;min-width:0;}
.sw-field--wide{grid-column:1 / -1;}
.sw-field__label{font-size:12.5px;font-weight:600;line-height:18px;color:#3a3a3c;letter-spacing:0;}
.sw-field__hint{font-size:12px;line-height:17px;color:var(--sw-tertiary);letter-spacing:0;}
.sw-input,.sw-select{width:100%;height:40px;min-width:0;padding:0 12px;font:inherit;font-size:13.5px;line-height:1.5;color:var(--sw-ink);letter-spacing:0;
  border:1px solid var(--sw-hair-strong);border-radius:12px;background:#fff;box-shadow:inset 0 1px 2px rgba(17,17,20,.035);transition:border-color .16s ease,box-shadow .16s ease,background .16s ease;}
.sw-input:hover:not(:disabled),.sw-select:hover:not(:disabled){border-color:rgba(17,17,20,.2);}
.sw-input:focus-visible,.sw-select:focus-visible{outline:none;border-color:rgba(17,17,20,.7);box-shadow:0 0 0 3.5px rgba(17,17,20,.1),inset 0 1px 2px rgba(17,17,20,.03);}
.sw-input:disabled,.sw-select:disabled{color:var(--sw-tertiary);background:rgba(244,244,246,.7);opacity:.78;}
.sw-input::placeholder{color:#9999a1;opacity:1;}
.sw-select{appearance:none;-webkit-appearance:none;padding-right:30px;cursor:pointer;
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2363636a' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m7 10 5 5 5-5'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-position:right 10px center;}

.sw-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:2px;}
.sw-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:38px;padding:0 17px;border-radius:999px;cursor:pointer;white-space:nowrap;font:inherit;font-size:13px;font-weight:600;line-height:1;letter-spacing:-.005em;
  color:var(--sw-ink);border:1px solid rgba(255,255,255,.92);background:rgba(255,255,255,.78);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.98),0 4px 10px -8px rgba(17,17,20,.24);
  transition:background .16s ease,border-color .16s ease,transform .16s ease,opacity .16s ease,box-shadow .16s ease;}
.sw-btn:hover:not(:disabled){background:#fff;}
.sw-btn:active:not(:disabled){transform:scale(.975);}
.sw-btn:disabled{opacity:.38;cursor:default;box-shadow:none;}
.sw-btn--primary{color:#fff;border-color:rgba(0,0,0,.32);background:linear-gradient(180deg,#2c2c31 0%,#17171a 52%,#111114 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.2),0 8px 18px -10px rgba(17,17,20,.55);}
.sw-btn--primary:hover:not(:disabled){background:linear-gradient(180deg,#35353b 0%,#1c1c20 52%,#141417 100%);}
.sw-btn--small{height:30px;padding:0 12px;font-size:12px;font-weight:600;gap:5px;}
.sw-btn--tint{color:var(--sw-jade-ink);background:var(--sw-jade-wash);border-color:rgba(26,158,111,.14);box-shadow:none;}
.sw-btn--tint:hover:not(:disabled){background:rgba(26,158,111,.16);}
.sw-btn--danger{color:#fff;border-color:rgba(120,20,10,.34);background:linear-gradient(180deg,#dc5a3c 0%,#c43d22 55%,#b3321a 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.24),0 8px 16px -10px rgba(160,40,20,.55);}
.sw-btn--danger:hover:not(:disabled){background:linear-gradient(180deg,#e36546 0%,#cc4529 55%,#bb3720 100%);}
.sw-btn--danger-ghost{color:var(--sw-ember);background:rgba(255,255,255,.6);border-color:rgba(217,72,15,.16);box-shadow:none;}
.sw-btn--danger-ghost:hover:not(:disabled){background:var(--sw-ember-wash);border-color:rgba(217,72,15,.28);}
.sw-confirm{display:inline-flex;align-items:center;justify-content:flex-end;gap:6px;flex-wrap:wrap;}
.sw-note{display:inline-flex;align-items:center;gap:6px;font-size:12px;line-height:1.5;color:var(--sw-tertiary);letter-spacing:0;}
.sw-note--ok{color:var(--sw-jade-ink);}
.sw-note--ok::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--sw-jade);flex:none;}
.sw-note--error{color:var(--sw-ember);}
.sw-note--error::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--sw-ember);flex:none;}
.sw-actions .sw-note{margin-left:4px;}

/* Search — a single soft capsule containing the field, scope and ink action. */
.sw-searchbar{display:flex;align-items:center;gap:4px;min-width:0;padding:5px 6px 5px 13px;border-radius:22px;background:var(--sw-tile);border:1px solid rgba(17,17,20,.06);transition:border-color .16s ease,box-shadow .16s ease,background .16s ease;}
.sw-searchbar:focus-within{background:#fff;border-color:rgba(17,17,20,.22);box-shadow:0 0 0 3.5px rgba(17,17,20,.07),0 8px 18px -18px rgba(17,17,20,.28);}
.sw-searchbar__lead{display:inline-flex;align-items:center;color:var(--sw-tertiary);flex:none;}
.sw-searchbar .sw-input{flex:1 1 auto;height:36px;min-width:80px;padding:0 8px;border:0;background:transparent;box-shadow:none;font-size:14px;}
.sw-searchbar .sw-input:hover:not(:disabled),.sw-searchbar .sw-input:focus-visible{border:0;box-shadow:none;outline:none;}
.sw-searchbar .sw-select{width:78px;flex:none;height:36px;padding:0 24px 0 6px;border:0;background-color:transparent;box-shadow:none;font-size:12.5px;color:var(--sw-titanium);background-position:right 6px center;}
.sw-searchbar .sw-select:hover:not(:disabled),.sw-searchbar .sw-select:focus-visible{border:0;box-shadow:none;outline:none;}
.sw-searchbar .sw-btn{flex:none;height:36px;padding:0 17px;}
.sw-results{display:flex;flex-direction:column;gap:8px;}
.sw-result{display:flex;flex-direction:column;gap:7px;min-width:0;padding:14px 15px;border-radius:18px;background:var(--sw-tile);border:1px solid rgba(17,17,20,.04);}
.sw-result__head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;}
.sw-result__side{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex:none;margin-left:auto;flex-wrap:wrap;}
.sw-result__title{display:flex;align-items:center;gap:7px;flex-wrap:wrap;min-width:0;font-size:15px;font-weight:640;line-height:21px;letter-spacing:-.012em;color:var(--sw-ink);overflow-wrap:anywhere;}
.sw-result__title svg{color:var(--sw-titanium);}
.sw-score{flex:none;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;line-height:20px;padding:0 8px;border-radius:999px;color:var(--sw-jade-ink);background:var(--sw-jade-wash);letter-spacing:0;}
.sw-result__dir{font-size:11.5px;color:var(--sw-tertiary);overflow-wrap:anywhere;letter-spacing:0;}
.sw-result__paths{display:flex;flex-direction:column;gap:4px;min-width:0;}
.sw-result__path{display:flex;align-items:flex-start;gap:7px;min-width:0;}
.sw-result__path .sw-path-label{flex:none;margin-top:1px;padding:0 6px;border-radius:6px;font-size:10px;font-weight:600;line-height:17px;letter-spacing:.02em;color:var(--sw-titanium);background:rgba(17,17,20,.055);}
.sw-result__path--home .sw-path-label{color:var(--sw-jade-ink);background:var(--sw-jade-wash);}
.sw-result__path--home{color:var(--sw-body);}
.sw-preview__path{display:flex;align-items:flex-start;gap:7px;min-width:0;padding:8px 12px;border-bottom:1px solid var(--sw-hair);font-size:11px;line-height:1.5;color:var(--sw-tertiary);overflow-wrap:anywhere;letter-spacing:0;}
.sw-preview__path .sw-path-label{flex:none;padding:0 6px;border-radius:6px;font-size:10px;font-weight:600;line-height:17px;color:var(--sw-jade-ink);background:var(--sw-jade-wash);}
.sw-result__summary{font-size:13px;line-height:1.6;color:#3a3a3c;overflow-wrap:anywhere;letter-spacing:0;}
.sw-tags{display:flex;flex-wrap:wrap;gap:6px;}
.sw-tag{display:inline-flex;align-items:center;padding:0 9px;height:22px;border-radius:999px;border:1px solid rgba(255,255,255,.9);background:rgba(255,255,255,.72);color:var(--sw-titanium);font-size:11px;font-weight:500;line-height:20px;letter-spacing:0;box-shadow:0 1px 2px -1px rgba(17,17,20,.12);}
.sw-result__foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.sw-result__foot-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;}
.sw-path-actions{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;}
.sw-preview{margin-top:2px;border-radius:14px;background:#fff;border:1px solid var(--sw-hair);overflow:hidden;}
.sw-preview__head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:9px 12px;border-bottom:1px solid var(--sw-hair);font-size:12px;line-height:1.5;color:var(--sw-titanium);letter-spacing:0;}
.sw-preview pre{margin:0;padding:12px;max-height:260px;overflow:auto;font-family:var(--sw-mono);font-size:11.5px;line-height:1.65;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--sw-body);}
.sw-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:24px 16px;border-radius:18px;background:var(--sw-tile);font-size:12.5px;line-height:1.6;color:var(--sw-tertiary);text-align:center;letter-spacing:0;}
.sw-empty__icon{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:12px;background:#fff;color:var(--sw-titanium);box-shadow:0 4px 10px -8px rgba(17,17,20,.24);}

/* Recent conversations — an inset list, not a second card inside a card. */
.sw-recent{display:flex;flex-direction:column;}
.sw-recent__row{display:flex;align-items:flex-start;gap:12px;min-width:0;padding:12px 0;border-top:1px solid var(--sw-hair);}
.sw-recent__row:first-child{border-top:0;padding-top:1px;}
.sw-recent__row:last-child{padding-bottom:0;}
.sw-recent__badge{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;flex:none;border-radius:11px;background:var(--sw-tile);color:var(--sw-titanium);border:1px solid rgba(17,17,20,.035);}
.sw-recent__main{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1 1 auto;}
.sw-recent__title{font-size:14.5px;font-weight:600;line-height:20px;letter-spacing:-.01em;color:var(--sw-ink);overflow-wrap:anywhere;}
.sw-recent__meta{display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:12px;line-height:18px;color:var(--sw-tertiary);letter-spacing:0;}
.sw-recent__path{font-size:11.5px;line-height:1.55;color:var(--sw-body);background:rgba(17,17,20,.04);border:1px solid rgba(17,17,20,.045);padding:5px 8px;border-radius:8px;align-self:flex-start;max-width:100%;overflow-wrap:anywhere;word-break:break-word;}
.sw-recent__actions{margin-top:3px;}
.sw-recent__side{display:flex;align-items:center;justify-content:flex-end;gap:6px;flex:none;margin-left:auto;flex-wrap:wrap;}

/* Fine print. */
.sw-foot{display:flex;align-items:flex-start;gap:7px;padding:2px 6px 0;font-size:11.5px;line-height:1.65;color:var(--sw-tertiary);letter-spacing:0;}
.sw-foot svg{flex:none;margin-top:3px;opacity:.85;}
.sw-foot .sw-mono{font-size:11px;padding:0 4px;border-radius:5px;background:rgba(255,255,255,.55);color:var(--sw-titanium);}
.sw-card button:focus-visible,.sw-card a:focus-visible{outline:2px solid var(--sw-ink);outline-offset:2px;}

@media(max-width:720px){
  .sw-card{padding:14px;border-radius:26px;gap:10px;}
  .sw-hero{padding:12px 13px;border-radius:20px;gap:11px;}
  .sw-hero__icon{width:42px;height:42px;border-radius:13px;}
  .sw-hero__title{font-size:20px;}
  .sw-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}
  .sw-stat{padding:13px 14px 12px;border-radius:18px;}
  .sw-stat__num{font-size:25px;line-height:31px;}
  .sw-stat__num--model{line-height:31px;}
  .sw-section{padding:16px;border-radius:21px;gap:12px;}
  .sw-grid{grid-template-columns:1fr;gap:12px;}
  .sw-fact{grid-template-columns:1fr;gap:1px;padding:10px 15px;}
  .sw-facts{border-radius:19px;}
  .sw-default{padding:12px 13px;border-radius:15px;}
  .sw-recent__row{flex-wrap:wrap;}
  .sw-actions .sw-note{margin-left:0;flex-basis:100%;}
  .sw-foot{padding:2px 3px 0;}
}
@media(max-width:440px){
  .sw-hero__eyebrow{display:none;}
  .sw-searchbar{padding-left:10px;}
  .sw-searchbar .sw-select{width:66px;}
  .sw-searchbar .sw-btn{padding:0 13px;}
}
@media(prefers-reduced-motion:reduce){
  .sw-card *{transition-duration:.01ms !important;animation-duration:.01ms !important;}
}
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
        const [searchState, setSearchState] = useState({ searched: false, results: [], error: '', query: '', removed: 0 })
        const [readingKey, setReadingKey] = useState('')
        const [readState, setReadState] = useState(null)
        const [openingKey, setOpeningKey] = useState('')
        const [pathNotice, setPathNotice] = useState(null)
        const [deletingKey, setDeletingKey] = useState('')
        const [confirmDeleteKey, setConfirmDeleteKey] = useState('')

        useEffect(() => { void refreshStatus() }, [])
        useEffect(() => {
          const onFocus = () => { void refreshStatus() }
          window.addEventListener('focus', onFocus)
          return () => window.removeEventListener('focus', onFocus)
        }, [])
        // 原生配置或其它地方改了值：让草稿重新跟随服务端，避免旧草稿覆盖新设置。
        useEffect(() => { setDraft(draftFromServed(served)) }, [servedKey])
        useEffect(() => {
          if (!pathNotice) return undefined
          const timer = setTimeout(() => setPathNotice(null), 4200)
          return () => clearTimeout(timer)
        }, [pathNotice])
        // 删除索引需要二次确认；迟迟不确认就自动收起，避免误触。
        useEffect(() => {
          if (!confirmDeleteKey) return undefined
          const timer = setTimeout(() => setConfirmDeleteKey(''), 5000)
          return () => clearTimeout(timer)
        }, [confirmDeleteKey])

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
          setSearchState((previous) => ({ ...previous, error: '', removed: 0 }))
          setReadState(null)
          try {
            const data = await apiGet('/api/search?q=' + encodeURIComponent(text) + '&topK=' + encodeURIComponent(topK))
            setSearchState({ searched: true, results: data.results || [], error: '', query: text, removed: 0 })
          } catch (error) {
            setSearchState({ searched: true, results: [], error: errorText(error), query: text, removed: 0 })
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

        async function copyDirectory(path) {
          try {
            await writeClipboard(path)
            setPathNotice({ kind: 'ok', text: '已复制完整路径：' + path })
          } catch (error) {
            setPathNotice({ kind: 'error', text: '复制路径失败：' + errorText(error) })
          }
        }

        async function openDirectory(item) {
          const id = item.sessionId || item.id
          if (!id || openingKey) return
          setOpeningKey(id)
          setPathNotice(null)
          try {
            const data = await apiPost('/api/reveal', { sessionId: id })
            setPathNotice({ kind: 'ok', text: '已在文件资源管理器中打开：' + data.path })
          } catch (error) {
            setPathNotice({ kind: 'error', text: '打开目录失败：' + errorText(error) })
          } finally { setOpeningKey('') }
        }

        // 只删除后端里这一条本地向量索引（摘要 + 词条），真实文件夹保持原样。
        async function deleteIndex(item) {
          const id = item?.sessionId || item?.id
          if (!id || deletingKey) return
          setDeletingKey(id)
          setPathNotice(null)
          try {
            await apiPost('/api/delete-index', { sessionId: id })
            setSearchState((previous) => ({
              ...previous,
              results: (previous.results || []).filter((entry) => entry.sessionId !== id),
              removed: (previous.removed || 0) + 1,
            }))
            setReadState((previous) => (previous && previous.key === id ? null : previous))
            setConfirmDeleteKey('')
            setPathNotice({ kind: 'ok', text: '已删除索引：' + (item.title || id) + '。真实文件夹未被删除，仍在原处。' })
            void refreshStatus()
          } catch (error) {
            setPathNotice({ kind: 'error', text: '删除索引失败：' + errorText(error) })
          } finally { setDeletingKey('') }
        }

        function deleteControl(item) {
          const id = item.sessionId || item.id
          const deleting = deletingKey === id
          if (confirmDeleteKey === id) {
            return h('span', { className: 'sw-confirm', role: 'group', 'aria-label': '确认删除这条索引' },
              h('button', {
                type: 'button', className: 'sw-btn sw-btn--small sw-btn--danger',
                title: '只删除这条本地向量索引，真实文件夹保持不动；之后仍可在资源管理器中打开原目录',
                disabled: deleting,
                onClick: () => { void deleteIndex(item) },
              }, h(Icon, { path: ICON.trash, size: 12 }), deleting ? '删除中…' : '确认删除'),
              h('button', {
                type: 'button', className: 'sw-btn sw-btn--small',
                disabled: deleting,
                onClick: () => setConfirmDeleteKey(''),
              }, '取消'),
            )
          }
          return h('button', {
            type: 'button', className: 'sw-btn sw-btn--small sw-btn--danger-ghost',
            title: '只删除这条本地向量索引（摘要与词条），不会删除真实文件夹；之后仍可在资源管理器中打开原目录',
            'aria-label': '删除索引：' + (item.title || id),
            disabled: Boolean(deletingKey),
            onClick: () => { setConfirmDeleteKey(id); setPathNotice(null) },
          }, h(Icon, { path: ICON.trash, size: 12 }), deleting ? '删除中…' : '删除索引')
        }

        function pathActions(item, extraClass) {
          if (!item?.directory) return null
          const id = item.sessionId || item.id
          const opening = openingKey === id
          return h('div', { className: 'sw-path-actions' + (extraClass ? ' ' + extraClass : '') },
            h('button', {
              type: 'button', className: 'sw-btn sw-btn--small sw-btn--tint',
              title: '在文件资源管理器中打开这个按标题命名的目录入口',
              disabled: Boolean(openingKey),
              onClick: () => { void openDirectory(item) },
            }, h(Icon, { path: ICON.external, size: 12 }), opening ? '正在打开…' : '在资源管理器中打开'),
            h('button', {
              type: 'button', className: 'sw-btn sw-btn--small',
              title: '复制完整入口路径（粘贴到资源管理器地址栏即可打开）：' + item.directory,
              onClick: () => { void copyDirectory(item.directory) },
            }, h(Icon, { path: ICON.copy, size: 12 }), '复制完整路径'),
          )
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
              h('span', { className: 'sw-hero__eyebrow' }, 'Smart Workspace'),
              h('div', { className: 'sw-hero__title' }, '智能工作区', statePill,
                status?.config?.defaultWorkspace && ws?.exists ? h('span', { className: 'sw-pill sw-pill--ok' }, '新会话默认') : null),
              h('p', { className: 'sw-hero__sub' }, '每个对话，都有自己的位置。自动命名、独立目录、按需检索。'),
            ),
            h('button', { type: 'button', className: 'sw-iconbtn', title: '刷新状态', 'aria-label': '刷新状态', disabled: runtime.loading, onClick: () => { void refreshStatus() } }, h(Icon, { path: ICON.refresh })),
          ),
          runtime.error ? h('p', { className: 'sw-banner sw-banner--error', role: 'status' }, h(Icon, { path: ICON.info, size: 14 }), '状态刷新失败：' + runtime.error) : null,
          (status?.pending || []).length > 0 ? h('p', { className: 'sw-banner sw-banner--warn', role: 'status' }, h(Icon, { path: ICON.info, size: 14 }), '有 ' + status.pending.length + ' 个会话首轮处理待重试；下一轮对话或刷新后会继续。') : null,
          pathNotice ? h('p', { className: 'sw-banner ' + (pathNotice.kind === 'error' ? 'sw-banner--error' : 'sw-banner--ok'), role: 'status' },
            h(Icon, { path: pathNotice.kind === 'error' ? ICON.info : ICON.check, size: 14 }), pathNotice.text) : null,

          // Stats
          h('div', { className: 'sw-stats', 'aria-label': '智能工作区统计' },
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.activeSessions ?? '—'), h('span', { className: 'sw-stat__label' }, '活跃会话')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.sessions ?? '—'), h('span', { className: 'sw-stat__label' }, '累计会话')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num' }, totals.tags ?? '—'), h('span', { className: 'sw-stat__label' }, '特征词条')),
            h('div', { className: 'sw-stat' }, h('span', { className: 'sw-stat__num sw-stat__num--model', title: status?.vectorModel || '' }, status?.vectorModel || '—'), h('span', { className: 'sw-stat__label' }, '本地向量模型')),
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
              h('div', { className: 'sw-section__title' }, h('span', { className: 'sw-section__icon' }, h(Icon, { path: ICON.spark })), '默认与参数'),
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
              h('div', { className: 'sw-actions' },
                h('button', { type: 'submit', className: 'sw-btn sw-btn--primary', disabled: !writable || formUnavailable || busy || !dirty }, busy ? '保存中…' : '保存设置'),
                h('button', { type: 'button', className: 'sw-btn', disabled: busy || !dirty, onClick: () => { setDraft(draftFromServed(served)); setNote(null) } }, '还原'),
                note ? h('span', { className: 'sw-note ' + (note.kind === 'ok' ? 'sw-note--ok' : 'sw-note--error'), role: 'status' }, note.text) : null,
              ),
            ),
          ),

          // Search
          h('div', { className: 'sw-section' },
            h('div', { className: 'sw-section__head' },
              h('div', { className: 'sw-section__title' }, h('span', { className: 'sw-section__icon' }, h(Icon, { path: ICON.search })), '实时查阅 · 本地向量索引'),
              h('span', { className: 'sw-section__hint' }, '先筛目录，再按需读取首层文件'),
            ),
            h('form', { className: 'sw-searchbar', onSubmit: runSearch },
              h('span', { className: 'sw-searchbar__lead', 'aria-hidden': 'true' }, h(Icon, { path: ICON.search, size: 16 })),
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
            h('p', { className: 'sw-section__hint' }, '只查本地索引，不读取任何文件。「目录入口」按会话标题命名，经核验后才展示；入口缺失或与已有同名目录冲突时，回退显示「实际存储」并仍可打开、复制与读取。「读取首层」读取实际目录第一层的文本文件，不递归子目录。「删除索引」只移除这条本地向量索引（摘要与词条），不会删除真实文件夹，之后继续该对话也不会重新收录。'),
            searchState.searched
              ? searchState.error
                ? h('p', { className: 'sw-banner sw-banner--error', role: 'status' }, h(Icon, { path: ICON.info, size: 14 }), '检索失败：' + searchState.error)
                : searchState.results.length === 0
                  ? h('div', { className: 'sw-empty' }, h('span', { className: 'sw-empty__icon' }, h(Icon, { path: ICON.search, size: 17 })), h('span', null, (searchState.removed || 0) > 0
                    ? '已删除索引；真实文件夹保持原样。可以继续检索其他主题，或刷新后查看「最近沉淀的会话」。'
                    : '没有找到足够相关的目录。换个关键词，或先在对话里多聊几轮积累词条。'))
                  : h('div', { className: 'sw-results' },
                    searchState.results.map((item) => {
                      const isReading = readingKey === item.sessionId
                      const preview = readState && readState.key === item.sessionId ? readState : null
                      const entryAvailable = item.entryAvailable !== false
                      const pathLabel = item.available === false ? '原记录目录' : (entryAvailable ? '目录入口' : '实际存储')
                      const pathTitle = item.available === false
                        ? '旧版遗留记录中的目录，当前不可读'
                        : entryAvailable
                          ? '根目录下经核验、确实指向该会话产物的目录入口；可在资源管理器中直接打开'
                          : '目录入口缺失或与已有同名目录冲突，已安全回退为实际存储路径；可直接打开、复制或按会话读取'
                      return h('article', { key: item.sessionId, className: 'sw-result' },
                        h('div', { className: 'sw-result__head' },
                          h('div', { className: 'sw-result__title' }, h(Icon, { path: ICON.folder }), item.title,
                            item.current ? h('span', { className: 'sw-pill' }, '当前目录') : null,
                            item.available === false ? h('span', { className: 'sw-pill sw-pill--warn' }, '目录不可读') : null),
                          h('div', { className: 'sw-result__side' },
                            h('span', { className: 'sw-score', title: '本地向量相似度（含少量标题/词条命中加权）' }, '相关度 ' + Number(item.score).toFixed(2)),
                            deleteControl(item),
                          ),
                        ),
                        h('div', { className: 'sw-result__paths' },
                          h('div', { className: 'sw-result__path sw-mono', title: pathTitle },
                            h('span', { className: 'sw-path-label' }, pathLabel),
                            h('span', { className: 'sw-result__dir' }, item.directory),
                          ),
                          entryAvailable && pathsDiffer(item.homeDirectory, item.directory)
                            ? h('div', { className: 'sw-result__path sw-result__path--home sw-mono', title: '会话产物的实际物理存储位置（隐藏目录）；由 DSH 固定为会话根目录，一般不需要手动进入' },
                              h('span', { className: 'sw-path-label' }, '实际存储'),
                              h('span', { className: 'sw-result__dir' }, item.homeDirectory),
                            )
                            : null,
                        ),
                        item.summary ? h('p', { className: 'sw-result__summary' }, item.summary) : null,
                        (item.tags || []).length > 0 ? h('div', { className: 'sw-tags' }, ...item.tags.map((tag, index) => h('span', { key: index, className: 'sw-tag' }, tag))) : null,
                        h('div', { className: 'sw-result__foot' },
                          h('div', { className: 'sw-result__foot-main' },
                            h('span', { className: 'sw-note' }, item.model ? '模型 ' + item.model : ''),
                            item.available === false ? null : pathActions(item),
                          ),
                          item.available === false
                            ? h('span', { className: 'sw-note' }, '旧版遗留：目录不存在')
                            : h('button', { type: 'button', className: 'sw-btn sw-btn--small', disabled: Boolean(readingKey), onClick: () => { void readResult(item) } },
                              h(Icon, { path: ICON.file, size: 12 }), isReading ? '读取中…' : '读取首层'),
                        ),
                        preview ? h('div', { className: 'sw-preview' },
                          preview.loading ? h('div', { className: 'sw-preview__head' }, '正在读取首层文本…') : preview.error
                            ? h('div', { className: 'sw-preview__head', style: { color: 'var(--dsw-alias-state-error-primary)' } }, '读取失败：' + preview.error)
                            : preview.data
                              ? h(React.Fragment, null,
                                pathsDiffer(preview.data.homeDirectory, preview.data.directory)
                                  ? h('div', { className: 'sw-preview__path sw-mono' },
                                    h('span', { className: 'sw-path-label' }, '实际存储'),
                                    h('span', null, preview.data.homeDirectory),
                                  )
                                  : null,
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
              h('div', { className: 'sw-section__title' }, h('span', { className: 'sw-section__icon' }, h(Icon, { path: ICON.tag })), '最近沉淀的会话'),
              h('span', { className: 'sw-section__hint' }, '标题、目录与特征词条都保存在插件后端'),
            ),
            h('div', { className: 'sw-recent' },
              recent.slice(0, 6).map((item) => h('div', { key: item.id, className: 'sw-recent__row' },
                h('span', { className: 'sw-recent__badge', 'aria-hidden': 'true' }, h(Icon, { path: ICON.folder, size: 16 })),
                h('div', { className: 'sw-recent__main' },
                  h('div', { className: 'sw-recent__title' }, item.title || '未命名会话'),
                  item.directory
                    ? h('div', { className: 'sw-recent__path sw-mono', title: item.entryAvailable === false || item.available === false ? '目录入口不可用，显示的是已回退的实际存储路径；可直接打开或复制' : '完整目录入口路径；可在资源管理器中直接打开或复制' }, item.directory)
                    : h('div', { className: 'sw-recent__meta' }, '待建目录'),
                  h('div', { className: 'sw-recent__meta' },
                    item.model ? h('span', null, item.model) : null,
                    item.updatedAt ? h('span', null, '· ' + formatTime(item.updatedAt)) : null,
                    item.titleSource === 'model' ? h('span', { className: 'sw-tag' }, '模型命名') : null,
                  ),
                  pathActions(item, 'sw-recent__actions'),
                  (item.tags || []).length > 0 ? h('div', { className: 'sw-tags' }, ...item.tags.slice(-5).map((tag, index) => h('span', { key: index, className: 'sw-tag' }, tag))) : null,
                ),
                h('div', { className: 'sw-recent__side' }, deleteControl(item)),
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

        // 左侧主导航图标：和「插件」「自动化任务」共用 sidebar.panellist 列表。
        // 点击、选中态、收进「更多」都由 DSH 侧栏原生处理，这里只画图标。
        function SmartWorkspaceNavIcon(props) {
          return h(Icon, { path: ICON.spark, size: (props && props.size) || 18 })
        }

        // 左侧主导航对应的主面板：直接展示完整设置卡片，不再跳去插件详情页。
        function SmartWorkspacePanel() {
          return h(React.Fragment, null,
            h('style', null, PANEL_CSS),
            h('div', { className: 'sw-panel-page' },
              h('div', { className: 'sw-panel-scroll' },
                h('div', { className: 'sw-panel-content' }, h(Card)),
              ),
            ),
          )
        }

        function SmartWorkspaceSectionIcon(props) {
          return h(Icon, { path: ICON.spark, size: (props && props.size) || 16 })
        }

        // 1) 原生主面板：左侧「智能工作区」导航项选中的页面。
        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, SmartWorkspacePanel)), 'dsh-smart-workspace: main panel')
        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: () => WORKSPACE_TITLE,
        }, SmartWorkspaceNavIcon)), 'dsh-smart-workspace: sidebar panel entry')

        // 2) 原生配置槽 A：组合包详情页（plugins.bundle.config）显示设置卡片。
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE,
        }, function SmartWorkspaceBundleConfig() {
          return h('div', { className: 'sw-bundle-config' }, h(Card))
        })), 'dsh-smart-workspace: bundle config card')

        // 3) 原生配置槽 B：组件行页面里的配置卡片。
        ctx.effect(() => ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: PACKAGE + '#' + ROW_ID,
        }, Card)), 'dsh-smart-workspace: config card')

        // 4) 原生设置节：让设置面板列出「智能工作区」。
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: SETTINGS_SECTION_ID,
          order: 55,
          label: () => WORKSPACE_TITLE,
        }, Card)), 'dsh-smart-workspace: settings section')
        ctx.effect(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: SETTINGS_SECTION_ID,
        }, SmartWorkspaceSectionIcon)), 'dsh-smart-workspace: settings section icon')

        // 5) 默认工作区策略：仅包装 uiWorkspace 实例上的 startSession，不改任何全局原型。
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

        // 6) 配置变化时刷新状态（用户可能用 DSH 原生配置表单，也可能用我们的卡片）。
        if (form) {
          let timer = null
          const unsubscribe = form.subscribe(() => {
            if (timer) clearTimeout(timer)
            timer = setTimeout(() => { void refreshStatus() }, 350)
          })
          ctx.effect(() => () => { if (timer) clearTimeout(timer); try { unsubscribe?.() } catch { /* ignore */ } }, 'dsh-smart-workspace: config sync')
        }

        // 7) 先拉一次状态，默认开关和卡片共用。
        void refreshStatus()
      },
    }
  },
})
