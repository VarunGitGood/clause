// Redaction of free text Clause keeps from a source (Calendar notes) before it is stored, logged or sent to a model:
// addresses other than the parties', phone numbers, meeting join links and passcodes.

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// Separated groups only (555-123-4567, (555) 123 4567, +44 20 7946 0958), so dates, amounts, ids and tracking numbers stay.
const PHONE = /(?<![\w-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,4}\)|\d{2,4})[ .-]\d{3,4}[ .-]\d{3,4}(?![\w-])/g;

// URLs end before trailing punctuation ("…/abc-defg-hij." keeps the full stop).
const MEETING = /https?:\/\/(?:meet\.google\.com|(?:[\w-]+\.)?zoom\.us|teams\.microsoft\.com|teams\.live\.com|[\w-]+\.webex\.com)\/[^\s,;)]*[^\s,;.)]/gi;
const PASSCODE = /\b(passcode|password|meeting id|pin)(\s*[:#]\s*)[\w-]+/gi;

/** `keep`: the parties' addresses, which stay. */
export function redact(text: string, keep: string[] = []) {
  const kept = new Set(keep.map((e) => e.toLowerCase()));
  return text
    .replace(MEETING, '[meeting link]')
    .replace(PASSCODE, '$1$2[redacted]')
    .replace(EMAIL, (e) => (kept.has(e.toLowerCase()) ? e : '[email]'))
    .replace(PHONE, '[phone]');
}
