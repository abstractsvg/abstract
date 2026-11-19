import type { CSSProperties } from 'react'
import { hueOf, type ChatUser } from '../chat-api'
import './avatar.css'

type AvatarProps = {
  user: Pick<ChatUser, 'name' | 'avatar'>
  size?: 'sm' | 'md' | 'lg' | 'xl'
  className?: string
}

function Avatar({ user, size = 'md', className = '' }: AvatarProps) {
  if (user.avatar) {
    return <img className={`avatar avatar--${size} ${className}`} src={user.avatar} alt="" draggable={false} />
  }
  return (
    <span
      className={`avatar avatar--${size} avatar--letter ${className}`}
      style={{ '--hue': hueOf(user.name) } as CSSProperties}
      aria-hidden="true"
    >
      {user.name.charAt(0).toUpperCase()}
    </span>
  )
}

export default Avatar
