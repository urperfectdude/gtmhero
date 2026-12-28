import { Check, Circle, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Stage } from './types'

// Real stages, in order. "Reading" covers fetching the pages and pulling the facts out of them.
const STEPS: { label: string; stages: Stage[] }[] = [
  { label: 'Reading your site', stages: ['crawl', 'understand'] },
  { label: 'Three researchers are studying your market', stages: ['scout'] },
  { label: 'Three strategists are proposing plans', stages: ['propose'] },
  { label: 'The lead strategist is choosing your focus', stages: ['focus'] },
  { label: 'Asking AI about your market', stages: ['search'] },
  { label: 'Writing your AI search report', stages: ['report'] },
  { label: 'Researching tools, rivals and places', stages: ['research'] },
  { label: 'Comparing what we found', stages: ['compare'] },
  { label: 'Planning your 90 days', stages: ['plan'] },
  { label: 'Two reviewers are testing the plan', stages: ['critique'] },
  { label: 'Writing your first week', stages: ['week'] },
]

export function Progress({ stage, fromDescription }: { stage: Stage; fromDescription: boolean }) {
  const current = STEPS.findIndex((s) => s.stages.includes(stage))
  const label = (i: number) => (i === 0 && fromDescription ? 'Reading your description' : STEPS[i].label)
  return (
    <div>
      <p role="status" className="sr-only">
        Step {current + 1} of {STEPS.length}: {label(current)}
      </p>
      <ol className="space-y-4">
        {STEPS.map((step, i) => {
          const Icon = i < current ? Check : i === current ? LoaderCircle : Circle
          return (
            <li key={step.label} aria-current={i === current ? 'step' : undefined} className="flex items-center gap-3">
              <Icon
                aria-hidden="true"
                className={cn('size-5 shrink-0', i < current ? 'text-ok' : i === current ? 'animate-spin text-ink' : 'text-control')}
              />
              <span className={i === current ? 'font-medium text-ink' : i < current ? 'text-body' : 'text-muted'}>
                {label(i)}
                {i < current && <span className="sr-only"> (done)</span>}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
