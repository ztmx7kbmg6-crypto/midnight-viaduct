type Hooks={solo:()=>void;online:()=>void;launch:()=>void;onlineMode:()=>boolean;selectBase:(index:number)=>Promise<void>;currentCar:()=>number;
  defaults:()=>void;saved:()=>boolean;hasSaved:()=>boolean;test:()=>void;refreshPreview:()=>void;coursePath:()=>string;courseName:()=>string};
const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export function setupWizard(h:Hooks){
  const steps=['title','car','handling','course','time'] as const;
  let step=0;
  const move=(id:string,selector:string)=>{const n=document.querySelector(selector);if(n)el(id).append(n);};
  move('wizard-car-preview','.garage-preview');move('wizard-car-list','#cars');
  move('wizard-handling','.setup-options > .setup-stage:first-child');
  move('wizard-routes','#routes');move('wizard-time','.time-choice');
  move('course-preview-details','#route-meta');
  const routes=el('routes');
  const updateCourse=()=>{el('course-preview-path').setAttribute('d',h.coursePath());el('course-preview-name').textContent=h.courseName();};
  function show(n:number){
    step=Math.max(0,Math.min(steps.length-1,n));
    for(const page of document.querySelectorAll<HTMLElement>('[data-wizard]'))page.hidden=page.dataset.wizard!==steps[step];
    el('wizard-footer').hidden=step===0;
    const next = el<HTMLButtonElement>('wizard-next');
    const labels = ['','操作へ','コースへ','時間帯へ'];
    el('wizard-progress').textContent = step ? `${step} / 4` : '';
    next.textContent = step === 4 ? (h.onlineMode() ? '準備完了' : 'レース開始') : labels[step];
    el('setup-wizard').dataset.screen = steps[step];
    el('wallet-display').hidden = step !== 0;
    const content = el('setup-wizard').querySelector('.wizard-content');
    if (content) content.scrollTop = 0;
    if (step === 1) {
      h.refreshPreview();
      const cars = el('cars');
      const selected = cars.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (selected) cars.scrollLeft += selected.getBoundingClientRect().left - cars.getBoundingClientRect().left - (cars.clientWidth - selected.clientWidth) / 2;
    }
    if (step === 3) updateCourse();
    if (step === 2) {
      el<HTMLButtonElement>('control-saved').disabled = !h.hasSaved();
      el('difficulty-label').hidden = h.onlineMode();
    }
  }
  el('menu-home').onclick = () => show(0);
  el('wizard-solo').onclick = () => { h.solo(); show(1); };
  el('wizard-online').onclick=()=>{h.online();};
  el<HTMLButtonElement>('wizard-online').disabled=el<HTMLButtonElement>('online-tab').disabled;
  el('wizard-back').onclick=()=>show(step-1);
  el('wizard-next').onclick=()=>{if(step===4)h.launch();else show(step+1);};
  el('wizard-mycar').onclick=()=>el('career-open').click();
  el('control-default').onclick=()=>h.defaults();
  el('control-saved').onclick=()=>{if(h.saved())h.refreshPreview();};
  el('test-drive').onclick=()=>h.test();
  const list=el('cars');
  list.addEventListener('click',e=>{
    const b=(e.target as Element).closest<HTMLButtonElement>('[data-car]');if(!b)return;
    e.preventDefault();e.stopImmediatePropagation();void h.selectBase(Number(b.dataset.car));
  },true);
  const cycle=(dir:number)=>{const all=[...list.querySelectorAll<HTMLButtonElement>('[data-car]')];const i=all.findIndex(button=>Number(button.dataset.car)===h.currentCar());all[(i+dir+all.length)%all.length]?.click();};
  el('car-prev').onclick=()=>cycle(-1);el('car-next').onclick=()=>cycle(1);
  routes.addEventListener('click',()=>queueMicrotask(updateCourse));
  show(0);
  return {reset:()=>show(0),showHandling:()=>show(2),showCar:()=>show(1)};
}
