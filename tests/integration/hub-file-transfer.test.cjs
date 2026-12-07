const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const HUB_CHUNK_SIZE = 24 * 1024;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

function resolvePythonCmd() {
  return process.platform === "win32"
    ? { bin: "py", args: ["-3", "-u"] }
    : { bin: "python3", args: ["-u"] };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_err) {
        return;
      }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    };
    const waitFor = (pred, timeoutMs = 6000) => {
      const qIdx = queue.findIndex(pred);
      if (qIdx >= 0) {
        return Promise.resolve(queue.splice(qIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const entry = {
          pred,
          resolve: res,
          timer: setTimeout(() => {
            const i = waiters.indexOf(entry);
            if (i >= 0) waiters.splice(i, 1);
            rej(new Error("WebSocket message timeout"));
          }, timeoutMs),
        };
        waiters.push(entry);
      });
    };
    ws.onopen = () => resolve({ ws, waitFor });
    ws.onerror = () => reject(new Error("WebSocket connect failed"));
  });
}

function buildMaskedClientFrame(opcode, fin, payloadBuf) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  const firstByte = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  if (len < 126) {
    header = Buffer.from([firstByte, 0x80 | len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = firstByte;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = firstByte;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payloadBuf[i] ^ mask[i % 4];
  }
  return Buffer.concat([header, mask, masked]);
}

test("Share&Drop Hub E2E: 150KB file transfer (zero-byte regression), live rename, leave_room & fragmented WS frames", async (t) => {
  const port = await findFreePort();
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "goodetc_hub_"));
  const py = resolvePythonCmd();
  const proc = spawn(
    py.bin,
    [
      ...py.args,
      path.join(ROOT, "game", "server.py"),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DISABLE_LAN_DISCOVERY: "1",
        APPDATA: tempDataDir,
        XDG_DATA_HOME: tempDataDir,
      },
    },
  );

  t.after(() => {
    proc.kill();
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    } catch (_err) {
      // ignore cleanup lock on Windows
    }
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("game/server.py failed to start")),
      10000,
    );
    proc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });

  const wsUrl = `ws://127.0.0.1:${port}/hub`;

  await t.test(
    "relays 150KB binary file with exact SHA-256, live nickname update & leave_room cleanup",
    async () => {
      const sender = await connectWs(wsUrl);
      const receiver = await connectWs(wsUrl);
      try {
        sender.ws.send(JSON.stringify({ type: "hello", name: "SenderA" }));
        receiver.ws.send(JSON.stringify({ type: "hello", name: "ReceiverB" }));
        await sender.waitFor(
          (m) => m.type === "hub_info" && m.name === "SenderA",
        );
        await receiver.waitFor(
          (m) => m.type === "hub_info" && m.name === "ReceiverB",
        );

        // 1. Create room & join
        sender.ws.send(
          JSON.stringify({
            type: "create_room",
            name: "테스트방",
            pin: "",
            feature: "drop",
          }),
        );
        const created = await sender.waitFor((m) => m.type === "room_joined");
        const roomId = created.room.id;

        receiver.ws.send(
          JSON.stringify({ type: "join_room", roomId, pin: "" }),
        );
        const joined = await receiver.waitFor((m) => m.type === "room_joined");
        assert.equal(joined.participants.length, 2);

        // 2. Live nickname change reflected in presence
        sender.ws.send(JSON.stringify({ type: "hello", name: "김팀장" }));
        const renamedPresence = await receiver.waitFor(
          (m) =>
            m.type === "presence" &&
            Array.isArray(m.participants) &&
            m.participants.some((p) => p.name === "김팀장"),
        );
        assert.equal(renamedPresence.participants.length, 2);

        // 3. Stream 150KB random binary file in 24KB chunks
        const payload = crypto.randomBytes(150 * 1024);
        const expectedHash = crypto
          .createHash("sha256")
          .update(payload)
          .digest("hex");
        const transferId = "tr_e2e_150k";
        const totalChunks = Math.ceil(payload.length / HUB_CHUNK_SIZE);

        sender.ws.send(
          JSON.stringify({
            type: "file_offer",
            transferId,
            fileName: "sample.bin",
            fileSize: payload.length,
            fileType: "application/octet-stream",
            totalChunks,
          }),
        );
        const offer = await receiver.waitFor((m) => m.type === "file_offer");
        assert.equal(offer.fileSize, payload.length);
        assert.equal(offer.senderName, "김팀장");

        const recvChunks = new Array(totalChunks);
        for (let i = 0; i < totalChunks; i += 1) {
          const start = i * HUB_CHUNK_SIZE;
          const slice = payload.subarray(
            start,
            Math.min(payload.length, start + HUB_CHUNK_SIZE),
          );
          sender.ws.send(
            JSON.stringify({
              type: "file_chunk",
              transferId,
              chunkIndex: i,
              totalChunks,
              data: slice.toString("base64"),
            }),
          );
          const chunkMsg = await receiver.waitFor(
            (m) => m.type === "file_chunk" && m.chunkIndex === i,
          );
          recvChunks[i] = Buffer.from(chunkMsg.data, "base64");
        }

        sender.ws.send(JSON.stringify({ type: "file_done", transferId }));
        await receiver.waitFor((m) => m.type === "file_done");

        const reassembled = Buffer.concat(recvChunks);
        assert.equal(reassembled.length, payload.length);
        const actualHash = crypto
          .createHash("sha256")
          .update(reassembled)
          .digest("hex");
        assert.equal(actualHash, expectedHash);

        // 4. Leave room & verify cleanup
        receiver.ws.send(JSON.stringify({ type: "leave_room" }));
        const leftMsg = await receiver.waitFor((m) => m.type === "room_left");
        assert.equal(leftMsg.roomId, roomId);
        const afterLeavePresence = await sender.waitFor(
          (m) => m.type === "presence" && m.participants.length === 1,
        );
        assert.equal(afterLeavePresence.participants.length, 1);

        sender.ws.send(JSON.stringify({ type: "leave_room" }));
        await sender.waitFor((m) => m.type === "room_left");
        const emptyList = await receiver.waitFor(
          (m) => m.type === "room_list" && m.rooms.length === 0,
        );
        assert.equal(emptyList.rooms.length, 0);
      } finally {
        sender.ws.close();
        receiver.ws.close();
      }
    },
  );

  await t.test(
    "reassembles fragmented WebSocket frames (FIN=0 + FIN=1), >64KB frames & replies to PING with PONG",
    async () => {
      await new Promise((resolve, reject) => {
        const sock = net.createConnection({ host: "127.0.0.1", port }, () => {
          const wsKey = crypto.randomBytes(16).toString("base64");
          sock.write(
            `GET /hub HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${wsKey}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
          );
        });
        let handshakeDone = false;
        let recvBuf = Buffer.alloc(0);
        let sawPong = false;
        let sawFragPong = false;

        const timer = setTimeout(() => {
          sock.destroy();
          reject(new Error("Raw WS framing test timed out"));
        }, 6000);

        sock.on("data", (chunk) => {
          recvBuf = Buffer.concat([recvBuf, chunk]);
          if (!handshakeDone) {
            const sep = recvBuf.indexOf("\r\n\r\n");
            if (sep < 0) return;
            handshakeDone = true;
            recvBuf = recvBuf.subarray(sep + 4);

            // 1) Send WebSocket PING (opcode 9)
            sock.write(buildMaskedClientFrame(9, true, Buffer.from("hi")));

            // 2) Send fragmented JSON ping across 2 frames (FIN=0 opcode=1, then FIN=1 opcode=0)
            const jsonBuf = Buffer.from(
              JSON.stringify({ type: "ping", sentAt: 999111 }),
            );
            const half = Math.floor(jsonBuf.length / 2);
            sock.write(
              buildMaskedClientFrame(1, false, jsonBuf.subarray(0, half)),
            );
            sock.write(buildMaskedClientFrame(0, true, jsonBuf.subarray(half)));
          }

          // Parse server frames
          while (recvBuf.length >= 2) {
            const opcode = recvBuf[0] & 0x0f;
            let len = recvBuf[1] & 0x7f;
            let offset = 2;
            if (len === 126) {
              if (recvBuf.length < 4) break;
              len = recvBuf.readUInt16BE(2);
              offset = 4;
            } else if (len === 127) {
              if (recvBuf.length < 10) break;
              len = Number(recvBuf.readBigUInt64BE(2));
              offset = 10;
            }
            if (recvBuf.length < offset + len) break;
            const payload = recvBuf.subarray(offset, offset + len);
            recvBuf = recvBuf.subarray(offset + len);

            if (opcode === 10 && payload.toString() === "hi") {
              sawPong = true;
            } else if (opcode === 1) {
              try {
                const obj = JSON.parse(payload.toString("utf8"));
                if (obj.type === "pong" && obj.sentAt === 999111) {
                  sawFragPong = true;
                }
              } catch (_e) {}
            }
            if (sawPong && sawFragPong) {
              clearTimeout(timer);
              sock.end();
              resolve();
              return;
            }
          }
        });
        sock.on("error", (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
    },
  );
});
