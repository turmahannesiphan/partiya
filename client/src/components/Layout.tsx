import { useEffect, useState } from 'react'
import { NavLink, Outlet } from 'react-router-dom'

import { useAuth } from '../auth/AuthContext'
import { useChat } from '../chat/ChatContext'
import { isStaff } from '../lib/roles'
import { Avatar } from './Avatar'
import { Icon, type IconName } from './Icon'
import { LevelBadge } from './Level'
import { XpToast } from './XpToast'

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/chats', label: 'Чаты', icon: 'chat' },
  { to: '/map', label: 'Карта', icon: 'map' },
  { to: '/games', label: 'Игры', icon: 'dice' },
  { to: '/groups', label: 'Группы', icon: 'groups' },
  { to: '/people', label: 'Игроки', icon: 'search' },
]

// баннер показываем не сразу — иначе он мелькает при каждой загрузке страницы
function useOfflineBanner(connected: boolean) {
  const [show, setShow] = useState(false)
  useEffect(() => {
    if (connected) {
      setShow(false)
      return
    }
    const timer = setTimeout(() => setShow(true), 1500)
    return () => clearTimeout(timer)
  }, [connected])
  return show
}

export function Layout() {
  const { user } = useAuth()
  const { totalUnread, state } = useChat()
  const offline = useOfflineBanner(state.connected)

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <img src="/favicon.svg" alt="" width={32} height={32} />
          <span>Партия</span>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} className="nav-item">
              <span className="nav-icon"><Icon name={item.icon} /></span>
              <span className="nav-label">{item.label}</span>
              {item.to === '/chats' && totalUnread > 0 && <span className="badge">{totalUnread > 99 ? '99+' : totalUnread}</span>}
            </NavLink>
          ))}
          {isStaff(user!.role) && (
            <NavLink to="/admin" className="nav-item">
              <span className="nav-icon"><Icon name="shield" /></span>
              <span className="nav-label">{user!.role === 'admin' ? 'Админка' : 'Модерация'}</span>
            </NavLink>
          )}
          <NavLink to="/profile" className="nav-item nav-profile">
            <Avatar name={user!.username} size={28} userId={user!.id} version={user!.avatarVersion} />
            <span className="visually-hidden">Профиль</span>
            <span className="nav-label">
              <span className="nav-username">{user!.username}</span>
              <LevelBadge level={user!.level.level} />
            </span>
          </NavLink>
        </nav>
      </aside>

      <main className="main">
        {offline && <div className="conn-banner">Нет соединения — переподключаемся… Сообщения отправятся автоматически</div>}
        <Outlet />
        <XpToast user={user!} />
      </main>
    </div>
  )
}
