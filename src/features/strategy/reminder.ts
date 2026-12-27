const day = (offset: number) => {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}
const WEEKLY = 'RRULE:FREQ=WEEKLY;COUNT=12' // the 90 days of the plan

/** Opens Google Calendar with a weekly event filled in, at 9:00 so its usual alert goes off. */
export const googleWeekly = (title: string, notes: string) =>
  `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: title, details: notes, dates: `${day(7)}T090000/${day(7)}T093000`, recur: WEEKLY })}`

/** Downloads an all-day calendar event with an alert, for any calendar app. */
export function downloadReminder(title: string, notes: string, inDays: number, weekly = false) {
  const text = (s: string) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '')
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//gtmhero//strategy//EN', 'BEGIN:VEVENT',
    `UID:${crypto.randomUUID()}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(inDays)}`, `DTEND;VALUE=DATE:${day(inDays + 1)}`,
    `SUMMARY:${text(title)}`, `DESCRIPTION:${text(notes)}`,
    ...(weekly ? [WEEKLY] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:PT9H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
  ]
  // Lines are at most 75 bytes. 24 characters stay under that in any language.
  const folded = lines.map((l) => (l.length > 70 ? (l.match(/.{1,24}/gu) ?? []).join('\r\n ') : l)).join('\r\n')
  const url = URL.createObjectURL(new Blob([`${folded}\r\n`], { type: 'text/calendar' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: 'gtmhero-reminder.ics' })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
