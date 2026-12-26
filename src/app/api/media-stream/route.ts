import { upgradeWebSocket } from "@vercel/functions";
import { NextResponse } from "next/server";
import twilio from "twilio";
import { connectRealtimeVoice } from "@/lib/twilio-realtime.mjs";

export const maxDuration = 300;

function getPublicWebSocketUrl(requestUrl: string) {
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

export async function GET(request: Request) {
  if (process.env.TELEPHONY_PROVIDER !== "twilio") {
    return NextResponse.json({ error: "Twilio is not configured" }, { status: 503 });
  }

  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const signature = request.headers.get("x-twilio-signature");
  if (!authToken) {
    return NextResponse.json(
      { error: "Twilio webhook authentication is unavailable" },
      { status: 503 },
    );
  }
  if (!signature) {
    return NextResponse.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }

  let publicUrl: URL;
  try {
    publicUrl = getPublicWebSocketUrl(request.url);
  } catch (error) {
    console.error(
      "Twilio media stream URL is not configured:",
      error instanceof Error ? error.message : "unknown error",
    );
    return NextResponse.json(
      { error: "Public HTTPS URL is not configured" },
      { status: 503 },
    );
  }

  if (!twilio.validateRequest(authToken, signature, publicUrl.toString(), {})) {
    return NextResponse.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }

  return upgradeWebSocket((socket) => {
    connectRealtimeVoice(socket);
  }, { maxPayload: 1_000_000 });
}
