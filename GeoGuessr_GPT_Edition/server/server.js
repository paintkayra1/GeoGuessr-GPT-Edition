#!/usr/bin/env node
'use strict';
const http = require('node:http');
const { randomUUID, randomInt } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 8787);
const MAX_ROOMS = Number(process.env.MAX_ROOMS || 500);
const rooms = new Map();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let code;
  do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); }
  while (rooms.has(code));
  return code;
}
function safeName(value) {
  const name = String(value || 'Gezgin').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18);
  return name || 'Gezgin';
}
function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}
function playerList(room) {
  return [...room.players.values()].map(({ id, name }) => ({ id, name, isHost: id === room.hostId }));
}
function broadcast(room, payload) {
  const message = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (player.ws.readyState === WebSocket.OPEN) player.ws.send(message);
  }
}
function leave(ws) {
  const code = ws.roomCode;
  if (!code || !rooms.has(code)) return;
  const room = rooms.get(code);
  const player = room.players.get(ws.playerId);
  if (!player) return;
  room.players.delete(ws.playerId);
  if (room.players.size === 0) rooms.delete(code);
  else {
    if (room.hostId === ws.playerId) room.hostId = room.players.keys().next().value;
    broadcast(room, { type: 'player-left', name: player.name, players: playerList(room) });
    broadcast(room, { type: 'room-update', players: playerList(room) });
  }
  ws.roomCode = null;
  ws.playerId = null;
}

const server = http.createServer((req, res) => {
  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'GeoGuessr GPT Edition multiplayer', rooms: rooms.size }));
  } else {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Not found');
  }
});
const wss = new WebSocketServer({ server, maxPayload: 256 * 1024 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (buffer) => {
    let message;
    try { message = JSON.parse(buffer.toString('utf8')); }
    catch { send(ws, { type: 'error', message: 'Geçersiz mesaj biçimi.' }); return; }
    if (!message || typeof message.type !== 'string') return;

    if (message.type === 'create-room') {
      leave(ws);
      if (rooms.size >= MAX_ROOMS) { send(ws, { type: 'error', message: 'Sunucu oda kapasitesine ulaştı.' }); return; }
      const code = makeCode();
      const id = randomUUID();
      const room = { code, hostId: id, players: new Map(), createdAt: Date.now(), gameStarted: false, targets: [] };
      room.players.set(id, { id, name: safeName(message.name), ws });
      rooms.set(code, room);
      ws.roomCode = code; ws.playerId = id;
      send(ws, { type: 'room-created', code, playerId: id, isHost: true, players: playerList(room) });
      return;
    }

    if (message.type === 'join-room') {
      leave(ws);
      const code = String(message.code || '').toUpperCase();
      const room = rooms.get(code);
      if (!room) { send(ws, { type: 'error', message: 'Bu oda bulunamadı veya kapatıldı.' }); return; }
      if (room.players.size >= 8) { send(ws, { type: 'error', message: 'Bir oda en fazla 8 oyuncu alabilir.' }); return; }
      if (room.gameStarted) { send(ws, { type: 'error', message: 'Bu odadaki oyun başlamış; yeni oyuncu alınmıyor.' }); return; }
      const id = randomUUID();
      room.players.set(id, { id, name: safeName(message.name), ws });
      ws.roomCode = code; ws.playerId = id;
      send(ws, { type: 'room-joined', code, playerId: id, isHost: false, players: playerList(room) });
      broadcast(room, { type: 'room-update', players: playerList(room) });
      return;
    }

    const code = ws.roomCode;
    const room = code && rooms.get(code);
    if (!room || !room.players.has(ws.playerId)) { send(ws, { type: 'error', message: 'Önce bir odaya katılmalısın.' }); return; }

    if (message.type === 'start-game') {
      if (ws.playerId !== room.hostId) { send(ws, { type: 'error', message: 'Oyunu yalnızca oda sahibi başlatabilir.' }); return; }
      if (room.players.size < 2) { send(ws, { type: 'error', message: 'Başlamak için en az iki oyuncu gerekli.' }); return; }
      if (!Array.isArray(message.targets) || message.targets.length !== 5) { send(ws, { type: 'error', message: 'Oyun 5 geçerli tur konumu içermeli.' }); return; }
      const valid = message.targets.every((x) => x && Number.isFinite(x.latitude) && Number.isFinite(x.longitude));
      if (!valid) { send(ws, { type: 'error', message: 'Tur konumları geçersiz.' }); return; }
      room.gameStarted = true;
      room.targets = message.targets;
      room.scores = new Map();
      broadcast(room, { type: 'game-start', mode: message.mode === 'turkey' ? 'turkey' : 'classic', targets: room.targets });
      return;
    }

    if (message.type === 'player-score') {
      const round = Number(message.round);
      const score = Number(message.score);
      const totalScore = Number(message.totalScore);
      if (!room.gameStarted || !Number.isInteger(round) || round < 1 || round > 5 || !Number.isFinite(score) || score < 0 || score > 5000 || !Number.isFinite(totalScore)) return;
      room.scores.set(ws.playerId, { round, score, totalScore, name: room.players.get(ws.playerId).name });
      broadcast(room, { type: 'player-score', playerId: ws.playerId, round, score, totalScore, players: playerList(room) });
    }
  });
  ws.on('close', () => leave(ws));
  ws.on('error', () => leave(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 30000);
wss.on('close', () => clearInterval(heartbeat));
server.listen(PORT, '0.0.0.0', () => process.stdout.write(`GeoGuessr multiplayer listening on ${PORT}\n`));
