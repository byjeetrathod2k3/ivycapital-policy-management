export function toIstDateString(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function getMonthBounds(monthOffset = 0): { from: string; to: string; label: string } {
  const istToday = toIstDateString(new Date());
  const [yStr, mStr] = istToday.split('-');
  const baseDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + monthOffset, 1));
  const y = baseDate.getUTCFullYear();
  const m = baseDate.getUTCMonth();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const from = `${y}-${String(m + 1).padStart(2, '0')}-01`;
  const to = `${y}-${String(m + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  const monthName = baseDate.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return { from, to, label: `${monthName} 1 – ${monthName} ${lastDay}` };
}

export function getRollingBounds(daysOffset: number): { from: string; to: string } {
  const now = new Date();
  const todayIso = toIstDateString(now);
  const shiftedIso = toIstDateString(new Date(now.getTime() + daysOffset * 86400000));
  return daysOffset >= 0
    ? { from: todayIso, to: shiftedIso }
    : { from: shiftedIso, to: todayIso };
}
