import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import twilio from "twilio";
import { connectRealtimeVoice } from "../src/lib/twilio-realtime.mjs";

const server = createServer();
const mediaServer = new WebSocketServer({ server, maxPayload: 1_000_000 });

mediaServer.on("connection", (socket, request) => {
  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const signature = request.headers["x-twilio-signature"];
  const configuredUrl = process.env.APP_URL;

  if (
    process.env.TELEPHONY_PROVIDER !== "twilio" ||
    !authToken ||
    typeof signature !== "string" ||
    !configuredUrl
  ) {
    socket.close(1008, "Twilio media stream is not configured");
    return;
  }

  let publicUrl: URL;
  try {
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

    publicUrl = new URL(request.url || "/api/media-stream", base);
    publicUrl.protocol = "wss:";
  } catch (error) {
    console.error("Twilio media stream URL is not configured:", error);
    socket.close(1008, "Public HTTPS URL is not configured");
    return;
  }

  if (!twilio.validateRequest(authToken, signature, publicUrl.toString(), {})) {
    socket.close(1008, "Invalid Twilio signature");
    return;
  }

  connectRealtimeVoice(socket);
});

export default server;
export const config = { maxDuration: 300 };
