import {cars,type Car} from './physics.js';

export const upgradeKinds=['engine','weight','tires','aero','turbo','brakes','suspension','nitro'] as const;
export type UpgradeKind=typeof upgradeKinds[number];
export type Upgrades=Record<UpgradeKind,number>;
export type Parts={body:number;wing:number;wheels:number;neon:number};
export const defaultParts=():Parts=>({body:0,wing:0,wheels:0,neon:0});
const emptyUpgrades=():Upgrades=>({engine:0,weight:0,tires:0,aero:0,turbo:0,brakes:0,suspension:0,nitro:0});
export type MyCar={parts?:Parts;id:string;base:string;name:string;paint:string;upgrades:Upgrades};
export type Career={credits:number;cars:MyCar[];selected:string|null;revision:number};
export type CareerAction=
  |{type:'create';base:string;name:string;paint:string;parts?:Parts}
  |{type:'edit';id:string;name:string;paint:string;parts?:Parts}
  |{type:'upgrade';id:string;kind:UpgradeKind}
  |{type:'select';id:string|null};
export const MAX_CARS=40,MAX_UPGRADE=3;
export const upgradeLabels:Record<UpgradeKind,string>={engine:'エンジン',weight:'軽量化',tires:'タイヤ',aero:'エアロ',turbo:'ターボ',brakes:'ブレーキ',suspension:'サスペンション',nitro:'ニトロ'};
export const paintHex=(color:number)=>'#'+color.toString(16).padStart(6,'0');
export const carPrice=(index:number)=>cars[index]?.id==='ramjet-omega'?999999999:index===3?0:20000+index*3500;
export const upgradePrice=(kind:UpgradeKind,level:number)=>({engine:12000,weight:9000,tires:8000,aero:10000,turbo:14000,brakes:8500,suspension:11000,nitro:16000}[kind])*(level+1);
export function initialCareer():Career{
  return {credits:50000,cars:[{id:'starter',base:cars[3].id,name:'スターター',paint:paintHex(cars[3].color),
    upgrades:emptyUpgrades(),parts:defaultParts()}],selected:null,revision:0};
}
export function effectiveCar(index:number,build?:MyCar|null):Car{
  const base=cars[index];if(!build||build.base!==base.id)return base;
  const u={...emptyUpgrades(),...build.upgrades};
  return {...base,power:base.power*(1+.055*u.engine+.025*u.weight+.035*u.turbo+.018*u.nitro),
    top:base.top*(1+.018*u.engine+.009*u.turbo),grip:base.grip*(1+.035*u.tires+.015*u.aero+.02*u.suspension+.012*u.brakes)};
}
export function raceReward(place:number,online:boolean,finished=true,difficulty=1){
  if(!finished)return 0;
  const base=(online?[12000,9000,7000,5500,4500]:[9000,7000,5500,4500,3500])[Math.min(4,Math.max(0,place-1))];
  return Math.round(base*(online?1:[.7,1,1.5,2.2][Math.max(0,Math.min(3,Math.round(difficulty)))]));
}
/** The same rules run on the server and in the local guest garage. */
export function applyCareerAction(current:Career,action:unknown,newId:()=>string,free=false):Career|null{
  if(!action||typeof action!=='object')return null;
  const a=action as Record<string,unknown>,next=structuredClone(current);
  const validName=(n:unknown):n is string=>typeof n==='string'&&n.trim().length>0&&Array.from(n.trim()).length<=18&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(n);
  const validParts=(v:unknown):v is Parts=>!!v&&typeof v==='object'&&['body','wing','wheels','neon'].every(k=>{
    const n=(v as Record<string,unknown>)[k];return typeof n==='number'&&Number.isInteger(n)&&n>=0&&n<=(k==='neon'?5:3);
  });
  const validPaint=(p:unknown):p is string=>typeof p==='string'&&/^#[0-9a-f]{6}$/i.test(p);
  if(a.type==='create'){
    const index=cars.findIndex(c=>c.id===a.base);
    if(index<0||next.cars.length>=MAX_CARS||!validName(a.name)||!validPaint(a.paint)||(a.parts!==undefined&&!validParts(a.parts))||(!free&&next.credits<carPrice(index)))return null;
    if(!free)next.credits-=carPrice(index);
    const id=newId();next.cars.push({id,base:cars[index].id,name:a.name.trim(),paint:a.paint.toLowerCase(),upgrades:emptyUpgrades(),parts:validParts(a.parts)?a.parts:defaultParts()});next.selected=id;
  }else if(a.type==='edit'){
    const car=next.cars.find(c=>c.id===a.id);if(!car||!validName(a.name)||!validPaint(a.paint))return null;
    if(a.parts!==undefined&&!validParts(a.parts))return null;
    car.name=a.name.trim();car.paint=a.paint.toLowerCase();if(validParts(a.parts))car.parts=a.parts;
  }else if(a.type==='upgrade'){
    const car=next.cars.find(c=>c.id===a.id),kind=a.kind as UpgradeKind;
    if(!car||!upgradeKinds.includes(kind))return null;
    car.upgrades={...emptyUpgrades(),...car.upgrades};
    if(car.upgrades[kind]>=MAX_UPGRADE)return null;
    const price=upgradePrice(kind,car.upgrades[kind]);if(!free&&next.credits<price)return null;
    if(!free)next.credits-=price;car.upgrades[kind]++;
  }else if(a.type==='select'){
    if(a.id!==null&&!next.cars.some(c=>c.id===a.id))return null;
    next.selected=a.id as string|null;
  }else return null;
  next.revision++;return next;
}
export function selectedBuild(career:Career|null|undefined){return career?.cars.find(c=>c.id===career.selected);}
