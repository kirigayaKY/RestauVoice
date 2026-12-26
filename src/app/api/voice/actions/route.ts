import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  executeVoiceAction,
  getVoiceContext,
  VoiceActionError,
} from "@/lib/voice-actions";

type VoiceActionRequest = {
  action?: unknown;
  restaurantId?: unknown;
  callerPhone?: unknown;
  callSid?: unknown;
  arguments?: unknown;
};

function isAuthorized(request: Request) {
  const secret = process.env.AUTH_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: VoiceActionRequest;
  try {
    body = (await request.json()) as VoiceActionRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (
    typeof body.restaurantId !== "string" ||
    body.restaurantId.length === 0 ||
    (body.callerPhone !== undefined && typeof body.callerPhone !== "string") ||
    (body.callSid !== undefined && typeof body.callSid !== "string")
  ) {
    return NextResponse.json({ error: "Invalid voice action context" }, { status: 400 });
  }

  try {
    if (body.action === "get_context") {
      return NextResponse.json(await getVoiceContext(body.restaurantId));
    }

    if (body.action === "finish_call") {
      if (typeof body.callSid !== "string" || body.callSid.length === 0) {
        return NextResponse.json({ error: "Call ID is required" }, { status: 400 });
      }

      await prisma.callLog.updateMany({
        where: { providerCallId: body.callSid, status: "IN_PROGRESS" },
        data: { status: "COMPLETED", endedAt: new Date() },
      });
      return NextResponse.json({ ok: true });
    }

    const result = await executeVoiceAction(
      body.action,
      body.restaurantId,
      body.callerPhone,
      body.arguments,
      body.callSid,
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof VoiceActionError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 200 });
    }

    console.error("Voice action failed:", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Voice action failed; please retry" }, { status: 500 });
  }
}
