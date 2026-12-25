// Only the disposable sandbox receives the exercise. No account data or tokens.
export function runExercise(code) {
  return new Promise(resolve => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.sandbox = "allow-scripts";
    frame.src = "/code-sandbox";
    const channel = new MessageChannel();
    const finish = text => {
      clearTimeout(timer);
      channel.port1.close();
      frame.remove();
      resolve(text);
    };
    const timer = setTimeout(() => finish("Temps d’exécution dépassé."), 5000);
    channel.port1.onmessage = event => finish(String(event.data).slice(0,32000));
    frame.onload = () => frame.contentWindow.postMessage(code, "*", [channel.port2]);
    document.body.append(frame);
  });
}
