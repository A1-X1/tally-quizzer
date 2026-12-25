import { useEffect, useState } from 'react'
import type { ModuleRow } from '../../../shared/types'
import { api } from '../api'
import { href, type Route } from '../lib/router'
import { SidebarClaude } from './ClaudeProgress'
import { Icon, TallyMark, type IconName } from './Icon'
import { openSearch, SEARCH_KEYS } from './SearchPalette'
import { Swatch } from './ui'
import { SyncSidebar } from './Sync'
import { ViewerIcon } from './ViewerBar'

const ITEMS: { label: string; icon: IconName; route: Route; match: Route['name'][] }[] = [
  { label: 'Dashboard', icon: 'grid', route: { name: 'dashboard' }, match: ['dashboard', 'result'] },
  { label: 'Modules', icon: 'folder', route: { name: 'modules' }, match: ['modules', 'quiz'] },
  { label: 'History', icon: 'clock', route: { name: 'history', moduleId: null, quizId: null }, match: ['history'] },
  { label: 'Help', icon: 'info', route: { name: 'help', section: null }, match: ['help'] },
  { label: 'Settings', icon: 'settings', route: { name: 'settings' }, match: ['settings'] }
]

/** The module list in the sidebar, re-read on navigation and when the window regains focus. */
function useSidebarModules(route: Route): ModuleRow[] {
  const [modules, setModules] = useState<ModuleRow[]>([])
  const key = route.name === 'module' ? `module-${route.id}` : route.name
  useEffect(() => {
    const load = (): void => {
      api('modules:list', { includeArchived: false })
        .then(setModules)
        .catch(() => undefined)
    }
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [key])
  return modules
}

export function Navbar({ route }: { route: Route }) {
  const modules = useSidebarModules(route)
  const currentModule = route.name === 'module' ? route.id : null
  return (
    <aside className="sidebar">
      <div className="sidebar-top">
        <a className="sidebar-brand" href={href({ name: 'dashboard' })} aria-label="Tally, go to dashboard">
          <TallyMark size={24} />
          <span>Tally</span>
        </a>
      </div>
      <nav className="sidebar-nav" aria-label="Main">
        <button type="button" className="sidebar-item sidebar-search" onClick={openSearch} aria-haspopup="dialog" data-testid="open-search">
          <ViewerIcon name="find" size={18} />
          Search
          <kbd>{SEARCH_KEYS()}</kbd>
        </button>
        <ul className="sidebar-items">
          {ITEMS.map((item) => {
            const current = item.match.includes(route.name) || (item.label === 'Modules' && route.name === 'module' && !modules.some((m) => m.id === currentModule))
            return (
              <li key={item.label}>
                <a className={current ? 'sidebar-item is-current' : 'sidebar-item'} href={href(item.route)} aria-current={current ? 'page' : undefined}>
                  <Icon name={item.icon} size={18} />
                  {item.label}
                </a>
              </li>
            )
          })}
        </ul>
        {modules.length > 0 ? (
          <div className="sidebar-modules">
            <h2 className="sidebar-h">Your modules</h2>
            <ul className="sidebar-items">
              {modules.map((m) => {
                const current = m.id === currentModule
                return (
                  <li key={m.id}>
                    <a
                      className={current ? 'sidebar-module is-current' : 'sidebar-module'}
                      href={href({ name: 'module', id: m.id })}
                      aria-current={current ? 'page' : undefined}
                    >
                      <Swatch colour={m.colour} size={10} />
                      <span className="sidebar-module-name">{m.name}</span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </nav>
      <div className="sidebar-foot">
        <SidebarClaude />
        <SyncSidebar />
        <a className="btn btn-ink sidebar-cta" href={href({ name: 'upload', moduleId: currentModule })}>
          <Icon name="plus" size={16} weight={2.4} />
          New quiz
        </a>
      </div>
    </aside>
  )
}
