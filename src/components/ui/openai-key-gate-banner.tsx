import { Link } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Shared "add your key" gate shown at every AI entry point when the caller
 * has no OpenAI key on file — keeps the message identical everywhere
 * (calendar generation, wireframe/image gen, context save/distill). */
export function OpenAIKeyGateBanner({ className }: { className?: string }) {
  return (
    <div className={cn('flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-800', className)}>
      <KeyRound className="size-4 shrink-0" />
      <span>
        Add your OpenAI API key in Settings to generate content.{' '}
        <Link to="/settings" className="font-medium underline hover:no-underline">
          Go to Settings
        </Link>
      </span>
    </div>
  )
}
