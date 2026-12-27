import { Link } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { Notice } from './notice'

/** Shared "add your key" gate shown at every AI entry point when the caller
 * has no OpenAI key on file. Keeps the message identical everywhere
 * (calendar generation, wireframe/image gen, context save/distill). */
export function OpenAIKeyGateBanner({ className }: { className?: string }) {
  return (
    <Notice tone="warning" icon={KeyRound} className={className}>
      Add your OpenAI API key in Settings to generate content.{' '}
      <Link to="/settings" className="font-medium underline underline-offset-2 hover:no-underline">
        Go to Settings
      </Link>
    </Notice>
  )
}
