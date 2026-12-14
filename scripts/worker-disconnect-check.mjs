import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

const base = (process.env.RACE_SERVER_URL ?? 'wss://midnight-viaduct-online.satinydock256.chatgpt.site/race').replace(/^wss:/, 'https:').replace(/^ws:/, 'http:').replace(/\/race$/, '');
const endpoint = new URL('/race', base.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'));
const healthUrl = new URL('/health', base);
const origin = process.env.RACE_ORIGIN ?? 'https://ztmx7kbmg6-crypto.github.io';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function health() {
  const response = await fetch(healthUrl, { cache: 'no-store' });
  assert.equal(response.status, 200, 'health endpoint must be available');
  const body = await response.json();
  assert.equal(body.ok, true);
  return body.rooms;
}
async function until(predicate, timeout, label) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await predicate();
    if (value) return value;
    await pause(150);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const before = await health();
const socket = new WebSocket(endpoint, { origin });
let id = '';
let room;
let error = '';
socket.on('message', raw => {
  const message = JSON.parse(raw.toString());
  if (message.type === 'hello') id = message.id;
  if (message.room) room = message.room;
  if (message.type === 'error') error = message.message;
});
try {
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  await until(() => id, 5000, 'hello');
  socket.send(JSON.stringify({ type: 'create', track: 'c1-2', car: 0, name: 'disconnect-check' }));
  await until(() => room?.code, 5000, 'room creation');
  const code = room.code;
  socket.terminate();
  await until(async () => (await health()) === before, 15000, 'empty-room cleanup');

  const probe = new WebSocket(endpoint, { origin });
  probe.on('message', raw => {
    const message = JSON.parse(raw.toString());
    if (message.type === 'error') error = message.message;
  });
  await new Promise((resolve, reject) => {
    probe.once('open', resolve);
    probe.once('error', reject);
  });
  probe.send(JSON.stringify({ type: 'join', code, name: 'cleanup-probe' }));
  await until(() => error, 5000, 'deleted room rejection');
  assert.match(error, /ルームが見つかりません/);
  probe.close();
  console.log(JSON.stringify({ ok: true, room: code, roomsBefore: before, roomsAfter: await health(), disconnectedRoomRejected: true }));
} finally {
  if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
}
