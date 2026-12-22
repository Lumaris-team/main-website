// A calendar date denotes a local day. A timestamp denotes an instant, which
// may fall on a different day in the student's timezone.
export function taskDate(value) {
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T00:00:00" : value);
}
export function taskDay(value) {
  if (!value) return "";
  const d = taskDate(value);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = n => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}
export function taskDone(value) {
  return value === true || value === 1 || ["1", "true"].includes(String(value).trim().toLowerCase());
}
