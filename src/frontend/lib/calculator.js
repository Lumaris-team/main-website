// Recursive descent over calculator keys. Never interpret an expression as script.
const functions = {
  sin:Math.sin, cos:Math.cos, tan:Math.tan, 'sin⁻¹':Math.asin, 'cos⁻¹':Math.acos, 'tan⁻¹':Math.atan,
  log:Math.log10, ln:Math.log, '√':Math.sqrt, '∛':Math.cbrt
};
export function calculate(input) {
  const text = input.replaceAll("×","*").replaceAll("÷","/").replaceAll("−","-").replace(/\s/g,"");
  const parts = text.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|(?:sin|cos|tan)(?:⁻¹)?|log|ln|[√∛πe()+*/^%-]/g) || [];
  const invalid = () => { throw new Error("Expression incorrecte"); };
  if (text.length > 1024 || !parts.length || parts.join("") !== text) invalid();
  let i = 0;
  function atom() {
    const key = parts[i++];
    if (key === "π") return Math.PI;
    if (key === "e") return Math.E;
    if (key === "(" || Object.hasOwn(functions,key)) {
      if (key !== "(" && parts[i++] !== "(") invalid();
      const value = sum();
      if (i < parts.length && parts[i++] !== ")") invalid();
      return key === "(" ? value : functions[key](value);
    }
    if (!Number.isFinite(Number(key))) invalid();
    return Number(key);
  }
  function power() {
    if (parts[i] === "-") { i++; return -power(); }
    if (parts[i] === "+") { i++; return power(); }
    const value = atom();
    if (parts[i] === "^") { i++; return value ** power(); }
    return value;
  }
  function product() {
    let result = power();
    while (i < parts.length && !["+", "-", ")"].includes(parts[i])) {
      const op = parts[i];
      if (["*", "/", "%"].includes(op)) i++;
      const rhs = power();
      result = op === "/" ? result / rhs : op === "%" ? result % rhs : result * rhs;
    }
    return result;
  }
  function sum() {
    let result = product();
    while (parts[i] === "+" || parts[i] === "-") result += (parts[i++] === "+" ? 1 : -1) * product();
    return result;
  }
  const result = sum();
  if (i !== parts.length) invalid();
  return result;
}
