import {cars} from './physics.js';

export type AccountSettings={
  driver:string;
  car:string;
  transmission:'auto'|'manual';
  steering:'slider'|'buttons';
  sensitivity:number;
  quality:'ultra'|'high'|'performance'|'minimum';
  fps:'30'|'60'|'90'|'120'|'stable'|'native';
  garage:Record<string,{paint?:string}>;
};
export type AccountProfile={settings:AccountSettings;revision:number};
export type AccountUser={name:string};

export function validateAccountSettings(value:unknown):AccountSettings|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const s=value as Record<string,unknown>;
  if(typeof s.driver!=='string'||Array.from(s.driver).length>18||/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s.driver)||
    typeof s.car!=='string'||!cars.some(car=>car.id===s.car)||
    !['auto','manual'].includes(String(s.transmission))||!['slider','buttons'].includes(String(s.steering))||
    typeof s.sensitivity!=='number'||!Number.isInteger(s.sensitivity)||s.sensitivity<60||s.sensitivity>140||s.sensitivity%5!==0||
    !['ultra','high','performance','minimum'].includes(String(s.quality))||
    (s.fps!==undefined&&!['30','60','90','120','stable','native'].includes(String(s.fps))))return null;
  const garage:AccountSettings['garage']={};
  if(s.garage!==undefined){
    if(!s.garage||typeof s.garage!=='object'||Array.isArray(s.garage))return null;
    for(const [id,entry] of Object.entries(s.garage)){
      if(!cars.some(car=>car.id===id)||!entry||typeof entry!=='object'||Array.isArray(entry))return null;
      const paint=(entry as Record<string,unknown>).paint;
      if(paint!==undefined&&(typeof paint!=='string'||!/^#[0-9a-f]{6}$/i.test(paint)))return null;
      garage[id]=paint===undefined?{}:{paint:(paint as string).toLowerCase()};
    }
  }
  return {driver:s.driver.trim(),car:s.car,transmission:s.transmission as AccountSettings['transmission'],
    steering:s.steering as AccountSettings['steering'],sensitivity:s.sensitivity,
    quality:s.quality as AccountSettings['quality'],fps:(s.fps??'60') as AccountSettings['fps'],garage};
}
