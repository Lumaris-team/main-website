const numberText = (value, fractionDigits = 8) => new Intl.NumberFormat("fr-FR", {
  useGrouping: false,
  maximumFractionDigits: fractionDigits,
}).format(value);

const parseNumber = (raw) => {
  const text = String(raw ?? "").trim().replace(",", ".");
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/** Format the source score and, only when useful, its equivalent on /20. */
export function formatGradeScore(rawValue, rawScale = "20") {
  const raw = String(rawValue ?? "").trim();
  if (!raw) return { score: "", equivalent: "", exact: null, atMaximum: false };

  const value = parseNumber(rawValue);
  const scale = parseNumber(rawScale) ?? 20;
  if (value === null) return { score: raw, equivalent: "", exact: null, atMaximum: false };

  const score = `${numberText(value)}/${numberText(scale)}`;
  const atMaximum = scale > 0 && Math.abs(value - scale) < 1e-9;
  if (scale <= 0 || Math.abs(scale - 20) < 1e-9 || atMaximum) {
    return { score, equivalent: "", exact: null, atMaximum };
  }

  const converted = value / scale * 20;
  const rounded = Math.round(converted * 100) / 100;
  const exact = Math.abs(converted - rounded) < 1e-9;
  return {
    score,
    equivalent: `${exact ? "=" : "≈"} ${numberText(rounded, 2)}/20`,
    exact,
    atMaximum: false,
  };
}
