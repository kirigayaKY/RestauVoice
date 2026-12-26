import { NextResponse } from "next/server";
import twilio from "twilio";
import { prisma } from "@/lib/prisma";
import { nextAllowedReminderTime } from "@/lib/reminder-policy";
import { sendTelegramNotification } from "@/lib/telegram";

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

export async function POST(request: Request) {
  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const signature = request.headers.get("x-twilio-signature");
  if (!authToken || !signature) {
    return NextResponse.json({ error: "Twilio authentication is unavailable" }, { status: 503 });
  }

  let publicUrl: URL;
  try {
    publicUrl = getPublicUrl(request.url);
  } catch {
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

  const reminderId = new URL(request.url).searchParams.get("reminderId");
  const callSid = params.CallSid;
  const callStatus = params.CallStatus?.toUpperCase();
  if (!reminderId || !callSid || !callStatus) {
    return NextResponse.json({ error: "Twilio call status is incomplete" }, { status: 400 });
  }

  const callLog = await prisma.callLog.findFirst({
    where: { providerCallId: callSid, direction: "OUTBOUND" },
  });
  if (!callLog || callLog.endedAt) {
    return new NextResponse(null, { status: 204 });
  }

  const reminder = await prisma.reminder.findUnique({
    where: { id: reminderId },
    include: {
      order: { include: { customer: true } },
      restaurant: { include: { settings: true } },
    },
  });
  if (!reminder || reminder.status !== "CALLING") {
    return new NextResponse(null, { status: 204 });
  }

  const terminalStatuses = new Set(["COMPLETED", "BUSY", "FAILED", "NO-ANSWER", "CANCELED"]);
  const isTerminal = terminalStatuses.has(callStatus);
  await prisma.callLog.update({
    where: { id: callLog.id },
    data: {
      status: callStatus,
      durationSeconds: Number.parseInt(params.CallDuration || "0", 10) || 0,
      endedAt: isTerminal ? new Date() : null,
    },
  });

  if (!isTerminal) {
    return new NextResponse(null, { status: 204 });
  }

  if (callStatus === "COMPLETED") {
    await prisma.reminder.update({
      where: { id: reminder.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
    return new NextResponse(null, { status: 204 });
  }

  const maxAttempts = reminder.restaurant.settings?.reminderMaxAttempts ?? 2;
  if (reminder.attempts >= maxAttempts) {
    await prisma.reminder.update({
      where: { id: reminder.id },
      data: { status: "FAILED" },
    });
    try {
      await sendTelegramNotification(
        reminder.restaurantId,
        "reminder.failed",
        `Le rappel téléphonique pour la commande ${reminder.order.id} n'a pas abouti après ${reminder.attempts} tentative(s).`,
        { reminderId: reminder.id, orderId: reminder.order.id },
      );
    } catch {
      console.error("Could not notify the restaurant about a failed reminder:", reminder.id);
    }
    return new NextResponse(null, { status: 204 });
  }

  const settings = reminder.restaurant.settings;
  const scheduledAt = nextAllowedReminderTime(
    new Date(Date.now() + 15 * 60_000),
    reminder.restaurant.timezone,
    settings?.reminderAllowedStartHour ?? 8,
    settings?.reminderAllowedEndHour ?? 20,
  );
  await prisma.reminder.update({
    where: { id: reminder.id },
    data: { status: "SCHEDULED", scheduledAt },
  });
  return new NextResponse(null, { status: 204 });
}
