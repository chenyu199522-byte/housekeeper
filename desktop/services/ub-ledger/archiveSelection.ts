export type ArchiveCalendarScope = {
  anchor: string;
  period: string;
  start: string;
  end: string;
  today: string;
};

/** A daily reading must belong to the month containing its selectable moon. */
export function initialArchiveDate(scope: ArchiveCalendarScope): string | null {
  return scope.today.slice(0, 7) === scope.anchor.slice(0, 7) &&
    scope.today >= scope.start && scope.today <= scope.end
    ? scope.today
    : null;
}

/** Filters do not change this scope. A real calendar navigation resets its daily reading. */
export function reconcileArchiveDate(
  selected: string | null,
  previous: ArchiveCalendarScope,
  next: ArchiveCalendarScope,
): string | null {
  const sameCalendar = previous.anchor === next.anchor && previous.period === next.period &&
    previous.start === next.start && previous.end === next.end;
  if (sameCalendar) {
    return previous.today !== next.today && selected === previous.today
      ? initialArchiveDate(next)
      : selected;
  }
  return initialArchiveDate(next);
}
