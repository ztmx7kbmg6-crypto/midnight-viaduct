import {cars,type Car} from './physics.js';

export const upgradeKinds=['engine','weight','tires','aero'] as const;
export type UpgradeKind=typeof upgradeKinds[number];
export type Upgrades=Record<UpgradeKind,number>;
export type MyCar={id:string;base:string;name:string;paint:string;upgrades:Upgrades};
export type Career={credits:number;cars:MyCar[];selected:string|null;revision:number};
export type CareerAction=
  |{type:'create';base:string;name:string;paint:string}
  |{type:'edit';id:string;name:string;paint:string}
  |{type:'upgrade';id:string;kind:UpgradeKind}
  |{type:'select';id:string|null};
export const MAX_CARS=24,MAX_UPGRADE=3;
export const upgradeLabels:Record<UpgradeKind,string>={engine:'エンジン',weight:'軽量化',tires:'タイヤ',aero:'エアロ'};
export const paintHex=(color:number)=>'#'+color.toString(16).padStart(6,'0');
export const carPrice=(index:number)=>index===3?0:20000+index*3500;
export const upgradePrice=(kind:UpgradeKind,level:number)=>({engine:12000,weight:9000,tires:8000,aero:10000}[kind])*(level+1);
export function initialCareer():Career{
  return {credits:50000,cars:[{id:'starter',base:cars[3].id,name:'スターター',paint:paintHex(cars[3].color),
    upgrades:{engine:0,weight:0,tires:0,aero:0}}],selected:null,revision:0};
}
export function effectiveCar(index:number,build?:MyCar|null):Car{
  const base=cars[index];if(!build||build.base!==base.id)return base;
  const u=build.upgrades;
  return {...base,power:base.power*(1+.055*u.engine+.025*u.weight),
    top:base.top*(1+.018*u.engine),grip:base.grip*(1+.035*u.tires+.015*u.aero)};
}
export function raceReward(place:number,online:boolean,finished=true){
  if(!finished)return 0;
  return (online?[12000,9000,7000,5500,4500]:[9000,7000,5500,4500,3500])[Math.min(4,Math.max(0,place-1))];
}
/** The same rules run on the server and in the local guest garage. */
export function applyCareerAction(current:Career,action:unknown,newId:()=>string):Career|null{
  if(!action||typeof action!=='object')return null;
  const a=action as Record<string,unknown>,next=structuredClone(current);
  const validName=(n:unknown):n is string=>typeof n==='string'&&n.trim().length>0&&Array.from(n.trim()).length<=18&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(n);
  const validPaint=(p:unknown):p is string=>typeof p==='string'&&/^#[0-9a-f]{6}$/i.test(p);
  if(a.type==='create'){
    const index=cars.findIndex(c=>c.id===a.base);
    if(index<0||next.cars.length>=MAX_CARS||!validName(a.name)||!validPaint(a.paint)||next.credits<carPrice(index))return null;
    next.credits-=carPrice(index);
    const id=newId();next.cars.push({id,base:cars[index].id,name:a.name.trim(),paint:a.paint.toLowerCase(),upgrades:{engine:0,weight:0,tires:0,aero:0}});next.selected=id;
  }else if(a.type==='edit'){
    const car=next.cars.find(c=>c.id===a.id);if(!car||!validName(a.name)||!validPaint(a.paint))return null;
    car.name=a.name.trim();car.paint=a.paint.toLowerCase();
  }else if(a.type==='upgrade'){
    const car=next.cars.find(c=>c.id===a.id),kind=a.kind as UpgradeKind;
    if(!car||!upgradeKinds.includes(kind)||car.upgrades[kind]>=MAX_UPGRADE)return null;
    const price=upgradePrice(kind,car.upgrades[kind]);if(next.credits<price)return null;
    next.credits-=price;car.upgrades[kind]++;
  }else if(a.type==='select'){
    if(a.id!==null&&!next.cars.some(c=>c.id===a.id))return null;
    next.selected=a.id as string|null;
  }else return null;
  next.revision++;return next;
}
export function selectedBuild(career:Career|null|undefined){return career?.cars.find(c=>c.id===career.selected);}
