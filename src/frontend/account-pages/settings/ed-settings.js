import { authedFetch } from "/lib/auth.js";
import { getEdRequestPolicy, resumeEdRequests, setEdRequestPause } from "../workspace/ed-policy.js";

const RECURRENCE_SETTING = "ed.breaks.recurrence";
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

async function request(path, method = "GET", body) {
  const res = await authedFetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  const data = payload?.resp ?? payload;
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function showPauseStatus(policy, status, pauseButton, resumeButton, feedback) {
  const paused = policy.paused;
  status.textContent = policy.unavailable
    ? "État impossible à vérifier. Les nouvelles requêtes restent bloquées jusqu’au rétablissement des réglages."
    : !paused
    ? "Actives. Lumaris peut contacter ÉcoleDirecte."
    : policy.until == null
      ? "En pause jusqu’à réactivation manuelle."
      : `En pause jusqu’au ${new Date(policy.until).toLocaleString("fr-FR")}.`;
  pauseButton.hidden = paused;
  resumeButton.hidden = !paused;
  feedback.textContent = "";
}

async function initPauseControls() {
  const status = document.querySelector("#edRequestStatus");
  const feedback = document.querySelector("#edRequestFeedback");
  const duration = document.querySelector("#edPauseDuration");
  const pauseButton = document.querySelector("#edPauseButton");
  const resumeButton = document.querySelector("#edResumeButton");
  if (!status || !feedback || !duration || !pauseButton || !resumeButton) return;

  const render = async (refresh = false) => {
    const policy = await getEdRequestPolicy({ refresh });
    showPauseStatus(policy, status, pauseButton, resumeButton, feedback);
  };
  await render(true);

  pauseButton.addEventListener("click", async () => {
    pauseButton.disabled = true;
    feedback.textContent = "Enregistrement…";
    try {
      const until = duration.value === "manual" ? null : Date.now() + Number(duration.value);
      const policy = await setEdRequestPause(until);
      showPauseStatus(policy, status, pauseButton, resumeButton, feedback);
      feedback.textContent = "Les nouveaux appels directs à ÉcoleDirecte sont bloqués.";
    } catch (error) {
      feedback.textContent = error?.message || "Pause non enregistrée.";
    } finally { pauseButton.disabled = false; }
  });

  resumeButton.addEventListener("click", async () => {
    resumeButton.disabled = true;
    feedback.textContent = "Réactivation…";
    try {
      const policy = await resumeEdRequests();
      showPauseStatus(policy, status, pauseButton, resumeButton, feedback);
      feedback.textContent = "Les appels directs à ÉcoleDirecte sont réactivés.";
    } catch (error) {
      feedback.textContent = error?.message || "Réactivation non enregistrée.";
    } finally { resumeButton.disabled = false; }
  });
}

async function initBreakControls() {
  const loading = document.querySelector("#edBreakLoadState");
  const controls = document.querySelector("#edBreakControls");
  const enabled = document.querySelector("#edBreaksEnabled");
  const tasksRoot = document.querySelector("#edBreakTasks");
  const foldersRoot = document.querySelector("#edBreakFolders");
  const exclusionsRoot = document.querySelector("#edBreakExclusions");
  const saveButton = document.querySelector("#edBreakSave");
  const feedback = document.querySelector("#edBreakFeedback");
  if (!loading || !controls || !enabled || !tasksRoot || !foldersRoot || !exclusionsRoot || !saveButton || !feedback) return;

  try {
    const [taskData, metaData, prefData] = await Promise.all([
      request("/api/tasks/list", "POST", { tables: ["repeat_tasks"] }),
      request("/api/tasks/meta", "POST", {}),
      request("/api/settings/workspace"),
    ]);
    const tasks = Array.isArray(taskData?.tables?.repeat_tasks) ? taskData.tables.repeat_tasks : [];
    const folders = Array.isArray(metaData?.meta?.folders) ? metaData.meta.folders : [];
    const stored = prefData?.prefs?.[RECURRENCE_SETTING]?.value || {};
    const taskIds = new Set((Array.isArray(stored.taskIds) ? stored.taskIds : []).map(String));
    const folderPaths = new Set(Array.isArray(stored.folderPaths) ? stored.folderPaths.map(String) : []);
    const excludedIds = new Set((Array.isArray(stored.excludedTaskIds) ? stored.excludedTaskIds : []).map(String));

    const pathOf = (task) => String(task?.path || "/");
    const taskLabel = (task) => String(task?.title || "Tâche récurrente");
    const taskRow = (task, type, checked) => {
      const id = String(task.task_id);
      return `<label class="ed-settings-check"><input type="checkbox" data-${type}="${esc(id)}"${checked ? " checked" : ""}><span>${esc(taskLabel(task))}</span><small>${esc(pathOf(task))}</small></label>`;
    };
    const uniqueFolders = new Map();
    for (const folder of folders) {
      const path = String(folder?.path || "");
      if (!path || path === "/") continue;
      uniqueFolders.set(path, String(folder?.name || path));
    }
    const folderOptions = [...uniqueFolders].filter(([path]) => tasks.some((task) => {
      const rowPath = pathOf(task);
      return rowPath === path || rowPath.startsWith(path.replace(/\/$/, "") + "/");
    }));

    enabled.checked = stored.enabled === true;
    tasksRoot.innerHTML = tasks.length
      ? tasks.map((task) => taskRow(task, "ed-break-task", taskIds.has(String(task.task_id)))).join("")
      : "<p class=\"ed-settings-empty\">Aucune tâche récurrente créée.</p>";
    foldersRoot.innerHTML = folderOptions.length
      ? folderOptions.map(([path, name]) => `<label class="ed-settings-check"><input type="checkbox" data-ed-break-folder="${esc(path)}"${folderPaths.has(path) ? " checked" : ""}><span>${esc(name)}</span><small>${esc(path)}</small></label>`).join("")
      : "<p class=\"ed-settings-empty\">Aucun dossier ne contient de tâche récurrente.</p>";
    exclusionsRoot.innerHTML = tasks.length
      ? tasks.map((task) => taskRow(task, "ed-break-exclude", excludedIds.has(String(task.task_id)))).join("")
      : "<p class=\"ed-settings-empty\">Aucune exception disponible.</p>";
    const updateBreakCount = (group) => {
      const inputs = [...group.querySelectorAll(".ed-settings-check input[type=checkbox]")];
      const selected = inputs.filter((input) => input.checked).length;
      const count = group.querySelector("[data-ed-break-count]");
      if (!count) return;
      count.textContent = inputs.length ? `${selected}/${inputs.length}` : "Aucun";
      count.setAttribute("aria-label", inputs.length
        ? `${selected} élément${selected === 1 ? "" : "s"} sélectionné${selected === 1 ? "" : "s"} sur ${inputs.length}`
        : "Aucun élément disponible");
    };
    controls.querySelectorAll("[data-ed-break-group]").forEach((group) => {
      updateBreakCount(group);
      group.addEventListener("change", () => updateBreakCount(group));
    });
    loading.hidden = true;
    controls.hidden = false;

    saveButton.addEventListener("click", async () => {
      saveButton.disabled = true;
      feedback.textContent = "Enregistrement…";
      const next = {
        enabled: enabled.checked,
        taskIds: [...tasksRoot.querySelectorAll("[data-ed-break-task]:checked")].map((input) => input.dataset.edBreakTask),
        folderPaths: [...foldersRoot.querySelectorAll("[data-ed-break-folder]:checked")].map((input) => input.dataset.edBreakFolder),
        excludedTaskIds: [...exclusionsRoot.querySelectorAll("[data-ed-break-exclude]:checked")].map((input) => input.dataset.edBreakExclude),
      };
      try {
        const result = await request("/api/settings/workspace", "PUT", { setting: RECURRENCE_SETTING, value: next });
        if (!result?.saved?.includes(RECURRENCE_SETTING)) throw new Error("Réglage non confirmé.");
        feedback.textContent = "Règle enregistrée. Elle s’appliquera aux prochaines occurrences calculées.";
      } catch (error) {
        feedback.textContent = error?.message || "Enregistrement impossible.";
      } finally { saveButton.disabled = false; }
    });
  } catch (error) {
    loading.textContent = error?.message || "Impossible de charger les tâches récurrentes.";
  }
}

export function initEdSettings() {
  initPauseControls().catch(() => {});
  initBreakControls().catch(() => {});
}
