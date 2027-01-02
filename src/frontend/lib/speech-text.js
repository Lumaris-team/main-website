// Turns written maths and units into words that a French voice reads properly.
// Pure functions: they are shared by every voice and covered by tests.

const GREEK = {
  alpha: "alpha", beta: "bêta", gamma: "gamma", delta: "delta", epsilon: "epsilon", varepsilon: "epsilon",
  theta: "thêta", lambda: "lambda", mu: "mu", nu: "nu", pi: "pi", rho: "rho", sigma: "sigma", tau: "tau",
  phi: "phi", varphi: "phi", omega: "oméga", Delta: "delta", Omega: "oméga", Sigma: "sigma",
};
const WORDS = {
  times: "fois", cdot: "fois", div: "divisé par", pm: "plus ou moins", mp: "moins ou plus",
  leq: "inférieur ou égal à", le: "inférieur ou égal à", leqslant: "inférieur ou égal à",
  geq: "supérieur ou égal à", ge: "supérieur ou égal à", geqslant: "supérieur ou égal à",
  neq: "différent de", ne: "différent de", approx: "environ égal à", simeq: "environ égal à", equiv: "congru à",
  infty: "l'infini", to: "tend vers", rightarrow: "donne", longrightarrow: "donne", mapsto: "donne",
  Rightarrow: "donc", implies: "donc", Leftrightarrow: "équivaut à", iff: "équivaut à",
  in: "appartient à", notin: "n'appartient pas à", subset: "est inclus dans", cup: "union", cap: "inter",
  forall: "pour tout", exists: "il existe", emptyset: "l'ensemble vide", perp: "perpendiculaire à", parallel: "parallèle à",
  sin: "sinus", cos: "cosinus", tan: "tangente", ln: "logarithme népérien", log: "logarithme", exp: "exponentielle",
  lim: "limite", sum: "somme", prod: "produit", int: "intégrale", circ: "degrés", degree: "degrés", dots: "et ainsi de suite", ldots: "et ainsi de suite", cdots: "et ainsi de suite",
};
const SETS = { R: "l'ensemble des réels", N: "l'ensemble des entiers naturels", Z: "l'ensemble des entiers relatifs", Q: "l'ensemble des rationnels", C: "l'ensemble des complexes" };
const SYMBOLS = {
  "×": "fois", "⋅": "fois", "÷": "divisé par", "±": "plus ou moins", "≤": "inférieur ou égal à", "≥": "supérieur ou égal à",
  "≠": "différent de", "≈": "environ égal à", "∞": "l'infini", "π": "pi", "→": "donne", "⇒": "donc", "⇔": "équivaut à",
  "∈": "appartient à", "∉": "n'appartient pas à", "∀": "pour tout", "∃": "il existe", "∪": "union", "∩": "inter",
  "∑": "somme", "∫": "intégrale", "α": "alpha", "β": "bêta", "θ": "thêta", "λ": "lambda", "μ": "mu", "Δ": "delta", "Ω": "oméga", "ω": "oméga",
};
const SUPERSCRIPTS = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "ⁿ": "n" };
const UNITS = [
  ["km/h", "kilomètres par heure"], ["m/s²", "mètres par seconde carrée"], ["m/s", "mètres par seconde"],
  ["g/mol", "grammes par mole"], ["mol/L", "moles par litre"], ["g/L", "grammes par litre"],
  ["kg/m³", "kilogrammes par mètre cube"], ["g/cm³", "grammes par centimètre cube"],
  ["km²", "kilomètres carrés"], ["cm²", "centimètres carrés"], ["mm²", "millimètres carrés"], ["m²", "mètres carrés"],
  ["cm³", "centimètres cubes"], ["dm³", "décimètres cubes"], ["m³", "mètres cubes"],
  ["°C", "degrés Celsius"], ["°", "degrés"], ["kWh", "kilowattheures"], ["km", "kilomètres"], ["cm", "centimètres"],
  ["mm", "millimètres"], ["kg", "kilogrammes"], ["mg", "milligrammes"], ["mL", "millilitres"], ["cL", "centilitres"],
  ["Hz", "hertz"], ["kJ", "kilojoules"], ["min", "minutes"], ["m", "mètres"], ["g", "grammes"], ["L", "litres"],
  ["N", "newtons"], ["J", "joules"], ["W", "watts"], ["V", "volts"], ["A", "ampères"], ["%", "pour cent"],
];

/** Index just after the brace that closes the one at `start`, or -1. */
function closing(text, start) {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    if (text[index] === "{") depth++;
    else if (text[index] === "}" && --depth === 0) return index + 1;
  }
  return -1;
}

/** Replaces \name{…}{…}, however deep its arguments are nested. */
function command(text, name, count, write) {
  const marker = `\\${name}`;
  let from = 0;
  for (;;) {
    const start = text.indexOf(marker, from);
    if (start < 0) return text;
    let cursor = start + marker.length;
    if (/[a-zA-Z]/.test(text[cursor] || "")) { from = cursor; continue; }
    let option = "";
    if (text[cursor] === "[") {
      const end = text.indexOf("]", cursor);
      if (end > 0) { option = text.slice(cursor + 1, end); cursor = end + 1; }
    }
    const parts = [];
    while (parts.length < count) {
      while (text[cursor] === " ") cursor++;
      if (text[cursor] === "{") {
        const end = closing(text, cursor);
        if (end < 0) break;
        parts.push(text.slice(cursor + 1, end - 1));
        cursor = end;
      } else if (text[cursor]) parts.push(text[cursor++]);
      else break;
    }
    if (parts.length < count) { from = start + marker.length; continue; }
    text = `${text.slice(0, start)} ${write(...parts, option)} ${text.slice(cursor)}`;
    from = start;
  }
}

function fraction(top, bottom) {
  const names = { 2: "demi", 3: "tiers", 4: "quart" };
  const name = /^\d+$/.test(top.trim()) ? names[bottom.trim()] : "";
  if (name) return `${top.trim()} ${name}${Number(top) > 1 && name !== "tiers" ? "s" : ""}`;
  return /[+\-=]/.test(top + bottom) ? `${top}, le tout sur ${bottom},` : `${top} sur ${bottom}`;
}

function power(exponent) {
  const value = exponent.trim();
  if (value === "2") return " au carré";
  if (value === "3") return " au cube";
  return ` puissance ${value}`;
}

function formula(source) {
  let text = source
    .replace(/\\(?:left|right|displaystyle|textstyle|limits|quad|qquad)(?![a-zA-Z])|\\[,;!:]/g, " ")
    .replace(/\^\s*(?:\\circ(?![a-zA-Z])|\{\s*\\circ\s*\})/g, " degrés ")
    .replace(/\\(?:big|Big|bigg|Bigg)[lr]?/g, " ")
    .replace(/\\\\|&/g, ", ")
    .replace(/\\(?:begin|end)\{[^}]*\}/g, " ");
  for (const name of ["dfrac", "tfrac", "frac"]) text = command(text, name, 2, fraction);
  text = command(text, "sqrt", 1, (value, root) => root && root !== "2"
    ? `racine ${root === "3" ? "cubique" : `${root}-ième`} de ${value}` : `racine carrée de ${value}`);
  text = command(text, "vec", 1, (value) => `vecteur ${value}`);
  text = command(text, "overrightarrow", 1, (value) => `vecteur ${value}`);
  text = command(text, "overline", 1, (value) => `${value} barre`);
  text = command(text, "mathbb", 1, (value) => SETS[value.trim()] || value);
  for (const name of ["text", "mathrm", "mathbf", "mathit", "operatorname", "boxed"]) text = command(text, name, 1, (value) => value);
  return operations(text
    .replace(/\\([a-zA-Z]+)/g, (_, name) => ` ${WORDS[name] || GREEK[name] || ""} `)
    .replace(/\\([%{}#&_$])/g, "$1"));
}

/** Operators inside something known to be a formula. */
function operations(text) {
  return symbols(text)
    .replace(/\(([^()]*[+\-−][^()]*)\)\s*\^\s*(?:\{([^{}]*)\}|(-?\w+))/g, (_, inside, a, b) => `${inside}, le tout${power(a ?? b)},`)
    .replace(/\^\s*\{([^{}]*)\}/g, (_, value) => power(value))
    .replace(/\^\s*(-?\d+|\w)/g, (_, value) => power(value))
    .replace(/_\s*\{([^{}]*)\}/g, " indice $1 ")
    .replace(/_\s*(\w)/g, " indice $1 ")
    .replace(/([a-zA-Z])''\s*\(/g, "$1 seconde (")
    .replace(/([a-zA-Z])['′]\s*\(/g, "$1 prime (")
    .replace(/(^|[^a-zA-Zà-ÿ])([fghuvFGP](?: prime| seconde)?)\s*\(([^()]*)\)/g, "$1$2 de $3 ")
    .replace(/\*/g, " fois ")
    .replace(/(\d)\s*(?=\()/g, "$1 fois ")
    .replace(/[()[\]{}]/g, " ")
    .replace(/<=/g, " inférieur ou égal à ").replace(/>=/g, " supérieur ou égal à ")
    .replace(/</g, " inférieur à ").replace(/>/g, " supérieur à ")
    .replace(/=/g, " égale ").replace(/\+/g, " plus ")
    // Not the hyphen of « est-ce ».
    .replace(/(?<![a-zà-ÿ]{2})[-−]|[-−](?![a-zà-ÿ]{2})/g, " moins ")
    .replace(/\//g, " sur ").replace(/!/g, " factorielle ");
}

/** Signs that always mean the same thing, in a formula or in a sentence. */
function symbols(text) {
  return text
    .replace(/√\s*\(([^()]*)\)/g, " racine carrée de $1, ")
    .replace(/√\s*/g, " racine carrée de ")
    .replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ]+/g, (value) => power([...value].map((sign) => SUPERSCRIPTS[sign]).join("")))
    .replace(/[×⋅÷±≤≥≠≈∞π→⇒⇔∈∉∀∃∪∩∑∫αβθλμΔΩω]/g, (sign) => ` ${SYMBOLS[sign]} `);
}

const escaped = (value) => value.replace(/[/.*+?^${}()|[\]\\]/g, "\\$&");
const UNIT_PATTERN = new RegExp(`(\\d)[\\s\\u00a0\\u202f]?(${UNITS.map(([unit]) => escaped(unit)).join("|")})(?![\\p{L}\\d²³/])`, "gu");
const UNIT_NAMES = new Map(UNITS);

/** Formulas and units of a reply, written as they are said. */
export function speakable(text) {
  return symbols(String(text || "")
    .replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]{1,300}?)\$/g,
      (_, a, b, c, d) => ` ${formula(a ?? b ?? c ?? d)} `)
    // Maths written without delimiters: 3x^2 + 1 = 4, \frac{1}{2}…
    .replace(/\\(?:d?frac|sqrt|vec)\{[^\n.;]*/g, (value) => ` ${formula(value)} `)
    .replace(UNIT_PATTERN, (_, digit, unit) => `${digit} ${UNIT_NAMES.get(unit)}`))
    .replace(/\b(\w+)\^(?:\{([^{}]*)\}|(-?\w+))/g, (_, base, a, b) => `${base}${power(a ?? b)}`)
    // A mark (15/20) is read « 15 sur 20 »; a date (le 12/03) is left alone.
    .replace(/(\b(?:le|du|au|dès le|avant le|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\s+)?\b(\d+(?:[.,]\d+)?)\s?\/\s?(\d+)\b(?!\/)/gi,
      (all, date, top, bottom) => date ? all : `${top} sur ${bottom}`)
    .replace(/([\wé)])\s*=\s*(?=[\w(-])/g, "$1 égale ")
    .replace(/\s\+\s|(?<=\d)\+(?=\d)/g, " plus ")
    .replace(/(\d|\b[a-z]|au carré|au cube)\s+[-−]\s+(?=\d|[a-z]\b)/g, "$1 moins ");
}
