import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Sparkles, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Choice } from '@/components/ui/choice'
import { bareField, fieldFrame, FieldGroup, Textarea } from '@/components/ui/field'
import { cn } from '@/lib/utils'
import { strategyErrorText, usePlanChat, useStrategyAction } from './queries'
import { CHAT_MAX, type StrategyView } from './types'

const IDEAS = ['Make this week lighter', 'Add a follow-up message', 'Add a task for LinkedIn']

interface Turn {
  you: string
  ai: string
  changed: boolean
}

/** A small floating chat that changes the plan on the page. Not a dialog: the plan stays readable and
 * usable next to it. The conversation is kept only while the page is open. */
export function PlanChat({ token, view }: { token: string; view: StrategyView }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const chat = usePlanChat(token)
  const undo = useStrategyAction(token)
  const input = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const busy = chat.isPending || undo.isPending
  const empty = view.chats_left === 0

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [turns, chat.isPending, chat.isError, open])

  function close() {
    setOpen(false)
    // After the button is back in the page.
    setTimeout(() => opener.current?.focus())
  }

  function send(message: string) {
    if (!message.trim() || busy || empty) return
    const before = JSON.stringify(view.result)
    undo.reset()
    chat.mutate(
      { message: message.trim(), turns: turns.map(({ you, ai }) => ({ you, ai })) },
      {
        onSuccess: ({ reply, view: next }) => {
          setTurns((t) => [...t, { you: message.trim(), ai: reply, changed: JSON.stringify(next.result) !== before }])
          setText('')
        },
        // Send was disabled meanwhile, which drops the focus and with it the Escape key.
        onSettled: () => setTimeout(() => input.current?.focus()),
      },
    )
  }

  if (!open) {
    return (
      <Button ref={opener} type="button" size="lg" onClick={() => setOpen(true)} className="fixed right-4 bottom-4 z-30 rounded-full shadow-lg sm:right-6 sm:bottom-6 print:hidden">
        <Sparkles className="size-4" aria-hidden="true" />
        Change with AI
      </Button>
    )
  }
  return (
    <section
      aria-label="Change your plan with AI"
      onKeyDown={(e) => e.key === 'Escape' && close()}
      className="fixed inset-x-3 bottom-3 z-30 flex max-h-[min(32rem,calc(100dvh-6rem))] animate-slide flex-col rounded-xl border border-line bg-white shadow-xl sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-96 print:hidden"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line py-1.5 pr-1.5 pl-4">
        <h2 className="text-sm font-medium">Change your plan</h2>
        <Button type="button" variant="ghost" size="icon" onClick={close} aria-label="Close">
          <X className="size-4" />
        </Button>
      </div>
      <div ref={log} role="log" aria-live="polite" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm">
        {turns.length === 0 && !chat.isPending && (
          <>
            <p className="text-body">Say what to add or change. The plan updates right away, and you can undo it.</p>
            <div className="flex flex-wrap gap-2">
              {IDEAS.map((idea) => (
                <Choice key={idea} selected={false} onClick={() => send(idea)} className="px-3 py-1 text-sm">
                  {idea}
                </Choice>
              ))}
            </div>
          </>
        )}
        {turns.map((t, i) => (
          <div key={i} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-sunk px-3 py-2 break-words whitespace-pre-wrap">{t.you}</p>
            <p className="break-words text-ink">{t.ai}</p>
            {t.changed && i === turns.length - 1 && view.can_undo && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={undo.isPending}
                disabled={busy}
                onClick={() => undo.mutate({ action: 'undo' }, { onSuccess: () => setTurns((all) => all.map((x, n) => (n === i ? { ...x, ai: `${x.ai} (Undone)`, changed: false } : x))), onSettled: () => setTimeout(() => input.current?.focus()) })}
              >
                {!undo.isPending && <Undo2 className="size-3.5" aria-hidden="true" />}
                Undo
              </Button>
            )}
          </div>
        ))}
        {chat.isPending && (
          <div className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-lg bg-sunk px-3 py-2 break-words whitespace-pre-wrap">{chat.variables.message}</p>
            <p className="animate-pulse text-body">Working on it…</p>
          </div>
        )}
        {(chat.isError || undo.isError) && (
          <p role="alert" className="text-danger">
            {strategyErrorText(undo.error ?? chat.error)}
          </p>
        )}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send(text)
        }}
        className="border-t border-line p-3"
      >
        <FieldGroup label="Your message" labelHidden>
          <div className={cn(fieldFrame, 'flex items-end gap-1')}>
            <Textarea
              ref={input}
              rows={1}
              maxLength={CHAT_MAX}
              value={text}
              disabled={empty}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
                e.preventDefault()
                send(text)
              }}
              placeholder={empty ? 'No messages left' : 'e.g. Swap calls for emails'}
              className={cn(bareField, 'field-sizing-content max-h-28 min-h-9 flex-1 resize-none py-2')}
            />
            <Button type="submit" size="icon" disabled={!text.trim() || busy || empty} aria-label="Send">
              <ArrowUp className="size-4" />
            </Button>
          </div>
        </FieldGroup>
        {view.chats_left <= 5 && <p className="mt-2 text-xs text-muted">{view.chats_left} messages left for this plan.</p>}
      </form>
    </section>
  )
}
