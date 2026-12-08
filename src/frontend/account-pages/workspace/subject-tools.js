// Condensed per-subject tools — calculator + unit converter.
// Same logic as account-pages/tools but DOM-scoped to a container and
// without backend history (calculator history stays local-only).

import { authedFetch } from "/lib/auth.js";

// ===================== CALCULATOR =====================

class SubjectCalculator {
  constructor(root) {
    this.root = root;
    this.expression = "";
    this.cursorPos = 0;
    this.result = "0";
    this.secondMode = false;
    this.displayExpression = root.querySelector(".st-calc-expression");
    this.displayResult = root.querySelector(".st-calc-result");
    this.secondBtn = root.querySelector(".st-calc-second");
    root.querySelectorAll(".st-calc-btn").forEach((btn) => {
      btn.addEventListener("click", () => this.handleButton(btn));
    });
    this.updateDisplay();
  }

  handleButton(btn) {
    const action = btn.dataset.action;
    const value = btn.dataset.value;
    const altAction = btn.dataset.alt;

    if (action === "second") this.toggleSecond();
    else if (action === "clear") this.clear();
    else if (action === "backspace") this.backspace();
    else if (action === "equals") this.calculate();
    else if (action === "operator") this.addOperator(value);
    else if (action === "percent") this.percent();
    else if (action === "sign") this.toggleSign();
    else if (action === "parenthesis") this.addParenthesis(value);
    else if (["sin", "cos", "tan"].includes(action)) this.trigFunction(this.secondMode && altAction ? altAction : action);
    else if (["log", "ln"].includes(action)) this.logFunction(this.secondMode && altAction ? altAction : action);
    else if (action === "sqrt") this.rootFunction(this.secondMode && altAction ? altAction : action);
    else if (action === "power") this.powerFunction(this.secondMode && altAction ? altAction : action);
    else if (action === "factorial") this.factorial();
    else if (action === "pi") this.addConstant("π");
    else if (action === "e") this.addConstant("e");
    else if (value) this.addNumber(value);
  }

  toggleSecond() {
    this.secondMode = !this.secondMode;
    if (this.secondBtn) this.secondBtn.dataset.active = this.secondMode ? "true" : "false";
    this.root.querySelectorAll(".st-calc-btn[data-alt]").forEach((btn) => {
      const alt = btn.dataset.alt;
      if (this.secondMode) {
        btn.dataset.originalText = btn.textContent;
        btn.textContent = alt;
      } else {
        btn.textContent = btn.dataset.originalText || btn.dataset.action;
      }
    });
  }

  clear() { this.expression = ""; this.cursorPos = 0; this.result = "0"; this.updateDisplay(); }

  backspace() {
    if (this.cursorPos > 0) {
      this.expression = this.expression.slice(0, this.cursorPos - 1) + this.expression.slice(this.cursorPos);
      this.cursorPos--;
    }
    this.updateDisplay();
  }

  insertAtCursor(str, insert, pos) {
    return str.slice(0, pos) + insert + str.slice(pos);
  }

  addNumber(num) {
    this.expression = this.insertAtCursor(this.expression, num, this.cursorPos);
    this.cursorPos += num.length;
    this.updateDisplay();
  }

  addOperator(op) {
    const lastChar = this.expression.slice(this.cursorPos - 1, this.cursorPos);
    if (["+", "-", "*", "/", "^"].includes(lastChar)) {
      this.expression = this.expression.slice(0, this.cursorPos - 1) + op + this.expression.slice(this.cursorPos);
    } else {
      this.expression = this.insertAtCursor(this.expression, op, this.cursorPos);
      this.cursorPos += op.length;
    }
    this.updateDisplay();
  }

  addParenthesis(paren) {
    this.expression = this.insertAtCursor(this.expression, paren, this.cursorPos);
    this.cursorPos += paren.length;
    this.updateDisplay();
  }

  addConstant(constant) {
    this.expression = this.insertAtCursor(this.expression, constant, this.cursorPos);
    this.cursorPos += constant.length;
    this.updateDisplay();
  }

  percent() {
    if (this.expression) {
      this.expression = `(${this.expression})/100`;
      this.cursorPos = this.expression.length;
      this.calculate();
    }
  }

  toggleSign() {
    if (this.expression) {
      this.expression = `-${this.expression}`;
      this.cursorPos = this.expression.length;
      this.updateDisplay();
    }
  }

  trigFunction(func) {
    const funcName = ["asin", "acos", "atan"].includes(func) ? func : func;
    const displayFunc = funcName === "asin" ? "sin⁻¹" : funcName === "acos" ? "cos⁻¹" : funcName === "atan" ? "tan⁻¹" : func;
    this.expression = this.insertAtCursor(this.expression, `${displayFunc}(`, this.cursorPos);
    this.cursorPos += displayFunc.length + 1;
    this.updateDisplay();
  }

  logFunction(func) {
    if (func === "10x") {
      this.expression = this.insertAtCursor(this.expression, "10^", this.cursorPos);
      this.cursorPos += 3;
    } else if (func === "ex") {
      this.expression = this.insertAtCursor(this.expression, "e^", this.cursorPos);
      this.cursorPos += 2;
    } else {
      const displayFunc = func === "log" ? "log(" : "ln(";
      this.expression = this.insertAtCursor(this.expression, displayFunc, this.cursorPos);
      this.cursorPos += displayFunc.length;
    }
    this.updateDisplay();
  }

  rootFunction(func) {
    const token = func === "cbrt" ? "∛(" : "√(";
    this.expression = this.insertAtCursor(this.expression, token, this.cursorPos);
    this.cursorPos += 2;
    this.updateDisplay();
  }

  powerFunction(func) {
    const token = func === "root" ? "^(1/" : "^";
    this.expression = this.insertAtCursor(this.expression, token, this.cursorPos);
    this.cursorPos += token.length;
    this.updateDisplay();
  }

  factorial() {
    const beforeCursor = this.expression.slice(0, this.cursorPos);
    const num = parseFloat(beforeCursor.match(/-?\d*\.?\d+$/)?.[0] || "0");
    if (num >= 0 && Number.isInteger(num) && num <= 170) {
      let fact = 1;
      for (let i = 2; i <= num; i++) fact *= i;
      const match = beforeCursor.match(/-?\d*\.?\d+$/);
      if (match) {
        this.expression = beforeCursor.slice(0, -match[0].length) + fact + this.expression.slice(this.cursorPos);
        this.cursorPos = beforeCursor.slice(0, -match[0].length).length + fact.toString().length;
      }
    }
    this.updateDisplay();
  }

  calculate() {
    const originalExpression = this.expression;
    try {
      let evalExpression = this.expression
        .replace(/×/g, "*")
        .replace(/÷/g, "/")
        .replace(/−/g, "-")
        .replace(/(\d)(π)/g, "$1*Math.PI")
        .replace(/(\d)(e(?![x^]))/g, "$1*Math.E")
        .replace(/(\d)(sin⁻¹\()/g, "$1*Math.asin(")
        .replace(/(\d)(cos⁻¹\()/g, "$1*Math.acos(")
        .replace(/(\d)(tan⁻¹\()/g, "$1*Math.atan(")
        .replace(/(\d)(sin\()/g, "$1*Math.sin(")
        .replace(/(\d)(cos\()/g, "$1*Math.cos(")
        .replace(/(\d)(tan\()/g, "$1*Math.tan(")
        .replace(/(\d)(log\()/g, "$1*Math.log10(")
        .replace(/(\d)(ln\()/g, "$1*Math.log(")
        .replace(/(\d)(√\()/g, "$1*Math.sqrt(")
        .replace(/(\d)(∛\()/g, "$1*Math.cbrt(")
        .replace(/(\d)\(/g, "$1*(")
        .replace(/\)(\d)/g, ")*$1")
        .replace(/\)(π)/g, ")*Math.PI")
        .replace(/\)(e(?![x^]))/g, ")*Math.E")
        .replace(/\)(sin⁻¹\()/g, ")*Math.asin(")
        .replace(/\)(cos⁻¹\()/g, ")*Math.acos(")
        .replace(/\)(tan⁻¹\()/g, ")*Math.atan(")
        .replace(/\)(sin\()/g, ")*Math.sin(")
        .replace(/\)(cos\()/g, ")*Math.cos(")
        .replace(/\)(tan\()/g, ")*Math.tan(")
        .replace(/\)(log\()/g, ")*Math.log10(")
        .replace(/\)(ln\()/g, ")*Math.log(")
        .replace(/\)(√\()/g, ")*Math.sqrt(")
        .replace(/\)(∛\()/g, ")*Math.cbrt(")
        .replace(/π/g, "Math.PI")
        .replace(/e(?![x^])/g, "Math.E")
        .replace(/sin⁻¹\(/g, "Math.asin(")
        .replace(/cos⁻¹\(/g, "Math.acos(")
        .replace(/tan⁻¹\(/g, "Math.atan(")
        .replace(/sin\(/g, "Math.sin(")
        .replace(/cos\(/g, "Math.cos(")
        .replace(/tan\(/g, "Math.tan(")
        .replace(/log\(/g, "Math.log10(")
        .replace(/ln\(/g, "Math.log(")
        .replace(/√\(/g, "Math.sqrt(")
        .replace(/∛\(/g, "Math.cbrt(")
        .replace(/10\^/g, "Math.pow(10,")
        .replace(/e\^/g, "Math.exp(")
        .replace(/\^/g, "**");

      const openParens = (evalExpression.match(/\(/g) || []).length;
      const closeParens = (evalExpression.match(/\)/g) || []).length;
      if (openParens > closeParens) evalExpression += ")".repeat(openParens - closeParens);

      const result = eval(evalExpression);
      if (isNaN(result) || !isFinite(result)) {
        this.result = "Error";
      } else {
        this.result = Math.round(result * 1000000000) / 1000000000;
        this.expression = this.result.toString();
        this.cursorPos = this.expression.length;
      }
    } catch {
      this.result = "Error";
    }
    this.updateDisplay();
  }

  updateDisplay() {
    if (!this.displayExpression || !this.displayResult) return;
    const beforeCursor = this.expression.slice(0, this.cursorPos);
    const afterCursor = this.expression.slice(this.cursorPos);
    const formatExpression = (expr) => expr.replace(/\^([^\^]+)/g, "<sup>$1</sup>");
    this.displayExpression.innerHTML = `
      <span>${formatExpression(beforeCursor)}</span>
      <span class="st-calc-cursor">|</span>
      <span>${formatExpression(afterCursor)}</span>`;
    this.displayResult.textContent = this.result;
  }
}

export function mountSubjectCalculator(root) {
  return new SubjectCalculator(root);
}

// ===================== CONVERTER =====================

const CONVERTER_UNITS = {
  length: {
    units: ["angstrom", "nanometer", "micrometer", "millimeter", "centimeter", "inch", "hand", "foot", "yard", "meter", "fathom", "rod", "chain", "furlong", "kilometer", "mile", "nautical-mile", "astronomical-unit", "light-year", "parsec"],
    symbols: ["Å", "nm", "μm", "mm", "cm", "in", "h", "ft", "yd", "m", "fm", "rd", "ch", "fur", "km", "mi", "nmi", "AU", "ly", "pc"],
  },
  volume: {
    units: ["cubic-millimeter", "cubic-centimeter", "milliliter", "teaspoon-us", "tablespoon-us", "cubic-inch", "fluid-ounce-us", "fluid-ounce-uk", "cup-us", "cup-uk", "pint-us", "pint-uk", "dry-pint", "quart-us", "quart-uk", "dry-quart", "liter", "board-foot", "gallon-us", "gallon-uk", "dry-gallon", "peck", "cubic-foot", "bushel", "barrel", "cubic-yard", "cord", "cubic-fathom", "cubic-meter", "cubic-kilometer"],
    symbols: ["mm³", "cm³", "mL", "tsp (US)", "tbsp (US)", "in³", "fl oz (US)", "fl oz (UK)", "cup (US)", "cup (UK)", "pt (US)", "pt (UK)", "dry pt", "qt (US)", "qt (UK)", "dry qt", "L", "fbm", "gal (US)", "gal (UK)", "dry gal", "pk", "ft³", "bu", "bbl", "yd³", "cord", "fm³", "m³", "km³"],
  },
  capacity: {
    units: ["cubic-millimeter", "drop", "minim", "milliliter", "cubic-centimeter", "teaspoon-us", "fluid-dram", "tablespoon-us", "fluid-ounce-uk", "fluid-ounce-us", "jigger", "shot", "gill", "gill-uk", "cup-us", "cup-uk", "pint-us", "dry-pint", "pint-uk", "fifth", "liter", "quart-us", "dry-quart", "quart-uk", "magnum", "gallon-us", "jeroboam", "gallon-uk", "dry-gallon", "rehoboam", "decaliter", "methuselah", "peck", "hectoliter", "salmanazar", "balthazar", "bushel", "kiloliter", "nebuchadnezzar", "cubic-meter", "barrel", "melchior", "megaliter"],
    symbols: ["mm³", "gtt", "min", "mL", "cm³", "tsp (US)", "fl dr", "tbsp (US)", "fl oz (UK)", "fl oz (US)", "jig", "shot", "gi (US)", "gi (UK)", "cup (US)", "cup (UK)", "pt (US)", "dry pt", "pt (UK)", "fifth", "L", "qt (US)", "dry qt", "qt (UK)", "mag", "gal (US)", "jer", "gal (UK)", "dry gal", "reh", "daL", "meth", "pk", "hL", "sal", "bal", "bu", "kL", "neb", "m³", "bbl", "mel", "ML"],
  },
  currency: {
    units: ["AFN", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BGN", "BHD", "BIF", "BMD", "BND", "BOB", "BRL", "BSD", "BTN", "BWP", "BYN", "BZD", "CAD", "CDF", "CHF", "CLP", "CNY", "COP", "CRC", "CUC", "CUP", "CVE", "CZK", "DJF", "DKK", "DOP", "DZD", "EGP", "ERN", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GGP", "GHS", "GIP", "GMD", "GNF", "GTQ", "GYD", "HKD", "HNL", "HRK", "HTG", "HUF", "IDR", "ILS", "IMP", "INR", "IQD", "IRR", "ISK", "JEP", "JMD", "JOD", "JPY", "KES", "KGS", "KHR", "KMF", "KPW", "KRW", "KWD", "KYD", "KZT", "LAK", "LBP", "LKR", "LRD", "LSL", "LYD", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU", "MUR", "MVR", "MWK", "MXN", "MYR", "MZN", "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "OMR", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "PYG", "QAR", "RON", "RSD", "RUB", "RWF", "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLL", "SOS", "SPL", "SRD", "STN", "SVC", "SYP", "SZL", "THB", "TJS", "TMT", "TND", "TOP", "TRY", "TTD", "TVD", "TWD", "TZS", "UAH", "UGX", "USD", "UYU", "UZS", "VEF", "VND", "VUV", "WST", "XAF", "XAG", "XAU", "XBA", "XBB", "XBC", "XBD", "XCD", "XDR", "XOF", "XPD", "XPF", "XPT", "XSU", "XTS", "XUA", "XXX", "YER", "ZAR", "ZMW", "ZWL"],
    symbols: ["؋", "Kz", "$", "A$", "ƒ", "₼", "КМ", "$", "৳", "лв", "BD", "FBu", "$", "B$", "Bs", "R$", "$", "Nu.", "P", "Bs", "$", "C$", "FC", "Fr", "$", "¥", "$", "₡", "CUC", "$", "$", "Kč", "Fdj", "kr", "RD$", "DA", "E£", "Nfk", "Br", "€", "$", "£", "£", "₵", "£", "D", "FG", "Q", "GY$", "HK$", "L", "kn", "G", "Ft", "Rp", "₪", "£", "₨", "ع.د", "﷼", "kr", "£", "J$", "د.ا", "¥", "KSh", "с", "៛", "CF", "₩", "₩", "KD", "CI$", "₸", "₭", "ل.ل", "₨", "L$", "L", "LD", "DH", "L", "Ar", "ден", "K", "₮", "MOP$", "UM", "₨", "Rf", "MK", "$", "RM", "MT", "N$", "₦", "C$", "kr", "₨", "NZ$", "ر.ع", "B/.", "S/", "K", "₱", "₨", "zł", "₲", "QR", "lei", "дин", "₽", "FRw", "﷼", "SI$", "₨", "£", "S", "SOS", "SPL", "$", "Db", "₡", "£", "L", "฿", "ЅМ", "m", "DT", "T$", "₺", "TT$", "$", "NT$", "TSh", "₴", "UGX", "$", "$", "soʻm", "VES", "₫", "VT", "T", "FCFA", "XAG", "XAU", "XBA", "XBB", "XBC", "XBD", "$", "XDR", "CFA", "XPD", "XPF", "XPT", "XSU", "XTS", "XUA", "XXX", "﷼", "R", "ZK", "ZWL"],
    countries: {
      AFN: "Afghanistan", AOA: "Angola", ARS: "Argentina", AUD: "Australia", AWG: "Aruba",
      AZN: "Azerbaijan", BAM: "Bosnia and Herzegovina", BBD: "Barbados", BDT: "Bangladesh",
      BGN: "Bulgaria", BHD: "Bahrain", BIF: "Burundi", BMD: "Bermuda", BND: "Brunei",
      BOB: "Bolivia", BRL: "Brazil", BSD: "Bahamas", BTN: "Bhutan", BWP: "Botswana",
      BYN: "Belarus", BZD: "Belize", CAD: "Canada", CDF: "Democratic Republic of Congo",
      CHF: "Switzerland", CLP: "Chile", CNY: "China", COP: "Colombia", CRC: "Costa Rica",
      CUC: "Cuba", CUP: "Cuba", CVE: "Cape Verde", CZK: "Czech Republic", DJF: "Djibouti",
      DKK: "Denmark", DOP: "Dominican Republic", DZD: "Algeria", EGP: "Egypt", ERN: "Eritrea",
      ETB: "Ethiopia", EUR: "Eurozone (Europe)", FJD: "Fiji", FKP: "Falkland Islands",
      GBP: "United Kingdom", GEL: "Georgia", GGP: "Guernsey", GHS: "Ghana", GIP: "Gibraltar",
      GMD: "Gambia", GNF: "Guinea", GTQ: "Guatemala", GYD: "Guyana", HKD: "Hong Kong",
      HNL: "Honduras", HRK: "Croatia", HTG: "Haiti", HUF: "Hungary", IDR: "Indonesia",
      ILS: "Israel", IMP: "Isle of Man", INR: "India", IQD: "Iraq", IRR: "Iran",
      ISK: "Iceland", JEP: "Jersey", JMD: "Jamaica", JOD: "Jordan", JPY: "Japan",
      KES: "Kenya", KGS: "Kyrgyzstan", KHR: "Cambodia", KMF: "Comoros", KPW: "North Korea",
      KRW: "South Korea", KWD: "Kuwait", KYD: "Cayman Islands", KZT: "Kazakhstan", LAK: "Laos",
      LBP: "Lebanon", LKR: "Sri Lanka", LRD: "Liberia", LSL: "Lesotho", LYD: "Libya",
      MAD: "Morocco", MDL: "Moldova", MGA: "Madagascar", MKD: "North Macedonia", MMK: "Myanmar",
      MNT: "Mongolia", MOP: "Macau", MRU: "Mauritania", MUR: "Mauritius", MVR: "Maldives",
      MWK: "Malawi", MXN: "Mexico", MYR: "Malaysia", MZN: "Mozambique", NAD: "Namibia",
      NGN: "Nigeria", NIO: "Nicaragua", NOK: "Norway", NPR: "Nepal", NZD: "New Zealand",
      OMR: "Oman", PAB: "Panama", PEN: "Peru", PGK: "Papua New Guinea", PHP: "Philippines",
      PKR: "Pakistan", PLN: "Poland", PYG: "Paraguay", QAR: "Qatar", RON: "Romania",
      RSD: "Serbia", RUB: "Russia", RWF: "Rwanda", SAR: "Saudi Arabia", SBD: "Solomon Islands",
      SCR: "Seychelles", SDG: "Sudan", SEK: "Sweden", SGD: "Singapore", SHP: "Saint Helena",
      SLL: "Sierra Leone", SOS: "Somalia", SPL: "Seborga", SRD: "Suriname",
      STN: "São Tomé and Príncipe", SVC: "El Salvador", SYP: "Syria", SZL: "Eswatini",
      THB: "Thailand", TJS: "Tajikistan", TMT: "Turkmenistan", TND: "Tunisia", TOP: "Tonga",
      TRY: "Turkey", TTD: "Trinidad and Tobago", TVD: "Tuvalu", TWD: "Taiwan", TZS: "Tanzania",
      UAH: "Ukraine", UGX: "Uganda", USD: "United States", UYU: "Uruguay", UZS: "Uzbekistan",
      VEF: "Venezuela", VND: "Vietnam", VUV: "Vanuatu", WST: "Samoa", XAF: "Central Africa (CFA)",
      XAG: "Silver (Precious Metal)", XAU: "Gold (Precious Metal)", XBA: "European Composite Unit (EURCO)",
      XBB: "European Monetary Unit (EMU)", XBC: "European Unit of Account (XBC)",
      XBD: "European Unit of Account (XBD)", XCD: "East Caribbean", XDR: "Special Drawing Rights (IMF)",
      XOF: "West Africa (CFA)", XPD: "Palladium (Precious Metal)", XPF: "French Pacific Territories (CFP)",
      XPT: "Platinum (Precious Metal)", XSU: "Sistema Unitario de Compensación",
      XTS: "Testing Currency Code", XUA: "African Development Bank", XXX: "No Currency",
      YER: "Yemen", ZAR: "South Africa", ZMW: "Zambia", ZWL: "Zimbabwe",
    },
  },
};

export function subjectCalculatorHTML() {
  const fn = (action, label, alt = "", extra = "") =>
    `<button type="button" class="st-calc-btn st-calc-fn" data-action="${action}"${alt ? ` data-alt="${alt}"` : ""} ${extra}>${label}</button>`;
  const num = (v) => `<button type="button" class="st-calc-btn st-calc-num" data-value="${v}">${v}</button>`;
  const op = (v, label) => `<button type="button" class="st-calc-btn st-calc-op" data-action="operator" data-value="${v}">${label}</button>`;
  return `
    <div class="st-calc">
      <div class="st-calc-display">
        <div class="st-calc-expression"></div>
        <div class="st-calc-result">0</div>
      </div>
      <div class="st-calc-pad">
        <div class="st-calc-row">
          <button type="button" class="st-calc-btn st-calc-fn st-calc-second" data-action="second">2nd</button>
          ${fn("clear", "C")}${fn("backspace", "⌫")}${op("/", "÷")}
        </div>
        <div class="st-calc-row">
          ${fn("sin", "sin", "asin")}${fn("cos", "cos", "acos")}${fn("tan", "tan", "atan")}${op("*", "×")}
        </div>
        <div class="st-calc-row">
          ${fn("log", "log", "10x")}${fn("ln", "ln", "ex")}${fn("sqrt", "√", "cbrt")}${op("-", "−")}
        </div>
        <div class="st-calc-row">
          ${fn("power", "x^y", "root")}${fn("pi", "π")}${fn("e", "e")}${op("+", "+")}
        </div>
        <div class="st-calc-row">
          ${fn("parenthesis", "(", "", 'data-value="("')}${fn("parenthesis", ")", "", 'data-value=")"')}${fn("factorial", "n!")}
          <button type="button" class="st-calc-btn st-calc-op" data-action="equals">=</button>
        </div>
        <div class="st-calc-row">
          ${num("7")}${num("8")}${num("9")}${num("4")}
          ${num("5")}${num("6")}${num("1")}${num("2")}
          ${num("3")}${num("0")}${num(".")}
          <button type="button" class="st-calc-btn st-calc-num" data-action="sign">±</button>
        </div>
      </div>
    </div>`;
}

export function mountSubjectCalculator(root) {
  const el = typeof root === "string" ? document.querySelector(root) : root;
  if (!el) return null;
  el.innerHTML = subjectCalculatorHTML();
  return new SubjectCalculator(el);
}

export function subjectConverterHTML() {
  return `
    <div class="st-conv">
      <div class="st-conv-types">
        <button type="button" class="st-conv-type" data-type="length" data-active="true">Longueur</button>
        <button type="button" class="st-conv-type" data-type="volume">Volume</button>
        <button type="button" class="st-conv-type" data-type="capacity">Capacité</button>
        <button type="button" class="st-conv-type" data-type="currency">Devise</button>
      </div>
      <div class="st-conv-grid">
        <div class="st-conv-group">
          <label>De</label>
          <input type="number" class="st-conv-from-value" placeholder="Valeur" step="any">
          <select class="st-conv-from-unit"></select>
        </div>
        <button type="button" class="st-conv-swap" aria-label="Inverser les unités">⇄</button>
        <div class="st-conv-group">
          <label>Vers</label>
          <input type="number" class="st-conv-to-value" placeholder="Résultat" readonly>
          <select class="st-conv-to-unit"></select>
        </div>
      </div>
      <div class="st-conv-result"></div>
    </div>`;
}

export function mountSubjectConverter(root) {
  const el = typeof root === "string" ? document.querySelector(root) : root;
  if (!el) return null;
  el.innerHTML = subjectConverterHTML();

  const typeBtns = el.querySelectorAll(".st-conv-type");
  const fromSelect = el.querySelector(".st-conv-from-unit");
  const toSelect = el.querySelector(".st-conv-to-unit");
  const fromInput = el.querySelector(".st-conv-from-value");
  const toInput = el.querySelector(".st-conv-to-value");
  const resultBox = el.querySelector(".st-conv-result");
  let currentType = "length";

  function populateUnits(type) {
    const { units, symbols, countries } = CONVERTER_UNITS[type];
    const label = (unit, i) => type === "currency" && countries?.[unit]
      ? `${unit} (${symbols[i]}) — ${countries[unit]}`
      : `${unit} (${symbols[i]})`;
    fromSelect.innerHTML = "";
    toSelect.innerHTML = "";
    units.forEach((unit, i) => {
      fromSelect.add(new Option(label(unit, i), unit));
      toSelect.add(new Option(label(unit, i), unit));
    });
    if (units.length >= 2) {
      fromSelect.value = units[0];
      toSelect.value = units[1];
    }
  }

  async function handleConversion() {
    const value = parseFloat(fromInput.value);
    const fromUnit = fromSelect.value;
    const toUnit = toSelect.value;
    if (isNaN(value)) {
      toInput.value = "";
      resultBox.textContent = "";
      return;
    }
    try {
      const res = await authedFetch("/api/tools/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: currentType, value, from: fromUnit, to: toUnit }),
      });
      const data = await res.json().catch(() => null);
      const result = data?.resp?.result;
      if (res.ok && result != null) {
        toInput.value = result;
        resultBox.textContent = `${value} ${fromUnit} = ${result} ${toUnit}`;
      } else {
        toInput.value = "";
        resultBox.textContent = data?.error || "Échec de la conversion";
      }
    } catch {
      resultBox.textContent = "Erreur lors de la conversion";
    }
  }

  typeBtns.forEach((btn) => btn.addEventListener("click", () => {
    typeBtns.forEach((b) => (b.dataset.active = "false"));
    btn.dataset.active = "true";
    currentType = btn.dataset.type;
    populateUnits(currentType);
    fromInput.value = "";
    toInput.value = "";
    resultBox.textContent = "";
  }));

  el.querySelector(".st-conv-swap").addEventListener("click", () => {
    const temp = fromSelect.value;
    fromSelect.value = toSelect.value;
    toSelect.value = temp;
    handleConversion();
  });
  fromInput.addEventListener("input", handleConversion);
  fromSelect.addEventListener("change", handleConversion);
  toSelect.addEventListener("change", handleConversion);

  populateUnits(currentType);
  return { handleConversion };
}
