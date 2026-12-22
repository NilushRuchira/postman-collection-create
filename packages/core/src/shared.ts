export const SAMPLE_DATE = '2026-01-01T00:00:00.000Z';
export const SAMPLE_UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

/** Example text for a string field, judged from its name. */
export function sampleString(name: string): string {
  if (/email/i.test(name)) return 'user@example.com';
  if (/password/i.test(name)) return 'Password123!';
  if (/phone|mobile/i.test(name)) return '+14155552671';
  if (/ur[il]$/i.test(name)) return 'https://example.com';
  if (/uuid|guid/i.test(name)) return SAMPLE_UUID;
  if (/(date|At)$/.test(name)) return SAMPLE_DATE;
  return 'string';
}

/** Repeats or cuts text to satisfy length limits. */
export function fitLength(text: string, min: unknown, max: unknown): string {
  const padded = typeof min === 'number' && text.length < min ? text.padEnd(min, text) : text;
  return typeof max === 'number' ? padded.slice(0, max) : padded;
}

/** Placeholder for a path parameter: an unknown id is more often "1" than "string". */
export function pathValue(name: string, value: string): string {
  return value === 'string' && /id$/i.test(name) ? '1' : value;
}

export function toText(value: unknown): string {
  if (Array.isArray(value)) return value.map(toText).join(',');
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
}

export function humanize(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Turns a collection name into a safe file name, without an extension. */
export function fileNameFor(name: string): string {
  return name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'collection';
}
