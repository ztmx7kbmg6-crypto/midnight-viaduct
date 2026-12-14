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
const pulseTimes=new Map<number,number>();

function post(message:WorkerEvent){
  try{scope.postMessage(message);}catch{/* The owning page may already be gone. */}
}
function deliverPacket(message:Record<string,unknown>){
  if(!message.room){post({type:'packet',message});return;}
  if(roomAwaiting){pendingRoom=message;return;}
  roomAwaiting=true;post({type:'packet',message});
}
function closeSocket(){
  if(connectTimer){clearTimeout(connectTimer);connectTimer=0;}
  const current=socket;socket=undefined;
  if(current&&current.readyState<WebSocket.CLOSING)current.close(1000,'client closed');
}
function connect(endpoint:string){
  if(socket)return;
  terminal=false;
  try{socket=new WebSocket(endpoint);}catch(error){terminal=true;post({type:'error',message:error instanceof Error?error.message:'接続を開始できませんでした。'});return;}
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
    if(socket!==current||typeof event.data!=='string')return;
    try{
      const message=JSON.parse(event.data) as unknown;
      if(!message||typeof message!=='object'||Array.isArray(message))return;
      const packet=message as Record<string,unknown>;
      if(packet.type==='left')pulseActive=false;
      if(packet.type==='room'&&typeof packet.echo==='number'){
        const sentAt=pulseTimes.get(packet.echo);
        if(sentAt!==undefined){packet.workerRttMs=performance.now()-sentAt;pulseTimes.delete(packet.echo);}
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
    socket=undefined;terminal=true;pulseActive=false;roomAwaiting=false;pendingRoom=undefined;pulseTimes.clear();pulseCount=0;inputCount=0;
    post({type:'closed',code:event.code,reason:event.reason});
  });
}

scope.onmessage=event=>{
  const command=event.data;
  if(command.type==='connect'){connect(command.endpoint);return;}
  if(command.type==='input-port'){
    inputPort?.close();inputPort=command.port;inputPort.onmessage=message=>{
      if(socket?.readyState!==WebSocket.OPEN||socket.bufferedAmount>=64000)return;
      try{socket.send(JSON.stringify({type:'input',...(message.data as object)}));inputCount++;}catch{/* Closing sockets discard buffered local input. */}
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
  const echo=performance.now();pulseTimes.set(echo,echo);
  if(pulseTimes.size>16)pulseTimes.delete(pulseTimes.keys().next().value!);
  try{socket.send(JSON.stringify({type:'pulse',echo}));pulseCount++;}catch{/* The close event will reset the heartbeat. */}
},50);
