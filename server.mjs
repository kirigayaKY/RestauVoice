import { createServer } from "node:http";
import next from "next";
import { WebSocketServer } from "ws";
import twilio from "twilio";
import { connectRealtimeVoice } from "./src/lib/twilio-realtime.mjs";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function getPublicWebSocketUrl(requestUrl) {
  const configuredUrl = process.env.APP_URL;
  if (!configuredUrl) {
    throw new Error("APP_URL is not configured");
  }

  const base = new URL(configuredUrl);
  if (
    base.protocol !== "https:" ||
    base.pathname !== "/" ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    throw new Error("APP_URL must be an HTTPS origin without a path");
  }

  const publicUrl = new URL(requestUrl, base);
  publicUrl.protocol = "wss:";
  return publicUrl;
}

await app.prepare();
const server = createServer((request, response) => {
  void handle(request, response);
});
const mediaServer = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });

server.on("upgrade", (request, socket, head) => {
  let pathname;
  try {
    pathname = new URL(request.url || "/", "http://localhost").pathname;
  } catch {
    socket.destroy();
    return;
  }

  if (pathname !== "/api/media-stream") {
    return;
  }

  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const signature = request.headers["x-twilio-signature"];
  if (
    process.env.TELEPHONY_PROVIDER !== "twilio" ||
    !authToken ||
    typeof signature !== "string"
  ) {
    socket.destroy();
    return;
  }

  let publicUrl;
  try {
    publicUrl = getPublicWebSocketUrl(request.url || "/api/media-stream");
  } catch (error) {
    console.error("Twilio media stream URL is not configured:", error.message);
    socket.destroy();
    return;
  }

  if (!twilio.validateRequest(authToken, signature, publicUrl.toString(), {})) {
    socket.destroy();
    return;
  }

  mediaServer.handleUpgrade(request, socket, head, (client) => {
    mediaServer.emit("connection", client, request);
  });
});

mediaServer.on("connection", connectRealtimeVoice);

server.listen(port, hostname, () => {
  console.log(`RestauVoice listening on http://${hostname}:${port}`);
});
