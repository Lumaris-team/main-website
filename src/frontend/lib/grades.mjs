const PERIOD_ORDER = ["trimestre1", "trimestre2", "trimestre3", "semestre1", "semestre2", "examen_blanc", "annee"];
const PERIOD_LABELS = {
  trimestre1: "Trimestre 1",
  trimestre2: "Trimestre 2",
  trimestre3: "Trimestre 3",
  semestre1: "Semestre 1",
  semestre2: "Semestre 2",
  examen_blanc: "Examen blanc",
  annee: "Année",
};
// "semestre" | "trimestre" — detected from the keys the ED feed actually
// emits (live payloads carry periodScheme; the D1 mirror only stores the
// scheme's own keys). Defaults to trimestre when nothing is known.
function periodScheme(data) {
  const g = data?.grades;
  if (g && typeof g === "object" && !g.__error) {
    if (g.periodScheme === "semestre" || Object.keys(g).some((k) => /^semestre\d+$/.test(k))) return "semestre";
    if (Object.keys(g).some((k) => /^trimestre\d+$/.test(k))) return "trimestre";
  }
  const marks = Array.isArray(data?.marks) ? data.marks : [];
  if (marks.some((m) => /^semestre\d+$/.test(String(m?.periode || "")))) return "semestre";
  return "trimestre";
}

// Periods worth displaying for the detected scheme (examen blanc + année
// are shared by both).
function visiblePeriods(scheme) {
  return scheme === "semestre"
    ? ["semestre1", "semestre2", "examen_blanc", "annee"]
    : ["trimestre1", "trimestre2", "trimestre3", "examen_blanc", "annee"];
}
// Cold-session fallback: rebuild the {periode: {matiere: [notes]}} grades
// shape from the ed_marks mirror (source='ed') kept in school_data, so the
// notes view still renders the last synced grades instead of nothing.
function gradesFromSnapshot(cached) {
  const marks = Array.isArray(cached?.marks) ? cached.marks : [];
  if (!marks.length) return null;
  const out = {};
  for (const m of marks) {
    const p = PERIOD_ORDER.includes(m.periode) ? m.periode : "annee";
    const matiere = String(m.matiere || "Sans matière").trim() || "Sans matière";
    if (m.source && m.source !== "ed") continue;
    ((out[p] ||= Object.create(null))[matiere] ||= []).push({
      significatif: truthy(m.non_significatif),
      titre: m.titre,
      note: m.note,
      noteSur: m.note_sur,
      coefficient: m.coefficient,
      moyenne: m.classe_moyenne,
      min: m.classe_min,
      max: m.classe_max,
      date: m.date,
      dateSaisie: m.date_saisie,
      commentaire: m.commentaire,
    });
  }
  return out;
}

function truthy(v) {
  return v === true || v === 1 || ["1", "true", "oui"].includes(String(v ?? "").trim().toLowerCase());
}

function norm(v) {
  return String(v ?? "").trim();
}

function makeNoteId(periode, matiere, note) {
  return [
    norm(periode), norm(matiere), norm(note?.dateSaisie), norm(note?.date),
    norm(note?.titre), norm(note?.note), norm(note?.noteSur),
    norm(note?.coefficient), norm(note?.min), norm(note?.max),
    norm(note?.significatif), norm(note?.moyenne),
  ].join("||");
}

function num(v, fallback = null) {
  const text = norm(v).replace(",", ".");
  if (!text) return fallback;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

// Normalize an ED note or an ed_marks row into one shape.
function normalizeNote(raw, { manual = false } = {}) {
  const n = manual ? {
    note: raw.note,
    noteSur: raw.note_sur,
    coefficient: raw.coefficient,
    significatif: raw.non_significatif, // same slot as ED's nonSignificatif
    max: raw.classe_max,
    min: raw.classe_min,
    moyenne: raw.classe_moyenne,
    titre: raw.titre,
    date: raw.date,
    dateSaisie: raw.date_saisie,
    commentaire: raw.commentaire,
    mark_id: raw.mark_id,
    isNew: truthy(raw.is_new),
  } : raw;
  return {
    ...n,
    manual,
    nonSig: truthy(n.significatif),
    valeur: num(n.note),
    sur: num(n.noteSur, 20),
    coef: num(n.coefficient, 1),
  };
}

// Merge ED grades + manual marks into { periode: { matiere: [notes] } }.
// ed_marks rows with source='ed' are the cron's mirror of the live feed —
// they only feed the "new grade" badges, never the note lists.
function buildIndex(data) {
  const out = {};
  for (const p of PERIOD_ORDER) out[p] = Object.create(null);
  const edNewSigs = new Set();
  const marks = Array.isArray(data?.marks) ? data.marks : [];
  const manualMarks = [];
  for (const m of marks) {
    if (m.source === "ed") {
      if (truthy(m.is_new) && m.signature) edNewSigs.add(String(m.signature));
    } else {
      manualMarks.push(m);
    }
  }
  // If the live feed is unavailable, the synchronized ED marks remain usable.
  const grades = data?.grades && !data.grades.__error ? data.grades
    : gradesFromSnapshot({ marks: marks.filter(m => m.source === "ed") });
  if (grades && !grades.__error && typeof grades === "object") {
    for (const p of PERIOD_ORDER) {
      const matieres = grades[p];
      if (!matieres || typeof matieres !== "object") continue;
      for (const [matiere, notes] of Object.entries(matieres)) {
        if (!Array.isArray(notes)) continue;
        for (const raw of notes) {
          const n = normalizeNote(raw);
          n.isNew = edNewSigs.has(makeNoteId(p, matiere, raw));
          (out[p][matiere] ||= []).push(n);
        }
      }
    }
  }
  for (const m of manualMarks) {
    const p = PERIOD_ORDER.includes(m.periode) ? m.periode : "annee";
    const matiere = String(m.matiere || "Sans matière").trim() || "Sans matière";
    (out[p][matiere] ||= []).push(normalizeNote(m, { manual: true }));
  }
  return out;
}

// Local average: per subject Σ(note/20-scaled × coef) / Σcoef, then the
// general average is the mean of subject averages (each subject counts once).
// Non-significant notes are displayed but excluded from the math.
function computeAverages(index) {
  const result = {};
  for (const p of PERIOD_ORDER) {
    const matieres = index[p] || {};
    const perSubject = Object.create(null);
    let generalSum = 0;
    let generalCount = 0;
    for (const [matiere, notes] of Object.entries(matieres)) {
      let sum = 0;
      let coefSum = 0;
      let counted = 0;
      for (const n of notes) {
        if (n.nonSig || n.valeur === null || !(n.sur > 0) || !(n.coef > 0)) continue;
        sum += (n.valeur / n.sur) * 20 * n.coef;
        coefSum += n.coef;
        counted++;
      }
      const avg = coefSum > 0 ? sum / coefSum : null;
      perSubject[matiere] = { avg, counted, total: notes.length };
      if (avg !== null) { generalSum += avg; generalCount++; }
    }
    result[p] = {
      matieres: perSubject,
      moyenne: generalCount > 0 ? generalSum / generalCount : null,
      subjects: generalCount,
      notes: Object.values(matieres).reduce((a, ns) => a + ns.length, 0),
    };
  }
  return result;
}

// Prefer the actual school calendar. Older ED responses spell it “trimetre”.
export function currentPeriod(grades, date = new Date()) {
  if (PERIOD_ORDER.includes(grades?.currentPeriod)) return grades.currentPeriod;
  const code = (grades?.trimestre ?? grades?.trimetre)?.codePeriode;
  const period = { A001: "trimestre1", A002: "trimestre2", A003: "trimestre3" }[code];
  if (period) return period;
  const month = date.getMonth() + 1;
  // Semester scheme: two ~6-month periods (Sep–Jan, then Feb–Jul).
  if (grades && typeof grades === "object" && Object.keys(grades).some((k) => /^semestre\d+$/.test(k))) {
    return month >= 9 || month <= 1 ? "semestre1" : "semestre2";
  }
  return month >= 9 ? "trimestre1" : month <= 3 ? "trimestre2" : "trimestre3";
}

export { PERIOD_ORDER, PERIOD_LABELS, periodScheme, visiblePeriods, truthy, gradesFromSnapshot, buildIndex, computeAverages };
