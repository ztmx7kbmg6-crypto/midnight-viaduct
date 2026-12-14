export const COUNTDOWN_SECONDS=3;
export const RACE_START_LEAD_MS=12_000;
export const PREPARE_TIMEOUT_MS=20_000;
export const SYNC_TIMEOUT_MS=10_000;
export const ARM_TIMEOUT_MS=20_000;
export const SOLO_START_LEAD_MS=4_000;

/** Pick an exact whole-second server epoch far enough ahead for every client to prepare. */
export function scheduleRaceStartAt(now:number,leadMs=RACE_START_LEAD_MS){
  return Math.ceil((now+leadMs)/1000)*1000;
}

/** Wall-clock countdown label; simulation ticks and render rate do not affect it. */
export function countdownLabel(now:number,startAt:number,goWindowMs=900){
  if(!Number.isFinite(now)||!Number.isFinite(startAt)||startAt<=0)return '';
  const remaining=startAt-now;
  if(remaining>COUNTDOWN_SECONDS*1000)return '';
  if(remaining>0)return String(Math.ceil(remaining/1000));
  return remaining>=-goWindowMs?'GO':'';
}

/** Convert an epoch start timestamp into this context's monotonic performance clock. */
export function epochToPerformanceStart(startAt:number,serverNow:number,receivedAt:number,roundTripMs=0){
  const oneWay=Math.max(0,Math.min(500,roundTripMs/2));
  return receivedAt+Math.max(-500,Math.min(30_000,startAt-serverNow-oneWay));
}
