// Capture the real student UI offline. No credentials, account or remote requests.
import {chromium} from 'playwright';
import {readFile, unlink} from 'node:fs/promises';
import {extname, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';

// Node does not remap TypeScript's Worker imports ending in `.js` to `.ts`.
// Bundle the small entry point first so this offline capture uses the same
// Worker source without a TypeScript loader or a running remote service.
const bundlePath = resolve(tmpdir(), `lumaris-demo-worker-${process.pid}.mjs`);
await build({
  entryPoints: [fileURLToPath(new URL('../src/index.ts', import.meta.url))],
  outfile: bundlePath,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022'
});
const {default: worker} = await import(pathToFileURL(bundlePath).href);

const root = fileURLToPath(new URL('../src/frontend', import.meta.url));
const shared = fileURLToPath(new URL('../../shared-assets/src/assets', import.meta.url));
const origin = 'https://lumaris.test';
const mime = {'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.svg':'image/svg+xml','.css':'text/css','.png':'image/png','.woff2':'font/woff2'};
const ASSETS = {async fetch(req) {
  const path = new URL(req.url).pathname;
  const file = path.endsWith('/') ? path+'index.html' : path;
  const body = await readFile(root+file).catch(() => null);
  return new Response(body, {status:body ? 200 : 404, headers:{'content-type':mime[extname(file)] || 'application/octet-stream'}});
}};

const subjects = ['Mathématiques','Français','SVT','Géographie','Anglais','Philosophie','Physique-chimie','Histoire'].map((subject_name,i) => ({
  subject_id:i+1, subject_name, is_foreign_language:+(i===4), foreign_language:i===4?'anglais':'', has_readings:+(i===1), has_calculator:+[0,2,6].includes(i),
  has_converter:+[0,2,6].includes(i), chapters_diagram:1
}));
subjects[2].exam_templates=JSON.stringify([{name:'Contrôle de SVT',items:[
  {title:'Relire le cours',offset:5},{title:'Revoir les définitions',offset:3},{title:'Faire un test',offset:1}
]}]);
const tasks = ['Résoudre les équations du second degré','Relire la scène du balcon','Préparer l’oral de SVT','Terminer la carte des métropoles','Exercices 14 à 17, page 92','Réviser les verbes irréguliers','Rendre le commentaire de texte','Schéma de la photosynthèse','Contrôle de mathématiques','Dissertation sur la liberté','Exposé sur les océans','Compte rendu du TP','Lecture du chapitre 6','Apprendre les définitions'].map((title,i) => ({
  title, task_id:i+1, remind_date:'2026-10-'+[13,13,13,14,14,14,15,15,15,16,16,16,17,19][i],
  duration:[30,20,45][i%3],subject_id:[1,2,3,4,1,5,2,3,1,6,4,3,2,5][i],is_done:0,
  after_class:+[2,5,7,10].includes(i)
}));
Object.assign(tasks[2],{chapter_id:31,body:'Expliquer le rôle de la lumière et de la chlorophylle. Présenter les résultats du TP avec un schéma légendé.'});
const repeat_tasks = ['Relire les fiches de cours','Pratiquer la compréhension orale','Mettre à jour le carnet de lecture'].map((title,i) => ({
  title,task_id:21+i,frequency:i?'weekly':'daily',next_date:'2026-10-1'+(4+i),duration:15,subject_id:[3,5,2][i]
}));
const events = ['Atelier théâtre','Visite du jardin botanique','Conseil des élèves'].map((title,i) => ({
  title,event_id:41+i,remind_date:'2026-10-1'+(4+i),duration:60
}));
const chapters = [
  ['Second degré','Suites numériques','Dérivation'],
  ['Le théâtre romantique','La poésie du XIXᵉ siècle','Cyrano de Bergerac','Les Fleurs du mal'],
  ['La photosynthèse','La respiration cellulaire','Les écosystèmes','La diversité génétique'],
  ['Les métropoles','Les espaces ruraux'],['The American Dream','Climate change'],['La liberté','La conscience'],
  ['Les ondes','Les transformations chimiques'],['La Révolution française','La République']
].flatMap((list,i) => list.map((lesson_name,j) => ({
  lesson_name,subject_id:i+1,lesson_id:10*(i+1)+j+1,is_book:+(i===1 && j>=2)
})));
for(const chapter of chapters.filter(c=>c.is_book)){
  chapter.body=chapter.lesson_id===23?'Edmond Rostand, 1897. Repérer les éléments comiques et tragiques de la scène du balcon.':'Charles Baudelaire, 1857. Comparer les images du voyage dans les poèmes étudiés.';
}
Object.assign(chapters.find(c=>c.lesson_id===52),{
  body:'## Climate change\nExplain how renewable energy can reduce greenhouse gas emissions.',
  translations:JSON.stringify({language:'Anglais',items:[
    ['Climate change','Changement climatique'],['Renewable energy','Énergie renouvelable'],
    ['Greenhouse gas','Gaz à effet de serre'],['Carbon footprint','Empreinte carbone']
  ].map(([term,translation])=>({term,translation}))})
});
const definitions = [
  ['Chlorophylle','Pigment vert qui absorbe une partie de la lumière.'],
  ['Chloroplaste','Organite des cellules végétales où se déroule la photosynthèse.'],
  ['Stomate','Ouverture de la feuille qui permet les échanges gazeux.'],
  ['Glucose','Sucre simple produit à partir du carbone du CO₂.']
].map(([term,definition]) => ({term,definition}));
Object.assign(chapters.find(c=>c.lesson_id===31),{
  session_date:'2026-10-12',tests_date:'2026-10-16',mastery:'{"avg":78}',
  evaluations:JSON.stringify([{title:'Contrôle de SVT',date:'2026-10-16',coefficient:2,notes:'Revoir les résultats du TP.'}]),
  lesson_description:'Comment les plantes utilisent-elles la lumière pour produire de la matière organique ?',
  body:'# La photosynthèse\n\n## 1. Capter la lumière\n\nDans les feuilles, les **chloroplastes** contiennent un pigment vert, la chlorophylle. Elle absorbe une partie de la lumière reçue par la plante.\n\n## 2. Produire de la matière organique\n\nLes racines absorbent de l’eau et les feuilles prélèvent du dioxyde de carbone dans l’air. Grâce à l’énergie lumineuse, la plante fabrique des sucres et libère du dioxygène.\n\n**Bilan simplifié**\n\n6 CO₂ + 6 H₂O → C₆H₁₂O₆ + 6 O₂\n\n## 3. Observer les résultats du TP\n\nÀ la lumière, la concentration en dioxygène augmente. Quand on masque la lampe, elle diminue car la respiration se poursuit.',
  definitions:JSON.stringify(definitions),
  key_concepts:JSON.stringify({notions:[{term:'Échanges gazeux',note:'La plante absorbe du CO₂ et libère du dioxygène pendant la photosynthèse.'}]}),
  flashcards:JSON.stringify({cards:definitions.map(d=>({front:'Quel terme correspond à cette définition ?\n\n'+d.definition,back:d.term}))}),
  mind_card:JSON.stringify({type:'root',title:'Photosynthèse',text:'Fabriquer de la matière organique grâce à la lumière.',children:[
    ['Lumière','Captée par la **chlorophylle**, elle apporte l’énergie.','#ffdb83'],
    ['Eau','Absorbée par les racines, elle monte jusqu’aux feuilles.','#80deff'],
    ['Dioxyde de carbone','Le CO₂ de l’air entre par les **stomates**.','#b9a6ff'],
    ['Glucose','Sucre produit par la plante, stocké sous forme d’amidon.','#f6a0d4'],
    ['Dioxygène','Libéré dans l’air, il sert à la respiration.','#8ef2a2']
  ].map(([title,text,color])=>({title,text,color}))}),
  // A small frame keeps the text readable once the drawing fills the window.
  diagram:JSON.stringify({width:720,height:460,nodes:[
    ['Eau + CO₂','L’eau vient des racines, le CO₂ entre par les feuilles.','flask','#80deff',.02,.08],
    ['Lumière','La chlorophylle capte l’énergie du Soleil.','bolt','#ffdb83',.02,.6],
    ['Chloroplaste','La réaction a lieu ici, dans les cellules vertes.','microscope','#8ef2a2',.38,.34],
    ['Glucose','Un sucre qui nourrit la plante et la fait grandir.','atom','#f6a0d4',.74,.08],
    ['Dioxygène','Libéré dans l’air par les stomates.','atom','#80deff',.74,.6]
  ].map(([title,text,icon,color,x,y],i)=>({id:String(i),title,text,icon,color,x,y,w:.24,h:.32})),edges:[['0','2'],['1','2'],['2','3'],['2','4']].map(([from,to])=>({from,to}))})
});
const semaineA = Object.fromEntries(['lundi','mardi','mercredi','jeudi','vendredi'].map((day,d)=>[
  day,[8,9,10,11,14,15].slice(0,d===2?4:6).map((h,i)=>({
    horaireDebut:String(h).padStart(2,'0')+':00',horaireFin:String(h+1).padStart(2,'0')+':00',
    matiereEnseignee:subjects[(2*d+i)%8].subject_name,salle:'B'+(102+(2*d+i)%8)
  }))
]));
const examples = {
  '/api/settings/account':{profile:{first_name:'Camille',last_name:'Martin'}},
  '/api/learning/session-start':{session:{activity_type:'guided',status:'active',question_count:5,
    current_question:{question:'Que devient la production de dioxygène si on place la plante dans le noir ? Explique le résultat.',
      learn:'Expérience • Le rôle de la lumière'}}},
  '/api/learning/sessions':{session_count:2,points_total:145,history:[
    {saved_at:'2026-10-13',activity_type:'exercise',score:85,points:85,summary:'Le bilan de la photosynthèse est acquis. Revoir les échanges gazeux.'},
    {saved_at:'2026-10-12',activity_type:'review',score:60,points:60,summary:'Trois définitions retenues. Revoir le rôle des stomates.'}
  ]},
  '/api/tasks/list':{tables:{tasks,repeat_tasks,events,trash_tasks:[{task_id:51,title:'Rapporter le manuel de français',remind_date:'2026-10-13'}]}},
  '/api/subjects/list':{subjects,chapters,trash_chapters:[{lesson_id:99,subject_id:3,lesson_name:'Rappels de biologie'}]},
  '/api/ed/homeworks':{data:{'2026-10-15':['Annoter le schéma de la feuille','Lire les pages 32 à 45','Exercices 8 et 9'].map((titre,i)=>({titre,id:100+i,matiere:{libelle:subjects[2-i].subject_name}}))}},
  '/api/ed/timetable':{semaineA,semaineB:semaineA}
};
// The pages call the account API through the site: /account/<user>/api/…
const ACCOUNT_API = /^\/account\/[A-Za-z0-9_-]+(?=\/api\/)/;
async function serve(route) {
  const url = new URL(route.request().url());
  const headers = {'access-control-allow-origin':'*','access-control-allow-methods':'GET,POST,OPTIONS','access-control-allow-headers':'*'};
  // Same typeface as the live site, on every computer: no system fallback.
  if(url.hostname==='fonts.googleapis.com'){
    return route.fulfill({contentType:'text/css',headers,
      body:'@font-face{font-family:Manrope;font-weight:200 800;src:url('+origin+'/assets/orbit/manrope.woff2) format("woff2")}'});
  }
  if(url.hostname==='shared-assets.lumaris.fr.eu.org'){
    return route.fulfill({contentType:mime[extname(url.pathname)],headers,body:await readFile(shared+url.pathname)});
  }
  // Answer with the sample data before the Worker tries to reach a real account.
  if(url.hostname.endsWith('.workers.dev') || (url.origin===origin && ACCOUNT_API.test(url.pathname))){
    if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
    return route.fulfill({headers,json:{resp:examples[url.pathname.replace(ACCOUNT_API,'')]||{}}});
  }
  if(url.origin!==origin)return route.abort();
  if(url.pathname==='/auth/session')return route.fulfill({json:{valid:false}});
  const response=await worker.fetch(new Request(url),{ASSETS},{});
  return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
}

async function capture(browser, mobile) {
  const size=mobile?'mobile':'desktop';
  const page=await browser.newPage({
    viewport:mobile?{width:390,height:844}:{width:1160,height:840},
    deviceScaleFactor:mobile?3:2,reducedMotion:'reduce',locale:'fr-FR',timezoneId:'Europe/Paris'
  });
  const errors=[];
  // GitHub's machines are slower than a laptop.
  page.setDefaultTimeout(process.env.CI?20000:5000);
  page.on('pageerror',err=>errors.push(err));
  await page.route('**/*',serve);
  await page.clock.setFixedTime(new Date('2026-10-13T16:30:00+02:00'));
  await page.goto(origin+'/security');
  await page.evaluate(async ()=>{
    const {storeJWT}=await import('/lib/auth.js');
    storeJWT('fake.'+btoa(JSON.stringify({role:'student',exp:Date.now()/1000+3600}))+'.example','sample','Camille');
  });
  async function go(path) {
    // Drop any previous Workspace modal before returning to the same hash.
    await page.goto('about:blank');
    await page.goto(origin+'/account/Camille/pages/'+path);
    // Keep the text sharp on glass panels, even with a modal open.
    await page.addStyleTag({content:`
      .ws-modal-backdrop {backdrop-filter:none!important;background:#080e2299!important}
      .ws-modal {backdrop-filter:none!important;background:linear-gradient(130deg,#131e39,#282752)!important}
    `});
  }
  const click=selector=>page.locator(selector+':visible').first().click();
  const workspace=()=>go('workspace/#all');
  async function subject(id=3){
    await workspace();
    await click('[data-section=subjects]');
    await click('.ws-subject-card[data-id="'+id+'"]');
  }
  async function chapter(tool){
    await subject();
    await click('.ws-chapter[data-id="31"]');
    if(tool)await click('[data-tool="'+tool+'"]');
  }
  async function snap(name,anchor){
    await page.mouse.move(1,1);
    await page.evaluate(async selector=>{
      document.activeElement?.blur();
      await document.fonts.ready;
      if(selector){
        const top=document.querySelector(selector).getBoundingClientRect().top+scrollY;
        scrollTo({top:top-88,behavior:'instant'});
      }
    },anchor);
    await page.waitForTimeout(350);
    if(errors.length)throw errors[0];
    if(await page.getByText(/Erreur :|Cannot read properties/).count())throw new Error(name);
    await page.screenshot({path:root+'/assets/preview/'+name+'-'+size+'.png',animations:'disabled'});
    console.log(size,name);
  }
  await go('home/');
  try { await page.getByText('Camille',{exact:false}).first().waitFor(); }
  catch (error) {
    console.error('Home preview did not hydrate:', page.url(), (await page.locator('body').innerText().catch(()=>'' )).slice(0,1000));
    throw error;
  }
  await snap('home');
  if(mobile)await page.setViewportSize({width:390,height:1596});
  await go('all/');
  await snap('tout');
  if(mobile)await page.setViewportSize({width:390,height:844});
  await workspace();
  await page.locator('.ws-task').first().waitFor();
  await snap('all');
  for(const name of ['recurring','events','afterclass','trash']){
    await click('[data-view='+name+']');
    await snap(name,mobile?'#sectionTabs':null);
  }
  await click('[data-view=all]');
  await click('.ws-task[data-id="3"]');
  await snap('detail');
  await workspace();
  await click('#newBtn');
  await snap('creation');
  await workspace();
  await click('#suggestBtn');
  await page.locator('.ws-suggest-item').first().waitFor();
  await snap('devoirs');
  await workspace();
  await click('#dayFilterBtn');
  await click('[data-day="2026-10-13"]');
  await snap('agenda');
  await workspace();
  await click('[data-section=timetable]');
  await page.locator('[data-tt-free]').first().waitFor();
  await snap('timetable');
  await click('[data-tt-free]');
  await snap('slot');
  await workspace();
  await click('[data-section=subjects]');
  await snap('subjects',mobile?'#sectionTabs':null);
  for(const name of ['mindmap','diagram','trash']){
    await click('[data-subject-view='+name+']');
    await snap('list-'+name);
  }
  await click('[data-subject-view=all]');
  await click('[data-global-synthesis]');
  await snap('synthesis');
  await subject();
  await snap('subject',mobile?'#sectionTabs':null);
  for(const name of ['calculator','converter','readings']){
    if(name==='readings')await subject(2);
    await click('[data-subj-tab='+name+']');
    await snap(name,mobile?'[data-subj-tab=content]':null);
  }
  await subject();
  await click('[data-exam-templates]');
  await snap('templates');
  await subject();
  await click('[data-lumaquiz]');
  await snap('lumaquiz');
  await subject(5);
  await click('.ws-chapter[data-id="52"]');
  await click('[data-tool=translations]');
  await snap('translations');
  await chapter();
  if(!mobile)await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await snap('chapter',mobile?'.ws-chapter-overview':null);
  await snap('path','.ws-learning-path');
  await snap('methods','#chapterMethodLibrary');
  await click('[data-open-course]');
  await snap('course');
  for(const tool of ['import','export','mindmap','diagram','definitions','flashcards-review','evaluations','examplan','session-dashboard','quiz','session-exercise','learn']){
    await chapter(tool);
    if(tool==='definitions')await click('.cd-item summary');
    if(tool==='learn')await page.locator('textarea[data-answer]').fill('Sans lumière, la photosynthèse s’arrête. La plante continue de respirer.');
    if(tool==='mindmap'||tool==='diagram'){
      // Fit the whole drawing in the capture instead of cropping a scrollable canvas.
      await page.waitForTimeout(1500);
      // Never publish a drawing whose blocks only show their title.
      const texts=await page.locator('.cv-modal :is(.cv-mm-text,.cv-diag-body)').allTextContents();
      if(texts.length<5||texts.some(text=>!text.trim()))throw new Error(tool+': empty blocks');
      await page.locator('.cv-modal .cv-scroll').evaluate(box=>{
        const drawing=box.firstElementChild;
        box.style.overflow='hidden';
        box.scrollTo(0,0);
        // Frame the blocks themselves: the canvas keeps a wide empty margin around them.
        const blocks=[...drawing.querySelectorAll('.cv-mm-node,.cv-diag-shape')].map(b=>b.getBoundingClientRect());
        const left=Math.min(...blocks.map(b=>b.left)),top=Math.min(...blocks.map(b=>b.top));
        const width=Math.max(...blocks.map(b=>b.right))-left,height=Math.max(...blocks.map(b=>b.bottom))-top;
        const frame=box.getBoundingClientRect(),start=drawing.getBoundingClientRect();
        const scale=Math.min(1.4,(box.clientWidth-48)/width,(box.clientHeight-48)/height);
        const x=frame.left+(box.clientWidth-width*scale)/2-start.left-(left-start.left)*scale;
        const y=frame.top+(box.clientHeight-height*scale)/2-start.top-(top-start.top)*scale;
        drawing.style.transformOrigin='top left';
        drawing.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
      });
    }
    await snap(tool);
    if(tool==='definitions'){
      await click('[data-tab=notions]');
      await page.getByText('Échanges gazeux',{exact:true}).first().waitFor();
    }
    if(tool==='export'){
      // Verify the printable lexicon before any external PDF library is requested.
      await page.locator('[data-opt]').evaluateAll(inputs=>inputs.forEach(input=>input.checked=input.dataset.opt==='lexicon'));
      await click('[data-go]');
      await page.locator('.ex-def dt').filter({hasText:'Échanges gazeux'}).waitFor({state:'attached'});
    }
  }
  await page.close();
}

const browser=await chromium.launch();
try {
  await Promise.all([capture(browser,false),capture(browser,true)]);
} finally {
  await browser.close();
  await unlink(bundlePath).catch(()=>{});
}
