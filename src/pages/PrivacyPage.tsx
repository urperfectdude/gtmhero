import { PublicShell } from '@/components/PublicShell'
import { PRIVACY_CONTACT_EMAIL } from '@/lib/links'

const KEPT: [string, string][] = [
  ['Your website address, answers, edits and the strategy', '120 days, or until you delete it'],
  ['The public text of your website', '7 days'],
  ['If you share your strategy with us: your email, website, the time and the wording you agreed to', 'Until you press Stop sharing, delete the strategy, or it expires'],
  ['A scrambled code made from your internet address, used for the daily limit. We never store the address itself', '48 hours'],
  ['Daily totals, such as how many strategies were written. No personal data', 'No limit'],
]

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t border-line pt-6">
      <h2 className="type-h2 text-ink">{title}</h2>
      {children}
    </section>
  )
}

export function PrivacyPage() {
  return (
    <PublicShell>
      <article className="mx-auto max-w-3xl space-y-10 text-body">
        <header>
          <h1 className="type-h1 text-ink">Privacy</h1>
          <p className="mt-3">How the free GTM strategy handles your data, in plain words.</p>
        </header>

        <Part title="What we keep, and for how long">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-ink">
                <th scope="col" className="py-2 pr-4 font-medium">What</th>
                <th scope="col" className="w-2/5 py-2 font-medium">Kept for</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {KEPT.map(([what, how]) => (
                <tr key={what} className="align-top">
                  <td className="py-3 pr-4">{what}</td>
                  <td className="py-3">{how}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            You need a free account to start one. Until you sign in, your website and goal stay in your browser. If you sign up by email, they are also saved with your account until your strategy starts. Your strategy sits behind a private link. Anyone who has the link can view, change or delete it,
            and the link stays in your own browser's history. We store only a scrambled form of it, so we cannot send it to you again. The strategy also belongs to your account, so you find it under Strategy when you log in, and it is deleted with your account. Messages to the plan chat are sent to OpenAI and not stored. Changes they make are.
          </p>
        </Part>

        <Part title="Sharing with our experts">
          <p>
            Sharing is optional and off by default. If you tick the box and press Share my strategy, we see your email, your website, your
            answers and the strategy. We use them only to contact you about help with your go-to-market.
          </p>
          <p>
            Press Stop sharing on your strategy page to delete that record at once. Emails we have already exchanged stay in our mailbox.
            Ask us and we delete them.
          </p>
          <p>
            We look at and use only strategies that were shared with us. We do run the database, so we could technically open others.
          </p>
        </Part>

        <Part title="Who processes your data">
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong className="font-medium text-ink">OpenAI</strong> receives your website's public text and your answers to write the
              strategy. It also searches the web for questions your buyers might ask, and for customers, sales
              channels, tools, alternatives and places that fit your business. Those questions do not contain your company's name. We then open some of the pages it finds to check them.
            </li>
            <li>
              <strong className="font-medium text-ink">Supabase</strong> stores the data and runs the service.
            </li>
          </ul>
          <p>These providers may keep their own copies and backups for a time, under their own terms.</p>
        </Part>

        <Part title="If you create an account">
          <p>
            The content tool is separate. It stores your account email, business details, posts and graphics. It uses your own OpenAI key,
            which is stored encrypted, and sends what it needs for each post to OpenAI under your account.
          </p>
        </Part>

        <Part title="Deleting your data, and contact">
          <p>
            Press Delete my strategy at the end of your strategy page. It removes the strategy, your answers, your edits and any sharing
            for good. For anything else, including a lost link, write to us:
          </p>
          <p>
            {PRIVACY_CONTACT_EMAIL ? (
              <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`} className="break-all text-ink underline decoration-control underline-offset-4 hover:decoration-ink">
                {PRIVACY_CONTACT_EMAIL}
              </a>
            ) : (
              <strong className="text-danger">Contact address not set</strong>
            )}
          </p>
        </Part>
      </article>
    </PublicShell>
  )
}
