type ConnectCommand={type:'connect';endpoint:string};
type SendCommand={type:'send';message:object};
type CloseCommand={type:'close'};
type InputPortCommand={type:'input-port';port:MessagePort};
type Command=ConnectCommand|SendCommand|CloseCommand|InputPortCommand;
type WorkerEvent={type:'open'}|{type:'packet';message:Record<string,unknown>}|{type:'error';message:string}|{type:'closed';code:number;reason:string}|{type:'metrics';pulseCount:number};

const scope=self as unknown as {
  onmessage:((event:MessageEvent<Command>)=>void)|null;
  postMessage(message:WorkerEvent):void;
};
let socket:WebSocket|undefined;
let connectTimer=0;
let terminal=false;
let pulseActive=false;
let roomAwaiting=false;
let pendingRoom:Record<string,unknown>|undefined;
let pulseCount=0;
let inputCount=0,inputPort:MessagePort|undefined;
let clientId='',syncAckKey='',lastSyncAckAt=0,latestRttMs=0;
const pulseTimes=new Map<number,number>();
let latestRoom:RoomState|undefined,lastPulseAt=0;
const phaseRank:Record<string,number>={lobby:0,preparing:1,syncing:2,arming:3,countdown:4,race:5,results:6};

function post(message:WorkerEvent){
  try{scope.postMessage(message);}catch{/* The owning page may already be gone. */}
}
function deliverPacket(message:Record<string,unknown>){
  if(!message.room){post({type:'packet',message});return;}
  if(roomAwaiting){pendingRoom=message;return;}
  roomAwaiting=true;post({type:'packet',message});
}
function acknowledgeSync(room:Record<string,unknown>){
  const phase=room.phase;
  if(phase!=='syncing'){syncAckKey='';lastSyncAckAt=0;return;}
  const deadline=room.prepareDeadlineAt;
  if(typeof deadline!=='number'||!clientId)return;
  const key=String(deadline);
  if(syncAckKey!==key){syncAckKey=key;lastSyncAckAt=0;}
  const players=Array.isArray(room.players)?room.players as Array<Record<string,unknown>>:[];
  if(players.find(player=>player.id===clientId)?.synced===true)return;
  const now=performance.now();if(now-lastSyncAckAt<350)return;
  if(socket?.readyState===WebSocket.OPEN){
    try{socket.send(JSON.stringify({type:'sync-ack'}));lastSyncAckAt=now;}catch{/* The server will be retried while the socket remains open. */}
  }
}
function closeSocket(){
  if(connectTimer){clearTimeout(connectTimer);connectTimer=0;}
  const current=socket;socket=undefined;
  if(current&&current.readyState<WebSocket.CLOSING)current.close(1000,'client closed');
}
function connect(endpoint:string){
  if(socket)return;
  terminal=false;
  try{socket=new WebSocket(endpoint);socket.binaryType='arraybuffer';}catch(error){terminal=true;post({type:'error',message:error instanceof Error?error.message:'接続を開始できませんでした。'});return;}
  const current=socket;
  connectTimer=globalThis.setTimeout(()=>{
    if(socket===current&&current.readyState===WebSocket.CONNECTING){post({type:'error',message:'オンラインサーバーへの接続がタイムアウトしました。'});current.close();}
  },6500) as unknown as number;
  current.addEventListener('open',()=>{
    if(socket!==current)return;
    if(connectTimer){clearTimeout(connectTimer);connectTimer=0;}
    post({type:'open'});
  });
  current.addEventListener('message',event=>{
    if(socket!==current)return;
    if(event.data instanceof ArrayBuffer){
      const snapshot=decodeRaceSnapshot(event.data);
      if(!snapshot||!latestRoom||!['race','results'].includes(latestRoom.phase))return;
      latestRoom=applyRaceSnapshot(latestRoom,snapshot);
      const own=latestRoom.players.find(player=>player.id===clientId),echo=own?.id?snapshot.drivers.find(driver=>driver.slot===own.slot)?.echoAt:undefined;
      const inputRttMs=typeof echo==='number'&&echo>0?performance.now()-echo:undefined;
      deliverPacket({type:'room',room:latestRoom,serverNow:Date.now(),workerRttMs:inputRttMs,serverClockAtReceive:Date.now(),clientClockAtReceive:Date.now(),workerPulseTotal:pulseCount,workerInputTotal:inputCount});
      return;
    }
    if(typeof event.data!=='string')return;
    try{
      const message=JSON.parse(event.data) as unknown;
      if(!message||typeof message!=='object'||Array.isArray(message))return;
      const packet=message as Record<string,unknown>;
      if(packet.type==='hello'&&typeof packet.id==='string')clientId=packet.id;
      if(packet.room&&typeof packet.room==='object'&&!Array.isArray(packet.room)){
        const candidate=packet.room as RoomState;
        if(!latestRoom||candidate.start!==latestRoom.start||((phaseRank[candidate.phase]??0)>=(phaseRank[latestRoom.phase]??0)&&candidate.tick>=latestRoom.tick))latestRoom=candidate;
        else packet.room=latestRoom;
      }
      if(packet.room&&typeof packet.room==='object'&&!Array.isArray(packet.room))acknowledgeSync(packet.room as Record<string,unknown>);
      if(packet.type==='left')pulseActive=false;
      if(packet.type==='room'&&typeof packet.echo==='number'){
        const sentAt=pulseTimes.get(packet.echo);
        if(sentAt!==undefined){const rtt=performance.now()-sentAt;packet.workerRttMs=rtt;latestRttMs=rtt;pulseTimes.delete(packet.echo);}
      }
      if(typeof packet.serverNow==='number'&&Number.isFinite(packet.serverNow)){
        packet.clientClockAtReceive=Date.now();
        packet.serverClockAtReceive=packet.serverNow+Math.min(500,Math.max(0,(typeof packet.workerRttMs==='number'?packet.workerRttMs:latestRttMs)/2));
      }
      if(packet.room){packet.workerPulseTotal=pulseCount;packet.workerInputTotal=inputCount;}
      deliverPacket(packet);
    }catch{/* Ignore malformed server frames without stopping the room. */}
  });
  current.addEventListener('error',()=>{
    if(socket===current&&!terminal)post({type:'error',message:'サーバーに接続できませんでした。'});
  });
  current.addEventListener('close',event=>{
    if(socket!==current)return;
    if(connectTimer){clearTimeout(connectTimer);connectTimer=0;}
    socket=undefined;terminal=true;pulseActive=false;roomAwaiting=false;pendingRoom=undefined;pulseTimes.clear();pulseCount=0;inputCount=0;clientId='';syncAckKey='';lastSyncAckAt=0;latestRttMs=0;latestRoom=undefined;lastPulseAt=0;
    post({type:'closed',code:event.code,reason:event.reason});
  });
}

scope.onmessage=event=>{
  const command=event.data;
  if(command.type==='connect'){connect(command.endpoint);return;}
  if(command.type==='input-port'){
    inputPort?.close();inputPort=command.port;inputPort.onmessage=message=>{
      if(socket?.readyState!==WebSocket.OPEN||socket.bufferedAmount>=64000)return;
      const input=message.data as {seq:number;gas:number;brake:number;steer:number;lights:boolean;manual:boolean;gearUp:boolean;gearDown:boolean};
      try{socket.send(encodeInput({seq:input.seq,input,echoAt:performance.now()}));inputCount++;}catch{/* Closing sockets discard buffered local input. */}
    };inputPort.start();return;
  }
  if(command.type==='close'){terminal=true;pulseActive=false;closeSocket();return;}
  if((command as {type?:string}).type==='metrics'){post({type:'metrics',pulseCount});return;}
  if((command as {type?:string}).type==='ack-room'){
    roomAwaiting=false;
    if(pendingRoom){const latest=pendingRoom;pendingRoom=undefined;deliverPacket(latest);}
    return;
  }
  if(command.type==='send'&&socket?.readyState===WebSocket.OPEN&&socket.bufferedAmount<64000){
    const message=command.message as {type?:string};
    if(message.type==='create'||message.type==='join')pulseActive=true;
    if(message.type==='leave')pulseActive=false;
    try{socket.send(JSON.stringify(command.message));}catch{/* A closing socket will be reported by its close event. */}
  }
};

// D1 rooms advance on pulse messages. Keep this heartbeat on its own thread so
// WebGL or UI work on the page cannot starve room snapshots and liveness.
globalThis.setInterval(()=>{
  if(!pulseActive||socket?.readyState!==WebSocket.OPEN||socket.bufferedAmount>=64000)return;
  const now=performance.now(),interval=latestRoom?.phase==='race'?1000:250;if(now-lastPulseAt<interval)return;lastPulseAt=now;
  const echo=now;pulseTimes.set(echo,echo);
  if(pulseTimes.size>16)pulseTimes.delete(pulseTimes.keys().next().value!);
  try{socket.send(JSON.stringify({type:'pulse',echo}));pulseCount++;}catch{/* The close event will reset the heartbeat. */}
},20);
import {applyRaceSnapshot,decodeRaceSnapshot,encodeInput} from '../shared/online-wire.js';
import type {RoomState} from '../shared/physics.js';
