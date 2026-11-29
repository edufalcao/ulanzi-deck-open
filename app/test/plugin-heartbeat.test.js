'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const WebSocket = require('ws');

const { PluginManager } = require('../lib/plugins');

test('heartbeat restarts a plugin that stops reading its socket, and only that one', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ulanzi-heartbeat-'));
  const manager = new PluginManager({ dirs: [dir], appPluginsDir: dir, port: 0 });
  manager.heartbeatMs = 40;
  manager._replay = () => {};
  const restarted = [];
  manager.restart = (uuid) => { // every real restart path drops the socket
    restarted.push(uuid);
    manager.sockets.delete(uuid);
  };
  for (const uuid of ['healthy', 'stuck']) manager.plugins.set(uuid, { uuid, name: uuid, compatible: true });
  manager.start();
  t.after(async () => {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await manager._portPromise;
  const url = `ws://127.0.0.1:${manager.wss.address().port}`;

  const clients = {};
  for (const uuid of ['healthy', 'stuck']) {
    const ws = new WebSocket(url);
    t.after(() => ws.terminate());
    await once(ws, 'open');
    ws.send(JSON.stringify({ cmd: 'connected', uuid }));
    clients[uuid] = ws;
  }
  const answered = (uuid) => manager.sockets.get(uuid)?.answersPings;
  while (!answered('healthy') || !answered('stuck')) await new Promise((r) => setTimeout(r, 5));

  // What macOS Controls did: the socket stays open but the plugin reads nothing.
  clients.stuck._socket.pause();

  const deadline = Date.now() + 2000;
  while (!restarted.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 200)); // give the healthy plugin time to be wrongly restarted
  assert.deepEqual(restarted, ['stuck']);
});
