import type { Language, MessageKey } from '@/lib/i18n/messages';

/** "Today", "Yesterday" or a date. */
export function formatDay(
  day: { date: Date; daysAgo: number },
  language: Language,
  t: (key: MessageKey) => string
): string {
  if (day.daysAgo <= 0) return t('history.today');
  if (day.daysAgo === 1) return t('history.yesterday');
  return new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', year: 'numeric' }).format(day.date);
}
