import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { chatApi, RANK } from '../chat-api'
import { ChatIcon, GamesIcon, GlobeIcon, Icon, MusicIcon, PuzzleIcon, SparklesIcon, UserIcon } from './icons'
import './sidebar.css'

type NavItem = {
  id: string
  label: string
  icon: ReactNode
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'home',
    label: 'Home',
    icon: <img className="nav__logo" src="/logo.png" alt="" aria-hidden="true" />,
  },
  {
    id: 'browser',
    label: 'Browser',
    icon: <GlobeIcon className="nav__icon" />,
  },
  {
    id: 'extensions',
    label: 'Extensions',
    icon: <PuzzleIcon className="nav__icon" />,
  },
  {
    id: 'games',
    label: 'Games',
    icon: <GamesIcon className="nav__icon" />,
  },
  {
    id: 'profile',
    label: 'Profile',
    icon: <UserIcon className="nav__icon" />,
  },
  {
    id: 'ai',
    label: 'ai (free!!!)',
    icon: <SparklesIcon className="nav__icon" />,
  },
  {
    id: 'music',
    label: 'Music',
    icon: <MusicIcon className="nav__icon" />,
  },
  {
    id: 'chat',
    label: 'Chat',
    icon: <ChatIcon className="nav__icon" />,
  },
]

const order = (index: number) => ({ '--order': index }) as CSSProperties

type SidebarProps = {
  active: string
  onSelect: (id: string) => void
}

function Sidebar({ active, onSelect }: SidebarProps) {
  const [canAdmin, setCanAdmin] = useState(false)

  useEffect(() => {
    let current = true
    const checkRole = () => {
      chatApi.me()
        .then(({ profile }) => {
          if (current) setCanAdmin(Boolean(profile && RANK[profile.role] >= RANK.admin))
        })
        .catch(() => {
          if (current) setCanAdmin(false)
        })
    }
    checkRole()
    window.addEventListener('abstract:session-change', checkRole)
    return () => {
      current = false
      window.removeEventListener('abstract:session-change', checkRole)
    }
  }, [])

  const items = canAdmin
    ? [...NAV_ITEMS, { id: 'admin', label: 'Admin', icon: <AdminIcon className="nav__icon" /> }]
    : NAV_ITEMS

  return (
    <aside className="nav">
      <nav className="nav__items">
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={`nav__item ${active === item.id ? 'nav__item--active' : ''}`}
            style={order(index)}
            onClick={() => onSelect(item.id)}
            aria-label={item.label}
            aria-current={active === item.id ? 'page' : undefined}
          >
            {item.icon}
          </button>
        ))}
      </nav>

      <button
        type="button"
        className={`nav__item nav__settings ${active === 'settings' ? 'nav__item--active' : ''}`}
        style={order(items.length + 1)}
        onClick={() => onSelect('settings')}
        aria-label="Settings"
        aria-current={active === 'settings' ? 'page' : undefined}
      >
        <Icon className="nav__icon">
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
          <circle cx="12" cy="12" r="3" />
        </Icon>
      </button>
    </aside>
  )
}

function AdminIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  )
}

export default Sidebar
