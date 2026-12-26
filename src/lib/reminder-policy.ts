export function isWithinReminderWindow(date: Date, timeZone: string, startHour: number, endHour: number) {
  const hour = Number(
    new Intl.DateTimeFormat("en", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(date),
  );
  return hour >= startHour && hour < endHour;
}

export function nextAllowedReminderTime(
  date: Date,
  timeZone: string,
  startHour: number,
  endHour: number,
) {
  let candidate = new Date(date);
  for (let attempt = 0; attempt < 96; attempt += 1) {
    if (isWithinReminderWindow(candidate, timeZone, startHour, endHour)) {
      return candidate;
    }
    candidate = new Date(candidate.getTime() + 15 * 60_000);
  }
  throw new Error("Could not find an allowed reminder time in the next 24 hours");
}
