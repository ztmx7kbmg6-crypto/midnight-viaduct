type Hooks={solo:()=>void;online:()=>void;launch:()=>void;onlineMode:()=>boolean;selectBase:(index:number)=>Promise<void>;currentCar:()=>number;
  defaults:()=>void;saved:()=>boolean;hasSaved:()=>boolean;test:()=>void;refreshPreview:()=>void;coursePath:()=>string;courseName:()=>string};
const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export function setupWizard(h:Hooks){
  const steps=['title','mode','car','handling','course','time'] as const;
  let step=0;
  const move=(id:string,selector:string)=>{const n=document.querySelector(selector);if(n)el(id).append(n);};
  move('wizard-car-preview','.garage-preview');move('wizard-car-list','#cars');
  move('wizard-handling','.setup-options > .setup-stage:first-child');
  move('wizard-routes','#routes');move('wizard-time','.time-choice');
  const tools=el('wizard-tools');for(const id of ['account-open','quality','fps-target','sound'])tools.append(el(id));
  const routes=el('routes');
  const updateCourse=()=>{el('course-preview-path').setAttribute('d',h.coursePath());el('course-preview-name').textContent=h.courseName();};
  function show(n:number){
    step=Math.max(0,Math.min(steps.length-1,n));
    for(const page of document.querySelectorAll<HTMLElement>('[data-wizard]'))page.hidden=page.dataset.wizard!==steps[step];
    el('wizard-footer').hidden=step===0;
    el('wizard-progress').textContent=step+' / 5';
    el<HTMLButtonElement>('wizard-next').hidden=step===1;
    el('wizard-next').textContent=step===5?(h.onlineMode()?'準備完了 →':'開始 →'):'次へ →';
    if(step===2)h.refreshPreview();
    if(step===4)updateCourse();
    if(step===3){el<HTMLButtonElement>('control-saved').disabled=!h.hasSaved();el('difficulty-label').hidden=h.onlineMode();}
  }
  el('title-enter').onclick=()=>show(1);
  el('wizard-solo').onclick=()=>{h.solo();show(2);};
  el('wizard-online').onclick=()=>{h.online();};
  el<HTMLButtonElement>('wizard-online').disabled=el<HTMLButtonElement>('online-tab').disabled;
  el('wizard-back').onclick=()=>show(step-1);
  el('wizard-next').onclick=()=>{if(step===5)h.launch();else show(step+1);};
  el('wizard-mycar').onclick=()=>el('career-open').click();
  el('control-default').onclick=()=>h.defaults();
  el('control-saved').onclick=()=>{if(h.saved())h.refreshPreview();};
  el('test-drive').onclick=()=>h.test();
  const list=el('cars');
  list.addEventListener('click',e=>{
    const b=(e.target as Element).closest<HTMLButtonElement>('[data-car]');if(!b)return;
    e.preventDefault();e.stopImmediatePropagation();void h.selectBase(Number(b.dataset.car));
  },true);
  const cycle=(dir:number)=>{const all=[...list.querySelectorAll<HTMLButtonElement>('[data-car]')];const i=h.currentCar();all[(i+dir+all.length)%all.length]?.click();};
  el('car-prev').onclick=()=>cycle(-1);el('car-next').onclick=()=>cycle(1);
  routes.addEventListener('click',()=>queueMicrotask(updateCourse));
  show(0);
  return {reset:()=>show(0),showHandling:()=>show(3),showCar:()=>show(2)};
}
