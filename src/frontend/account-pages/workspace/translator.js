import {authedFetch} from "/lib/auth.js";
import {lumarisConfirm} from "/lib/dialog.js";

const LANGUAGES=[
  ["en","Anglais"],["fr","Français"],["es","Espagnol"],["de","Allemand"],["it","Italien"],
  ["pt","Portugais"],["nl","Néerlandais"],["pl","Polonais"],["ru","Russe"],["uk","Ukrainien"],
  ["ar","Arabe"],["zh","Chinois"],["ja","Japonais"],["ko","Coréen"],["hi","Hindi"],
  ["tr","Turc"],["el","Grec"],["la","Latin"],["he","Hébreu"],["sv","Suédois"],
  ["da","Danois"],["no","Norvégien"],["fi","Finnois"],["cs","Tchèque"],["sk","Slovaque"],
  ["ro","Roumain"],["hu","Hongrois"],["bg","Bulgare"],["hr","Croate"],["sr","Serbe"],
  ["id","Indonésien"],["ms","Malais"],["th","Thaï"],["vi","Vietnamien"],["ca","Catalan"],
  ["eu","Basque"],["gl","Galicien"],["fa","Persan"],["ur","Ourdou"],["bn","Bengali"],
  ["ta","Tamoul"],["te","Télougou"],["sw","Swahili"],["et","Estonien"],["lv","Letton"],["lt","Lituanien"],
];
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const langs=selected=>LANGUAGES.map(([code,name])=>`<option value="${code}" ${code===selected?"selected":""}>${name}</option>`).join("");
const subjectLanguage=subject=>{
  const value=String(subject?.foreign_language||"").toLowerCase();
  return LANGUAGES.find(([code,name])=>code===value||name.toLowerCase()===value||value.startsWith(name.toLowerCase()))?.[0]||"en";
};

function courseText(chapter) {
  const raw=chapter?.body;
  if(raw&&typeof raw==="object"&&!Array.isArray(raw))return bodyText(raw);
  if(typeof raw==="string"&&raw.trim()) {
    try {
      const parsed=JSON.parse(raw);
      if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))return bodyText(parsed);
    } catch {return raw.trim();}
    return raw.trim();
  }
  return "";
}
function bodyText(body) {
  if(typeof body.generated==="string"&&body.generated.trim())return body.generated.trim();
  const dated=Object.keys(body).filter(key=>/^\d{4}-\d{2}-\d{2}$/.test(key)).sort();
  return [...dated.map(day=>body[day]),body.legacy]
    .filter(value=>typeof value==="string"&&value.trim()).map(value=>value.trim()).join("\n\n");
}
function chapterText(chapter) {
  return [chapter?.lesson_name,chapter?.lesson_description,courseText(chapter)]
    .map(value=>String(value??"").trim()).filter(Boolean).join("\n\n");
}

async function getConfig() {
  const response=await authedFetch("/api/settings/workspace"),data=await response.json().catch(()=>({}));
  const payload=data.resp??data,pref=payload?.prefs?.["translation.config"]?.value;
  return pref&&typeof pref==="object"?pref:{provider:"browser",model:"",target:"en"};
}
function browserAvailable(){return typeof globalThis.Translator!=="undefined";}

export async function openTranslator(chapter,subject) {
  const existing=document.querySelector(".gt-overlay");
  if(existing){existing.querySelector("[data-input]")?.focus();return existing;}
  const overlay=document.createElement("div");overlay.className="gt-overlay";
  const loaded=await getConfig().catch(()=>({provider:"browser",model:"",target:"en"}));
  const config={provider:loaded.provider==="gemini"?"gemini":"browser",model:String(loaded.model||""),target:String(loaded.target||"en")};
  const fullText=chapterText(chapter);
  const clipped=fullText.length>30000;
  let initial=fullText.slice(0,30000);
  if(initial.length&&/[\uD800-\uDBFF]$/.test(initial))initial=initial.slice(0,-1);
  const targetDefault=LANGUAGES.some(([code])=>code===config.target)?config.target:subjectLanguage(subject);
  overlay.innerHTML=`<section class="gt-dialog" role="dialog" aria-modal="true" aria-labelledby="gt-title">
   <header class="gt-head"><div><span class="gg-eyebrow">OUTIL DE CHAPITRE · ${esc(subject?.subject_name||"Matière")}</span><h2 id="gt-title">Traducteur de cours</h2><p>${esc(chapter?.lesson_name||"")} · le texte de ce chapitre est préchargé, reste modifiable et n’est pas enregistré automatiquement.</p></div><button class="gg-close" type="button" aria-label="Fermer">×</button></header>
   <div class="gt-settings"><span class="gt-engine-icon" aria-hidden="true">✦</span><div><strong>Moteur défini dans les réglages</strong><small>${config.provider==="gemini"?`Gemini · ${esc(config.model||"modèle non sélectionné")}`:"Traducteur intégré au navigateur"}</small></div><a href="/pages/settings#sec-ai">Modifier</a></div>
   <div class="gt-controls"><label class="gg-field"><span>Langue source</span><select data-source><option value="auto">Détection automatique</option>${langs("")}</select></label><button type="button" class="gt-swap" aria-label="Inverser les langues">⇄</button><label class="gg-field"><span>Langue cible</span><select data-target>${langs(targetDefault)}</select></label><label class="gt-style"><input type="checkbox" data-technical checked><span>Préserver les formules, symboles et termes scientifiques</span></label></div>
   <div class="gt-columns"><label class="gt-text"><span>Texte source <small data-count>0 / 30 000</small></span><textarea data-input rows="12" maxlength="30000" placeholder="Colle un passage de cours ou saisis le texte à traduire…">${esc(initial)}</textarea><span class="gt-privacy">${browserAvailable()?"Le modèle du navigateur peut fonctionner localement et télécharger un modèle de langue.":"Ce navigateur ne propose pas l’API de traduction intégrée."}</span></label><label class="gt-text"><span>Traduction</span><textarea data-output rows="12" readonly placeholder="Le résultat apparaîtra ici…"></textarea><span class="gt-privacy" data-privacy></span></label></div>
   <footer class="gt-foot"><span data-status role="status" aria-live="polite">${clipped?"Le contenu du chapitre dépassait 30 000 caractères. La fin n’a pas été préchargée.":config.provider==="gemini"?"Le texte sera envoyé à Gemini uniquement lorsque tu lanceras la traduction.":"Le navigateur tente une traduction locale. La disponibilité dépend de la langue et de sa prise en charge."}</span><div><button type="button" class="gg-button" data-copy disabled>Copier</button><button type="button" class="gg-button primary" data-translate>Traduire</button></div></footer>
  </section>`;
  document.body.append(overlay);
  const q=selector=>overlay.querySelector(selector);
  const input=q("[data-input]"),output=q("[data-output]"),status=q("[data-status]"),source=q("[data-source]"),target=q("[data-target]"),go=q("[data-translate]"),copy=q("[data-copy]"),privacy=q("[data-privacy]");
  let busy=false,closed=false,controller=null,translator=null;
  const previousFocus=document.activeElement;
  function invalidate(){if(busy)return;output.value="";copy.disabled=true;privacy.textContent="";}
  const count=()=>q("[data-count]").textContent=input.value.length.toLocaleString("fr-FR")+" / 30 000";
  input.addEventListener("input",()=>{count();invalidate();});
  source.addEventListener("change",invalidate);target.addEventListener("change",invalidate);
  q("[data-technical]").addEventListener("change",invalidate);
  q(".gt-swap").addEventListener("click",()=>{const from=source.value,to=target.value;target.value=from==="auto"?"en":from;source.value=to;invalidate();});
  const close=async()=>{
    if(busy&&!await lumarisConfirm("Fermer le traducteur et abandonner le résultat en cours ? Le navigateur peut terminer un calcul local en arrière-plan.",{title:"Fermer le traducteur",confirmLabel:"Fermer",cancelLabel:"Continuer"}))return;
    closed=true;controller?.abort();translator?.destroy?.();overlay.remove();document.removeEventListener("keydown",onKey);previousFocus?.focus?.();
  };
  const onKey=e=>{
    if(e.key==="Escape"){e.preventDefault();close();return;}
    if(e.key!=="Tab")return;
    const focusables=[...overlay.querySelectorAll('button:not(:disabled),a[href],select:not(:disabled),textarea:not(:disabled),input:not(:disabled)')];
    if(!focusables.length)return;
    const first=focusables[0],last=focusables.at(-1);
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  };
  q(".gg-close").addEventListener("click",close);overlay.addEventListener("click",e=>{if(e.target===overlay)close();});document.addEventListener("keydown",onKey);
  copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(output.value);status.textContent="Traduction copiée.";}catch{output.focus();output.select();status.textContent="Sélectionne le texte pour le copier.";}});
  go.addEventListener("click",async()=>{
    const text=input.value.trim();
    if(!text){status.textContent="Saisis un texte à traduire.";input.focus();return;}
    if(text.length>30000){status.textContent="La limite est de 30 000 caractères.";return;}
    busy=true;controller=new AbortController();go.disabled=true;copy.disabled=true;
    for(const element of [input,source,target,q("[data-technical]"),q(".gt-swap")])element.disabled=true;
    output.value="";status.textContent="Préparation du moteur de traduction…";
    try {
      let from=source.value;
      if(from==="auto") {
        if(typeof globalThis.LanguageDetector==="undefined")throw Error("La détection automatique n’est pas disponible ici. Sélectionne la langue source.");
        const detector=await LanguageDetector.create();
        try {
          const guesses=await detector.detect(text);
          from=guesses?.[0]?.detectedLanguage||"";
          if(!from||Number(guesses[0]?.confidence)<.2)throw Error("Langue source incertaine. Sélectionne-la manuellement.");
        } finally {detector.destroy?.();}
        source.value=from;
      }
      if(from.toLowerCase().split("-")[0]===target.value.toLowerCase().split("-")[0])throw Error("La langue source et la langue cible sont identiques.");
      let translated="";
      if(config.provider==="gemini") {
        if(!config.model)throw Error("Choisis un modèle Gemini dans les réglages de Lumaris.");
        privacy.textContent="Le texte source est transmis à Gemini avec le modèle configuré pour ton compte.";
        status.textContent="Traduction via Gemini…";
        const response=await authedFetch("/api/ai/translate",{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body:JSON.stringify({text,source:from,target:target.value,preserveTechnical:q("[data-technical]").checked})});
        const data=await response.json().catch(()=>({})),payload=data.resp??data;
        if(!response.ok||payload.error||payload.ok===false)throw Error(payload.error||"Gemini n’a pas pu traduire ce texte.");
        translated=payload.translation||payload.response||payload.content||"";
      } else {
        if(!browserAvailable())throw Error("L’API Translator du navigateur n’est pas disponible. Choisis Gemini dans les réglages.");
        status.textContent="Vérification de la paire de langues…";
        const availability=await Translator.availability({sourceLanguage:from,targetLanguage:target.value});
        if(availability==="unavailable")throw Error("Cette paire de langues n’est pas disponible dans ce navigateur. Choisis Gemini dans les réglages.");
        translator=await Translator.create({sourceLanguage:from,targetLanguage:target.value,monitor(m){m.addEventListener("downloadprogress",event=>{status.textContent="Téléchargement du modèle de langue · "+Math.round(event.loaded*100)+" %";});}});
        status.textContent="Traduction sur cet appareil…";
        translated=await translator.translate(text);
        privacy.textContent="Traduit sur cet appareil avec le modèle du navigateur.";
      }
      if(closed)return;
      if(!String(translated).trim())throw Error("La traduction reçue est vide.");
      output.value=String(translated).trim();copy.disabled=false;
      status.textContent="Traduction terminée · relis les termes et les notations avant de la réutiliser.";
    } catch(error) {
      if(!closed&&error?.name!=="AbortError")status.textContent=error?.message||"Traduction impossible.";
    } finally {
      translator?.destroy?.();translator=null;
      if(!closed&&overlay.isConnected) {
        busy=false;controller=null;go.disabled=false;
        for(const element of [input,source,target,q("[data-technical]"),q(".gt-swap")])element.disabled=false;
      }
    }
  });
  count();input.focus();
  return overlay;
}
