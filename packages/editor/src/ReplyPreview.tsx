import { X } from 'lucide-react'
import type { TranslationKey } from './i18n'
import './projects.css'

export type Reply = { id: number; nickname: string; text: string }

export function ReplyPreview({ reply, t, cancel }: {
  reply: Reply; t: (key: TranslationKey) => string; cancel?: () => void
}) {
  return <div className="tc-reply">
    <div><b>{t('chat.replyTo')} @{reply.nickname}</b><div>{reply.text}</div></div>
    {cancel && <button type="button" aria-label={t('common.cancel')} onPointerDown={e => e.preventDefault()} onClick={cancel}><X size={15}/></button>}
  </div>
}
