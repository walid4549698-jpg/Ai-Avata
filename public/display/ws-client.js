// public/display/ws-client.js
// เชื่อมต่อ WebSocket ไปเซิร์ฟเวอร์ พร้อมต่อใหม่อัตโนมัติ 1 -> 2 -> 4 -> ... สูงสุด 10 วินาที

let ws = null;
let url = "";
let reconnectDelay = 1000;
const MAX_DELAY = 10000;
let handlers = {};
let manualClose = false;
let reconnectTimer = null;

export function connect(wsUrl, cb) {
  url = wsUrl;
  handlers = cb || {};
  manualClose = false;
  reconnectDelay = 1000;
  open();
}

function open() {
  try {
    ws = new WebSocket(url);
  } catch (e) {
    scheduleReconnect();
    return;
  }
  ws.binaryType = "arraybuffer";

  ws.onopen = () => {
    reconnectDelay = 1000;
    handlers.onOpen && handlers.onOpen();
  };

  ws.onmessage = (event) => {
    if (typeof event.data !== "string") return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch (e) {
      return;
    }
    handlers.onMessage && handlers.onMessage(msg);
  };

  ws.onclose = () => {
    handlers.onClose && handlers.onClose();
    if (!manualClose) scheduleReconnect();
  };

  ws.onerror = () => {
    // onclose จะถูกเรียกตามมาเสมอ ปล่อยให้ onclose จัดการต่อใหม่
  };
}

function scheduleReconnect() {
  handlers.onReconnecting && handlers.onReconnecting(reconnectDelay);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    open();
  }, reconnectDelay);
  reconnectDelay = Math.min(reconnectDelay * 2, MAX_DELAY);
}

export function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(obj));
    } catch (e) {
      /* เชื่อมต่อหลุดระหว่างส่ง ไม่ต้องทำอะไรเพิ่ม */
    }
  }
}

export function sendBinary(blob) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  blob.arrayBuffer().then((buf) => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(buf);
      } catch (e) {
        /* ไม่ต้องทำอะไร */
      }
    }
  });
}

export function close() {
  manualClose = true;
  clearTimeout(reconnectTimer);
  if (ws) ws.close();
}

export function isOpen() {
  return !!ws && ws.readyState === WebSocket.OPEN;
}
