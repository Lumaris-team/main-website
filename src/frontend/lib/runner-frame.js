addEventListener("message", event => {
  if (event.source !== parent || !event.ports[0] || typeof event.data !== "string") return;
  const port = event.ports[0];
  const bootstrap = `
    const lines = [];
    for (const kind of ["log","error","warn","info"]) {
      console[kind] = (...args) => {
        if (lines.length < 500) lines.push(args.map(x => typeof x === "object" ? JSON.stringify(x) : String(x)).join(" ").slice(0,2000));
      };
    }
  `;
  const source = bootstrap + "\n(() => {\n" + event.data + "\n})();\npostMessage(lines.join('\\n'));";
  const url = URL.createObjectURL(new Blob([source], {type:"text/javascript"}));
  const worker = new Worker(url);
  const finish = result => {
    worker.terminate();
    URL.revokeObjectURL(url);
    port.postMessage(String(result).slice(0,32000));
  };
  worker.onmessage = e => finish(e.data || "Code exécuté sans sortie.");
  worker.onerror = e => finish(e.message || "Erreur d’exécution.");
  setTimeout(() => finish("Temps d’exécution dépassé."), 3000);
}, {once:true});
