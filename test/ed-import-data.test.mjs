import test from "node:test";
import assert from "node:assert/strict";
import { homeworkDatesMissingDetails, mergeHomeworkDayDetails, nextThreeMonthRange } from "../src/frontend/account-pages/workspace/ed-import-data.js";

test("the planning import range is three calendar months and clamps month ends", () => {
  assert.deepEqual(nextThreeMonthRange(new Date(2026, 0, 31)), { start: "2026-01-31", end: "2026-04-30" });
  assert.deepEqual(nextThreeMonthRange(new Date(2026, 10, 28)), { start: "2026-11-28", end: "2027-02-28" });
});

test("homework detail fetches only dates with a missing assignment body", () => {
  const payload = { data: {
    "2026-11-03": [{ idDevoir: 2, aFaire: { contenu: "UEsDB" } }],
    "2026-10-28": [{ idDevoir: 1, aFaire: {} }],
    "2026-10-27": [{ matiere: "Maths", contenuDeSeance: {} }],
    invalid: [{ idDevoir: 3 }],
  } };
  assert.deepEqual(homeworkDatesMissingDetails(payload), ["2026-10-28"]);
});

test("day details enrich the matching homework, keep its done flag, and drop comments", () => {
  const payload = { data: { "2026-10-28": [{ idDevoir: 1, titre: "Exercices", fait: true, aFaire: { idDevoir: 1 } }] } };
  const detail = { data: { matieres: [{
    id: 1,
    aFaire: { idDevoir: 1, contenu: "PHA+RmFpcyBsZXMgZXhlcmNpY2VzLjwvcD4=", fait: false,
      commentaires: [{ auteur: "Nom privé", message: "Privé" }] },
    contenuDeSeance: { contenu: "Leçon", commentaires: [{ message: "Privé" }] },
  }] } };
  const merged = mergeHomeworkDayDetails(payload, "2026-10-28", detail).data["2026-10-28"][0];
  assert.equal(merged.aFaire.contenu, "PHA+RmFpcyBsZXMgZXhlcmNpY2VzLjwvcD4=");
  assert.equal(merged.fait, true);
  assert.equal(merged.aFaire.fait, true);
  assert.equal(merged.aFaire.commentaires, undefined);
  assert.equal(merged.contenuDeSeance.contenu, "Leçon");
  assert.equal(merged.contenuDeSeance.commentaires, undefined);
});

test("day details can match assignment rows nested under a subject", () => {
  const payload = { data: { "2026-10-28": [{ aFaire: { idDevoir: 7 }, fait: false }] } };
  const detail = { data: { matieres: [{ matiere: "Français", aFaire: [
    { idDevoir: 7, contenu: "Préparer l’oral." },
    { idDevoir: 8, contenu: "Lire le texte." },
  ] }] } };
  const merged = mergeHomeworkDayDetails(payload, "2026-10-28", detail).data["2026-10-28"][0];
  assert.equal(merged.aFaire.idDevoir, 7);
  assert.equal(merged.aFaire.contenu, "Préparer l’oral.");
  assert.equal(merged.fait, false);
});
