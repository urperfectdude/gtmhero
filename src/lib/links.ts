/** The one booking link. Always open it in a new tab with target="_blank" and rel="noopener". */
export const BOOK_CALL_URL = 'https://cal.com/prashantnayak/gtm-execution?overlayCalendar=true'

/** Contact for data requests. Shown on the privacy page only. scripts/check-privacy-contact.sh stops
 * a deploy while it is empty. */
export const PRIVACY_CONTACT_EMAIL = 'prashantnayak4444@yahoo.com'

/** The free strategy is offered only where its service is deployed (repo variable VITE_STRATEGY_URL), and always in
 * local development. Without it the site sends people to sign-up instead of a form that cannot answer. */
export const STRATEGY_OPEN = import.meta.env.DEV || !!import.meta.env.VITE_STRATEGY_URL
export const START_LABEL = STRATEGY_OPEN ? 'Get my free GTM strategy' : 'Get started'

/** The blog is static pages outside the HashRouter (scripts/blog.ts), so link to it with a plain <a>. */
export const BLOG_URL = `${import.meta.env.BASE_URL}blog/`

export const searchUrl = (text: string) => `https://www.google.com/search?q=${encodeURIComponent(text)}`
