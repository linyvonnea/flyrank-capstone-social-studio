const { Duplex } = require("node:stream");
const { IncomingMessage, ServerResponse } = require("node:http");

// Exercise Express without binding a port, including its JSON middleware.
function request(app, method, url, body, { raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); },
    });
    const text = body === undefined ? undefined : raw ? body : JSON.stringify(body);
    const headers = text === undefined ? {} : {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(text)),
    };
    const req = new IncomingMessage(socket);
    Object.assign(req, { method, url, headers, complete: true, httpVersion: "1.1", httpVersionMajor: 1, httpVersionMinor: 1 });
    if (text !== undefined) req.push(text);
    req.push(null);
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    socket.on("drain", () => res.emit("drain"));
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Request timed out: ${method} ${url}`));
    }, 5000);
    res.on("error", (error) => { clearTimeout(timer); socket.destroy(); reject(error); });
    res.on("finish", () => {
      clearTimeout(timer);
      try {
        const rawResponse = Buffer.concat(chunks);
        const payload = rawResponse.subarray(rawResponse.indexOf("\r\n\r\n") + 4);
        const isJson = String(res.getHeader("content-type")).includes("application/json");
        resolve({ status: res.statusCode, headers: res.getHeaders(), body: isJson ? JSON.parse(payload.toString()) : payload.toString() });
      } catch (error) { reject(error); }
      setImmediate(() => socket.destroy());
    });
    app.handle(req, res);
  });
}

module.exports = { request };
