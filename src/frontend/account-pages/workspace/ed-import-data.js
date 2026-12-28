export function nextThreeMonthRange(now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetMonth = start.getMonth() + 3;
  const targetYear = start.getFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const lastDay = new Date(targetYear, month + 1, 0).getDate();
  const end = new Date(targetYear, month, Math.min(start.getDate(), lastDay));
  const key = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return { start: key(start), end: key(end) };
}

const homeworkId = (row) => String(row?.aFaire?.idDevoir ?? row?.idDevoir ?? row?.aFaire?.id ?? row?.id ?? "");
const contentOf = (row) => row?.contenu ?? row?.aFaire?.contenu ?? row?.aFaire?.contenuDeSeance?.contenu;
const objectOf = (value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value === "string") {
    try { const parsed = JSON.parse(value); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}; }
    catch { return {}; }
  }
  return {};
};

function detailRows(details) {
  if (!Array.isArray(details)) return [];
  return details.flatMap((item) => {
    if (Array.isArray(item?.aFaire)) {
      return item.aFaire.map((assignment) => ({ ...item, aFaire: assignment }));
    }
    return [item];
  });
}

export function homeworkDatesMissingDetails(payload) {
  const data = objectOf(payload?.data);
  return Object.entries(data)
    .filter(([date, rows]) => /^\d{4}-\d\d-\d\d$/.test(date) && Array.isArray(rows) && rows.some((row) => {
      const hasAssignment = Boolean(row?.aFaire || row?.idDevoir || row?.aFaire?.idDevoir);
      return hasAssignment && !String(contentOf(row) ?? "").trim();
    }))
    .map(([date]) => date)
    .sort();
}

function withoutComments(value) {
  const out = value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
  delete out.commentaires;
  delete out.comments;
  return out;
}

export function mergeHomeworkDayDetails(payload, date, detailPayload) {
  const original = objectOf(payload?.data)?.[date];
  const detailData = objectOf(detailPayload?.data);
  const rawDetails = detailData.matieres ?? detailData.cours ?? detailData ?? detailPayload?.matieres;
  const details = detailRows(rawDetails);
  if (!Array.isArray(original) || !details.length) return payload;
  const detailsById = new Map(details.map((item) => [homeworkId(item), item]).filter(([id]) => id));
  let changed = false;
  const rows = original.map((row) => {
    const detail = detailsById.get(homeworkId(row));
    if (!detail) return row;
    changed = true;
    const done = row?.fait ?? row?.effectue ?? row?.aFaire?.fait ?? row?.aFaire?.effectue;
    const merged = withoutComments({ ...row, ...detail });
    const aFaire = withoutComments({ ...(row?.aFaire || {}), ...(detail?.aFaire || {}) });
    if (done !== undefined) {
      merged.fait = done;
      aFaire.fait = done;
    }
    if (Object.keys(aFaire).length) merged.aFaire = aFaire;
    if (detail?.contenuDeSeance) merged.contenuDeSeance = withoutComments(detail.contenuDeSeance);
    return merged;
  });
  return changed ? { ...payload, data: { ...objectOf(payload.data), [date]: rows } } : payload;
}
