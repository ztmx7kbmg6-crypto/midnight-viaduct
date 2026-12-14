export function acknowledgeRace(socket,client,room,{displayReadyDelayMs=0}={}){
  const deadline=room?.prepareDeadlineAt;
  if(typeof deadline!=='number')return;
  if(room.phase==='preparing'&&client.readyDeadline!==deadline){
    client.readyDeadline=deadline;
    socket.send(JSON.stringify({type:'ready'}));
  }else if(room.phase==='syncing'&&client.syncDeadline!==deadline){
    client.syncDeadline=deadline;
    socket.send(JSON.stringify({type:'sync-ack'}));
  }else if(room.phase==='arming'&&typeof room.startAt==='number'&&client.displayStartAt!==room.startAt){
    client.displayStartAt=room.startAt;
    const message=JSON.stringify({type:'display-ready',startAt:room.startAt});
    if(displayReadyDelayMs>0)setTimeout(()=>{if(socket.readyState===1)socket.send(message);},displayReadyDelayMs);
    else socket.send(message);
  }
}
