/**
 * dsh-proxy-switch —— Client 半边
 *
 * 在「设置」里注册一节「网络代理」：开关 + 地址 + 状态 + 实测。
 * 所有读写都走 Host 的 /dsh-proxy-api，前端不碰文件；
 * 所有可见文案都来自 locale/zh.json、locale/en.json（由 Host 的 /dsh-proxy-locale 提供），
 * 通过 Client 的 locale 服务按当前语言渲染；样式只用宿主主题变量 --dsw-alias-*。
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-proxy-switch',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API = '/dsh-proxy-api'
    const LOCALE_API = '/dsh-proxy-locale'
    const NS = 'dsh-proxy-switch'

    const COLOR = {
      text: 'var(--dsw-alias-label-primary)',
      muted: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      borderStrong: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      input: 'var(--dsw-alias-bg-base)',
      brand: 'var(--dsw-alias-brand-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
    }

    const tint = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, transparent)`

    const S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 720, color: COLOR.text },
      header: { display: 'flex', alignItems: 'center', gap: 10 },
      title: { fontSize: 15, fontWeight: 600 },
      hint: { fontSize: 12, lineHeight: 1.6, color: COLOR.muted },
      card: {
        border: `1px solid ${COLOR.border}`,
        borderRadius: 10,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        background: COLOR.surface,
      },
      row: { display: 'flex', alignItems: 'center', gap: 12 },
      field: { display: 'flex', flexDirection: 'column', gap: 4 },
      label: { fontSize: 12, color: COLOR.muted, minWidth: 64 },
      value: {
        fontFamily: 'ui-monospace, Consolas, monospace',
        fontSize: 12,
        wordBreak: 'break-all',
        color: COLOR.text,
      },
      input: {
        flex: 1,
        minWidth: 0,
        boxSizing: 'border-box',
        padding: '7px 10px',
        borderRadius: 8,
        border: `1px solid ${COLOR.borderStrong}`,
        background: COLOR.input,
        color: COLOR.text,
        fontSize: 13,
        fontFamily: 'inherit',
      },
      button: {
        boxSizing: 'border-box',
        padding: '7px 14px',
        borderRadius: 8,
        border: `1px solid ${COLOR.borderStrong}`,
        background: 'transparent',
        color: COLOR.text,
        fontSize: 13,
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      primary: {
        boxSizing: 'border-box',
        padding: '7px 14px',
        borderRadius: 8,
        border: `1px solid ${COLOR.brand}`,
        background: tint(COLOR.brand, 12),
        color: COLOR.brand,
        fontSize: 13,
        fontWeight: 500,
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      disabled: { opacity: 0.55, cursor: 'default' },
      badge: (tone) => ({
        fontSize: 12,
        padding: '1px 9px',
        borderRadius: 999,
        border: `1px solid ${tone}`,
        color: tone,
        background: tint(tone, 10),
      }),
      ok: { fontSize: 12, lineHeight: 1.6, color: COLOR.success },
      error: { fontSize: 12, lineHeight: 1.6, color: COLOR.error },
      warn: { fontSize: 12, lineHeight: 1.6, color: COLOR.warn },
    }

    const ERROR_KEYS = {
      'url.empty': 'panel.error.empty',
      'url.socks': 'panel.error.socks',
      'url.scheme': 'panel.error.scheme',
    }

    function readJson(response) {
      return response.json().catch(() => ({ ok: false, error: 'response.invalid' }))
    }

    function errorNote(code, detail) {
      const key = ERROR_KEYS[code]
      if (key) return { kind: 'error', key, params: {} }
      if (code === 'status.failed') {
        return { kind: 'error', key: 'panel.error.status', params: { detail: String(detail || '') } }
      }
      return { kind: 'error', key: 'panel.error.unknown', params: { code: String(code || 'unknown') } }
    }

    function Panel(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const locale = props.locale

      const [state, setState] = React.useState(null)
      const [loadFailed, setLoadFailed] = React.useState(false)
      const [url, setUrl] = React.useState('')
      const [prefill, setPrefill] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [note, setNote] = React.useState(null)
      const [focused, setFocused] = React.useState(false)
      const touched = React.useRef(false)
      const [, setLocaleRevision] = React.useState(0)

      React.useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setLocaleRevision((value) => value + 1))
      }, [locale])

      const load = React.useCallback(() => {
        setLoadFailed(false)
        fetch(API, { cache: 'no-store' })
          .then(readJson)
          .then((data) => {
            if (!data || data.ok !== true) {
              setLoadFailed(true)
              setNote({ kind: 'error', key: 'panel.note.readFailed', params: { detail: (data && data.error) || 'HTTP' } })
              return
            }
            setState(data)
            if (touched.current) return
            const fromFile = (data.file && (data.file.https || data.file.http)) || ''
            const next = fromFile || data.suggested || data.defaultUrl || ''
            setUrl(next)
            setPrefill(fromFile ? 'file' : data.suggested ? 'suggested' : data.defaultUrl ? 'default' : '')
          })
          .catch((error) => {
            setLoadFailed(true)
            setNote({ kind: 'error', key: 'panel.note.readFailed', params: { detail: String(error) } })
          })
      }, [])

      React.useEffect(() => {
        load()
      }, [load])

      const post = (payload) =>
        fetch(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(readJson)

      const save = (enabled) => {
        setBusy(enabled ? 'save-on' : 'save-off')
        setNote(null)
        post({ op: 'save', enabled, url })
          .then((data) => {
            if (!data || data.ok !== true) {
              setNote(errorNote(data && data.error, data && data.detail))
              return
            }
            setState(data)
            setPrefill('')
            if (data.changed === false) {
              setNote({ kind: 'ok', key: 'panel.note.unchanged', params: {} })
              return
            }
            setNote({ kind: 'ok', key: enabled ? 'panel.note.savedOn' : 'panel.note.savedOff', params: {} })
          })
          .catch((error) => setNote(errorNote(String(error))))
          .then(() => setBusy(''))
      }

      const test = () => {
        setBusy('test')
        setNote(null)
        post({ op: 'test', url })
          .then((data) => {
            if (!data) {
              setNote(errorNote('response.invalid'))
              return
            }
            if (data.ok !== true) {
              if (data.error) {
                setNote(errorNote(data.error, data.detail))
              } else if (data.detail) {
                setNote({ kind: 'error', key: 'panel.note.testFailedDetail', params: { detail: data.detail } })
              } else if (data.signal) {
                setNote({ kind: 'error', key: 'panel.note.testFailedSignal', params: { signal: data.signal } })
              } else {
                setNote({ kind: 'error', key: 'panel.note.testFailedCode', params: { code: String(data.code) } })
              }
              return
            }
            setNote({
              kind: 'ok',
              key: 'panel.note.testOk',
              params: { ms: String(data.ms), url: data.url || url },
            })
          })
          .catch((error) => setNote(errorNote(String(error))))
          .then(() => setBusy(''))
      }

      const enabled = Boolean(state && state.enabled)
      const pendingRestart = Boolean(state && state.pendingRestart)
      const fileValue = state && state.file ? state.file.https || state.file.http || '' : ''
      const runningValue = state && state.running ? state.running.HTTPS_PROXY || state.running.HTTP_PROXY || '' : ''
      const tone = !state
        ? loadFailed
          ? COLOR.error
          : COLOR.idle
        : pendingRestart
          ? COLOR.warn
          : enabled
            ? COLOR.success
            : COLOR.idle
      const badgeText = !state
        ? loadFailed
          ? t('panel.badge.failed')
          : t('panel.badge.loading')
        : pendingRestart
          ? enabled
            ? t('panel.badge.pending')
            : t('panel.badge.pendingOff')
          : enabled
            ? t('panel.badge.on')
            : t('panel.badge.off')
      const placeholder = (state && (state.suggested || state.defaultUrl)) || ''
      const locked = busy !== '' || !state
      const buttonStyle = (base, disabled) => (disabled ? { ...base, ...S.disabled } : base)
      const hintText =
        state && prefill === 'suggested' && state.suggested
          ? t('panel.suggested', { url: state.suggested })
          : state && prefill === 'default' && state.defaultUrl
            ? t('panel.default', { url: state.defaultUrl })
            : ''
      const hintId = hintText ? 'dsh-proxy-switch-address-hint' : undefined
      const addressError = Boolean(
        note && note.kind === 'error' && /^panel\.error\.(empty|socks|scheme)$/.test(note.key),
      )

      return h(
        'div',
        { style: S.wrap },
        h(
          'div',
          { style: S.header },
          h('span', { style: S.title }, t('panel.title')),
          h('span', { style: S.badge(tone) }, badgeText),
        ),
        h('div', { style: S.hint }, t('panel.restartHint')),
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: S.row },
            h('label', { htmlFor: 'dsh-proxy-switch-address', style: S.label }, t('panel.address')),
            h('input', {
              id: 'dsh-proxy-switch-address',
              style: focused ? { ...S.input, borderColor: COLOR.brand } : S.input,
              value: url,
              spellCheck: false,
              placeholder,
              'aria-invalid': addressError,
              'aria-describedby': hintId,
              onFocus: () => setFocused(true),
              onBlur: () => setFocused(false),
              onChange: (event) => {
                touched.current = true
                setPrefill('')
                setNote(null)
                setUrl(event.target.value)
              },
            }),
          ),
          hintText ? h('div', { id: hintId, style: S.hint }, hintText) : null,
          h(
            'div',
            { style: S.row },
            h(
              'button',
              {
                type: 'button',
                style: buttonStyle(S.primary, locked),
                disabled: locked,
                onClick: () => save(true),
              },
              busy === 'save-on' ? t('panel.saving') : t('panel.open'),
            ),
            h(
              'button',
              {
                type: 'button',
                style: buttonStyle(S.button, locked),
                disabled: locked,
                onClick: () => save(false),
              },
              busy === 'save-off' ? t('panel.saving') : t('panel.close'),
            ),
            h(
              'button',
              { type: 'button', style: buttonStyle(S.button, locked), disabled: locked, onClick: test },
              busy === 'test' ? t('panel.testing') : t('panel.test'),
            ),
          ),
          h('div', { style: S.hint }, t('panel.testHint')),
        ),
        h(
          'div',
          { style: S.card },
          h(
            'div',
            { style: S.field },
            h('div', { style: S.label }, t('panel.envFile')),
            h('div', { style: S.value }, state ? state.envFile : '…'),
            state && !state.exists ? h('div', { style: S.hint }, t('panel.envFileMissing')) : null,
          ),
          h(
            'div',
            { style: S.field },
            h('div', { style: S.label }, t('panel.file')),
            h('div', { style: S.value }, !state ? '…' : fileValue || t('panel.fileEmpty')),
          ),
          h(
            'div',
            { style: S.field },
            h('div', { style: S.label }, t('panel.running')),
            h('div', { style: S.value }, !state ? '…' : runningValue || t('panel.runningEmpty')),
          ),
          pendingRestart && !loadFailed
            ? h('div', { style: S.warn, role: 'status' }, t('panel.pending'))
            : null,
          loadFailed
            ? h(
                'div',
                { style: S.row },
                h(
                  'button',
                  {
                    type: 'button',
                    style: S.button,
                    onClick: () => {
                      setNote(null)
                      load()
                    },
                  },
                  t('panel.retry'),
                ),
              )
            : null,
        ),
        note
          ? h(
              'div',
              { style: note.kind === 'error' ? S.error : S.ok, role: note.kind === 'error' ? 'alert' : 'status' },
              t(note.key, note.params),
            )
          : null,
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const slots = (typeof ctx.get === 'function' && ctx.get('slots')) || ctx.slots
        if (!slots || typeof slots.inject !== 'function') return

        let locale = null
        try {
          locale = (typeof ctx.get === 'function' && ctx.get('locale')) || ctx.locale
        } catch {
          locale = ctx.locale
        }

        let t = (key) => key

        ctx.effect(() => {
          let cancelled = false
          let disposeSection = null
          let disposeDictionaries = null

          const mount = () => {
            if (cancelled) return
            disposeSection = slots.inject('settings.section', () =>
              slots.register(
                {
                  name: 'settings.section',
                  id: 'proxy-switch',
                  order: 26,
                  label: () => t('nav.label'),
                  inject: () => ({ t, locale }),
                },
                Panel,
              ),
            )
          }

          const ready =
            locale && typeof locale.register === 'function' && typeof locale.bind === 'function'
              ? fetch(LOCALE_API, { cache: 'no-store' })
                  .then(readJson)
                  .then((data) => {
                    if (!data || data.ok !== true || !data.dicts || !data.dicts.zh || !data.dicts.en) {
                      throw new Error('locale payload missing')
                    }
                    if (cancelled) return
                    disposeDictionaries = locale.register(NS, { zh: data.dicts.zh, en: data.dicts.en })
                    t = locale.bind(NS)
                  })
              : Promise.resolve()

          ready
            .catch((error) => {
              console.error(`[${NS}] 语言包读取失败，设置页文字将显示键名`, error)
            })
            .then(mount)

          return () => {
            cancelled = true
            if (disposeSection) disposeSection()
            if (disposeDictionaries) disposeDictionaries()
          }
        }, `${NS}: settings section`)
      },
    }
  },
})
