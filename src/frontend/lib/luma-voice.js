// Voix de Luma, partagée par l'espace élève et l'espace parents.
// La voix hébergée est essayée une fois ; si elle est indisponible, la voix
// française du navigateur prend le relais jusqu'au rechargement de la page.

let hostedVoice = true;
let currentUtterance = null; // Safari et Chrome perdent onend si l'objet est libéré.

/** Audio en base64, ou "" quand il faut utiliser la voix du navigateur. */
export async function hostedSpeech(request, text) {
  if (!hostedVoice) return "";
  try {
    const result = await request({ text, fallback: true });
    if (result?.audio) return result.audio;
  } catch { /* La voix du navigateur prend le relais. */ }
  hostedVoice = false;
  return "";
}

const PREFERRED = /audrey|am[ée]lie|aur[ée]lie|marie|virginie|denise|hortense|julie|google fran/i;
function frenchVoice() {
  const voices = (window.speechSynthesis?.getVoices?.() || []).filter(voice => /^fr/i.test(voice.lang));
  return voices.find(voice => PREFERRED.test(voice.name)) || voices.find(voice => /^fr[-_]FR/i.test(voice.lang)) || voices[0] || null;
}
// Certains navigateurs ne chargent leurs voix qu'après un premier appel.
try { window.speechSynthesis?.getVoices?.(); } catch { /* Facultatif. */ }

// Les longues phrases d'un seul bloc sont coupées par certains navigateurs.
function chunks(text) {
  const result = [];
  for (const sentence of text.match(/[^.!?…]+[.!?…]*\s*/g) || [text]) {
    const last = result.at(-1);
    if (last && last.length + sentence.length <= 180) result[result.length - 1] = last + sentence;
    else result.push(sentence);
  }
  return result;
}

function utter(text, setStop) {
  const synth = window.speechSynthesis;
  return new Promise(resolve => {
    const utterance = new window.SpeechSynthesisUtterance(text);
    const voice = frenchVoice();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || "fr-FR";
    let timer = 0;
    const finish = () => { clearTimeout(timer); if (currentUtterance === utterance) currentUtterance = null; resolve(); };
    utterance.onend = finish;
    utterance.onerror = finish;
    // Sans ce délai, un navigateur qui bloque la voix sans prévenir figerait Luma.
    timer = setTimeout(() => { synth.cancel(); finish(); }, 5000 + text.length * 120);
    setStop(() => { synth.cancel(); finish(); });
    currentUtterance = utterance;
    synth.speak(utterance);
  });
}

/** Lit le texte avec la voix du navigateur. onStop reçoit la fonction d'arrêt. */
export async function speakWithBrowser(text, onStop = () => {}) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return; // La réponse reste affichée.
  let stopped = false;
  for (const part of chunks(text)) {
    if (stopped) return;
    await utter(part, stop => onStop(() => { stopped = true; stop(); }));
  }
}

/** Délai au-delà duquel une demande est considérée comme longue. */
export const ANNOUNCE_DELAY = 2500;
export const LONG_REQUEST_LINE = "Je vais analyser ça, un instant.";

const TOPICS = [
  [/\b(notes?|moyennes?|bulletins?|resultats?)\b/, "notes"],
  [/\b(devoirs?|taches?|controles?|evaluations?|interros?)\b/, "devoirs"],
  [/\b(planning|emploi du temps|agenda|horaires?)\b/, "planning"],
  [/\b(cours|chapitres?|fiches?|lecons?|matieres?)\b/, "cours"],
];
const LABELS = {
  student: { notes: "tes notes", devoirs: "tes devoirs", planning: "ton planning", cours: "tes cours" },
  parent: { notes: "les notes", devoirs: "les devoirs", planning: "le planning", cours: "les cours" },
};
const HEAVY = /\b(analyse[rsz]?|resume[rsz]?|compare[rsz]?|bilan|fai[st] le point|organise[rsz]?|prepare[rsz]?|cherche[rsz]?|retrouve[rsz]?|verifie[rsz]?|calcule[rsz]?|liste[rsz]?)\b/;
const PERSONAL = /\b(mes|mon|ma|ses|son|sa|ai-je|j'ai|a-t-il|a-t-elle|aujourd'hui|demain|hier|semaine|mois|trimestre|prochaine?s?|derniere?s?)\b/;

/** Phrase à dire avant une demande qui s'annonce longue, sinon "". */
export function announcementFor(text, audience = "student") {
  const clean = String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'").toLowerCase();
  const heavy = HEAVY.test(clean);
  const topic = TOPICS.find(([pattern]) => pattern.test(clean))?.[1];
  if (topic && (heavy || PERSONAL.test(clean))) return `Je vais analyser ${LABELS[audience][topic]}, un instant.`;
  return heavy || clean.length > 180 ? LONG_REQUEST_LINE : "";
}
