import { NextResponse } from "next/server";
import twilio from "twilio";
import { prisma } from "@/lib/prisma";

function getPublicUrl(requestUrl: string) {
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

  const request = new URL(requestUrl);
  return new URL(`${request.pathname}${request.search}`, base);
}

function sayAndHangUp(message: string) {
  const response = new twilio.twiml.VoiceResponse();
  response.say({ language: "fr-FR" }, message);
  response.hangup();
  return new NextResponse(response.toString(), {
    headers: { "Content-Type": "text/xml; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  if (process.env.TELEPHONY_PROVIDER !== "twilio") {
    return NextResponse.json({ error: "Twilio is not configured" }, { status: 503 });
  }

  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const signature = request.headers.get("x-twilio-signature");
  if (!authToken) {
    return NextResponse.json({ error: "Twilio webhook authentication is unavailable" }, { status: 503 });
  }
  if (!signature) {
    return NextResponse.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }

  let publicUrl: URL;
  try {
    publicUrl = getPublicUrl(request.url);
  } catch (error) {
    console.error(
      "Twilio webhook URL is not configured:",
      error instanceof Error ? error.name : "unknown error",
    );
    return NextResponse.json({ error: "Public HTTPS URL is not configured" }, { status: 503 });
  }

  const formData = await request.formData();
  const params: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string") {
      params[key] = value;
    }
  }

  if (!twilio.validateRequest(authToken, signature, publicUrl.toString(), params)) {
    return NextResponse.json({ error: "Invalid Twilio signature" }, { status: 403 });
  }

  if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_REALTIME_MODEL) {
    return NextResponse.json({ error: "OpenAI Realtime is not configured" }, { status: 503 });
  }

  const callSid = params.CallSid;
  const fromNumber = params.From;
  const toNumber = params.To;
  if (!callSid || !fromNumber || !toNumber) {
    return NextResponse.json({ error: "Twilio call details are incomplete" }, { status: 400 });
  }

  const restaurant = await prisma.restaurant.findFirst({
    where: { active: true, phone: toNumber },
    include: { settings: true },
  });
  if (!restaurant) {
    return sayAndHangUp(
      "Ce restaurant n'est pas encore configuré. Veuillez rappeler plus tard.",
    );
  }
  if (restaurant.settings?.incomingCallsEnabled === false) {
    return sayAndHangUp("Le restaurant ne peut pas prendre votre appel pour le moment.");
  }

  const existingCall = await prisma.callLog.findFirst({
    where: { providerCallId: callSid },
    select: { id: true },
  });
  if (!existingCall) {
    await prisma.callLog.create({
      data: {
        restaurantId: restaurant.id,
        direction: "INBOUND",
        fromNumber,
        toNumber,
        providerCallId: callSid,
        status: "IN_PROGRESS",
      },
    });
  }

  const streamUrl = getPublicUrl("/api/media-stream");
  streamUrl.protocol = "wss:";
  const response = new twilio.twiml.VoiceResponse();
  const connect = response.connect();
  const stream = connect.stream({ url: streamUrl.toString() });
  stream.parameter({ name: "restaurantId", value: restaurant.id });
  stream.parameter({ name: "callerPhone", value: fromNumber });
  stream.parameter({ name: "callSid", value: callSid });

  return new NextResponse(response.toString(), {
    headers: { "Content-Type": "text/xml; charset=utf-8" },
  });
}
