import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function CopyButton({ text, label = 'Copy', icon: Icon = Copy, variant = 'secondary' }: { text: string; label?: string; icon?: typeof Copy; variant?: 'secondary' | 'ghost' }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  async function copy() {
    const ok = await navigator.clipboard.writeText(text).then(() => true, () => false)
    setState(ok ? 'done' : 'failed')
    setTimeout(() => setState('idle'), 2500)
  }
  return (
    <Button type="button" variant={variant} size="sm" onClick={copy} className="print:hidden">
      {state === 'done' ? <Check className="size-3.5" aria-hidden="true" /> : <Icon className="size-3.5" aria-hidden="true" />}
      <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? 'Copy did not work' : label}</span>
    </Button>
  )
}
