// Google resources are extensible. Check the fields consumed by the sync engine
// and preserve bounded unknown fields for lossless round trips.
import { bool, bounded, calendarId, dictionary, integer, list, optional, shape, str, type Guard } from '../validation';

const text = optional(str);
const flag = optional(bool);
const timestamp = shape({ date: text, dateTime: text, timeZone: text }, true);
const person = shape({ email: text, displayName: text, self: flag, responseStatus: text }, true);
export const eventResource = shape({
  id: calendarId, eventType: text, kind: text, taskId: text, status: text, etag: text, htmlLink: text, summary: text, description: text,
  location: text, colorId: text, created: text, updated: text, start: optional(timestamp), end: optional(timestamp),
  recurrence: optional(list(str)), recurringEventId: text, originalStartTime: optional(timestamp),
  iCalUID: text, transparency: text, visibility: text, guestsCanInviteOthers: flag, locked: flag,
  hangoutLink: text, organizer: optional(person), attendees: optional(list(person)),
  attachments: optional(list(shape({ fileUrl: text, title: text, mimeType: text }, true))),
  reminders: optional(shape({ useDefault: flag, overrides: optional(list(shape({
    method: text, minutes: optional(integer(0, 40320)),
  }, true))) }, true)),
  extendedProperties: optional(shape({ private: optional(dictionary(str)), shared: optional(dictionary(str)) }, true)),
}, true);
const calendar = shape({
  id: calendarId, summary: str, description: text, primary: flag, accessRole: text, backgroundColor: text,
  foregroundColor: text, selected: flag, hidden: flag,
}, true);
export const calendarsPage = shape({ items: optional(list(calendar, 250)), nextPageToken: text }, true);
export const eventsPage = optional(shape({ items: optional(list(eventResource, 2500)), nextPageToken: text, nextSyncToken: text }, true));
export const apiError = shape({ error: optional(shape({ status: text, message: text,
  errors: optional(list(shape({ reason: text }, true))),
}, true)) }, true);

export function checkedResponse<T>(value: unknown, guard: Guard<T>): T {
  if (!bounded(value) || !guard(value)) throw new Error('Invalid Google Calendar response.');
  return value;
}
