import { Link, useParams } from 'react-router-dom'
import { ConversationList } from '../chat/components/ConversationList'
import { ChatWindow } from '../chat/components/ChatWindow'

export function ChatsPage() {
  const { id } = useParams()
  const conversationId = Number(id) || null

  return (
    <div className={`chats ${conversationId ? 'chats-open' : ''}`}>
      <ConversationList />
      {conversationId ? (
        <ChatWindow conversationId={conversationId} />
      ) : (
        <div className="chat-empty">
          <div className="chat-empty-icon" aria-hidden>💬</div>
          <p>Выбери чат из списка или начни новый</p>
          <div className="chat-empty-actions">
            <Link to="/games" className="btn btn-primary">Найти игру</Link>
            <Link to="/people" className="btn btn-ghost">Найти игроков</Link>
          </div>
        </div>
      )}
    </div>
  )
}
