type WeeklyHours = { weekday: number; opens: number; closes: number };
type ServiceTiming = { duration_minutes: number; buffer_minutes: number };

const dayMinutes = 1440;
const weekMinutes = 7 * dayMinutes;

export function weeklyServiceFit(rules: WeeklyHours[], services: ServiceTiming[]) {
  const ranges = rules.map((rule) => ({
    opens: rule.weekday * dayMinutes + rule.opens,
    closes: rule.weekday * dayMinutes + rule.closes,
  })).sort((first, second) => first.opens - second.opens);

  // Repeat the week to measure a contiguous block that crosses Saturday into Sunday.
  const merged: { opens: number; closes: number }[] = [];
  for (const range of [...ranges, ...ranges.map(({ opens, closes }) => ({
    opens: opens + weekMinutes, closes: closes + weekMinutes,
  }))]) {
    const last = merged.at(-1);
    if (last && range.opens <= last.closes) last.closes = Math.max(last.closes, range.closes);
    else merged.push({ ...range });
  }

  return services.map((service) => merged.some(({ opens, closes }) => {
    const firstSlotStart = Math.ceil(opens / 15) * 15;
    return firstSlotStart + service.duration_minutes + service.buffer_minutes <= closes;
  }));
}
