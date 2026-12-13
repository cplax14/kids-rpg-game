type Child = Node | string | null | false | undefined
type Props = Record<string, unknown>

/** Small element builder. `on*` props become listeners, the rest properties or attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2), value as EventListener)
    } else if (key === 'style') {
      el.setAttribute('style', String(value))
    } else if (key in el && !key.startsWith('aria')) {
      ;(el as unknown as Props)[key] = value
    } else {
      el.setAttribute(key, String(value))
    }
  }
  el.append(...children.filter((c): c is Node | string => Boolean(c)))
  return el
}

export interface DialogChoice<T> {
  readonly label: string
  readonly value: T
  readonly kind?: 'main' | 'danger'
}

/** Ask a question in the page. Escape counts as `fallback`. */
export function ask<T>(
  question: string,
  detail: string,
  choices: ReadonlyArray<DialogChoice<T>>,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    let answer = fallback
    const dialog = h(
      'dialog',
      { className: 'ask', onclose: () => (dialog.remove(), resolve(answer)) },
      h('h2', {}, question),
      h('p', {}, detail),
      h(
        'div',
        { className: 'row' },
        ...choices.map(({ label, value, kind }) =>
          h(
            'button',
            {
              type: 'button',
              className: kind ?? '',
              onclick: () => {
                answer = value
                dialog.close()
              },
            },
            label,
          ),
        ),
      ),
    )
    document.body.append(dialog)
    dialog.showModal()
  })
}

let noticeTimer = 0

export function notify(message: string, kind: 'good' | 'bad' = 'good'): void {
  document.querySelector('.notice')?.remove()
  window.clearTimeout(noticeTimer)
  const notice = h('div', { className: `notice ${kind}`, role: 'status' }, message)
  document.body.append(notice)
  noticeTimer = window.setTimeout(() => notice.remove(), kind === 'good' ? 3500 : 8000)
}
