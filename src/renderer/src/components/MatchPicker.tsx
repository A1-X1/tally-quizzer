import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { SessionOption } from '../../../shared/types'
import { Icon } from './Icon'
import { RichText } from './RichText'
import '../styles/match-picker.css'

type Choice = Pick<SessionOption, 'id' | 'label' | 'text'>

/** The menu for one item of a matching question. A system menu can't draw maths, code or bold, so this one does. */
export function MatchPicker({
  n,
  options,
  value,
  disabled,
  onChange
}: {
  n: number
  options: Choice[]
  value: number | null
  disabled: boolean
  onChange: (id: number | null) => void
}) {
  const uid = useId()
  const [open, setOpen] = useState(false)
  const [up, setUp] = useState(false)
  // 0 is "Choose…", which clears the answer; the choices follow.
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const chosen = options.findIndex((o) => o.id === value)
  const picked = options[chosen]

  const show = (at = chosen + 1): void => {
    setActive(Math.max(0, Math.min(options.length, at)))
    setOpen(true)
  }
  const pick = (i: number): void => {
    onChange(i === 0 ? null : options[i - 1].id)
    setOpen(false)
  }

  useLayoutEffect(() => {
    if (!open || !root.current || !list.current) return
    const box = root.current.getBoundingClientRect()
    const below = window.innerHeight - box.bottom
    setUp(below < list.current.offsetHeight + 12 && box.top > below)
  }, [open])
  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [open, active, up])
  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey) return
    const letter = options.findIndex((o) => o.label.toLowerCase() === e.key.toLowerCase())
    if (letter >= 0) pick(letter + 1)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open) show()
      else setActive((a) => Math.max(0, Math.min(options.length, a + (e.key === 'ArrowDown' ? 1 : -1))))
    } else if (open && (e.key === 'Home' || e.key === 'End')) setActive(e.key === 'Home' ? 0 : options.length)
    else if (e.key === 'Enter' || e.key === ' ') {
      if (open) pick(active)
      else show()
    } else if (open && e.key === 'Escape') setOpen(false)
    else return
    // Handled here: the quiz's own shortcuts must not act on it too.
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      className="match-picker"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <span id={`${uid}-label`} className="sr-only">
        Match for item {n}
      </span>
      <button
        type="button"
        role="combobox"
        className="match-picker-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${uid}-list`}
        aria-labelledby={`${uid}-label ${uid}-value`}
        aria-activedescendant={open ? `${uid}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        data-testid={`match-${n}`}
      >
        <span id={`${uid}-value`} className="match-picker-value">
          {picked ? <Shown option={picked} /> : 'Choose…'}
        </span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open ? (
        <ul ref={list} id={`${uid}-list`} role="listbox" aria-labelledby={`${uid}-label`} className={up ? 'match-picker-list is-up' : 'match-picker-list'}>
          {[null, ...options].map((o, i) => (
            <li
              key={o?.id ?? 'none'}
              id={`${uid}-${i}`}
              role="option"
              aria-selected={o ? o.id === value : value === null}
              className={i === active ? 'is-active' : undefined}
              onPointerMove={() => setActive(i)}
              // Keep focus on the button, so the keyboard carries on from there.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(i)}
            >
              {o ? <Shown option={o} /> : <span className="muted">Choose…</span>}
              {o && o.id === value ? <Icon name="check" size={15} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function Shown({ option }: { option: Choice }) {
  return (
    <span className="match-picker-choice">
      <strong>{option.label}</strong>
      <RichText text={option.text} />
    </span>
  )
}
