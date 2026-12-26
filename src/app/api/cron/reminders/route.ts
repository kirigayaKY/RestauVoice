import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import twilio from "twilio";
import { prisma } from "@/lib/prisma";
import { nextAllowedReminderTime } from "@/lib/reminder-policy";
import { sendTelegramNotification } from "@/lib/telegram";

function isAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const authorization = request.headers.get("authorization");
  if (!secret || !authorization?.startsWith("Bearer ")) {
    return false;
  }

  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(secret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function getStatusCallbackUrl(reminderId: string) {
  const appUrl = process.env.APP_URL;
  if (!appUrl) {
    throw new Error("APP_URL is not configured");
  }
  const base = new URL(appUrl);
  if (
    base.protocol !== "https:" ||
    base.pathname !== "/" ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    throw new Error("APP_URL must be an HTTPS origin without credentials or a path");
  }
  const url = new URL("/api/twilio/reminder-status", base);
  url.searchParams.set("reminderId", reminderId);
  return url.toString();
}

function createReminderTwiML(restaurantName: string, orderTime: Date, timeZone: string) {
  const localTime = new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone,
  }).format(orderTime);
  const response = new twilio.twiml.VoiceResponse();
  response.say(
    { language: "fr-FR" },
    `Bonjour. Ceci est un rappel demandé pour votre commande au restaurant ${restaurantName}, prévue le ${localTime}. Pour toute modification, veuillez rappeler le restaurant. Au revoir.`,
  );
  response.hangup();
  return response.toString();
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const accountSid = process.env.TELEPHONY_ACCOUNT_SID;
  const authToken = process.env.TELEPHONY_AUTH_TOKEN;
  const fromNumber = process.env.TELEPHONY_PHONE_NUMBER;
  if (process.env.TELEPHONY_PROVIDER !== "twilio" || !accountSid || !authToken || !fromNumber) {
    return NextResponse.json({ error: "Twilio outbound calling is not configured" }, { status: 503 });
  }

  const dueReminders = await prisma.reminder.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: new Date() } },
    include: {
      order: { include: { customer: true } },
      restaurant: { include: { settings: true } },
    },
    orderBy: { scheduledAt: "asc" },
    take: 50,
  });

  const client = twilio(accountSid, authToken);
  let started = 0;
  let deferred = 0;
  let failed = 0;
  for (const reminder of dueReminders) {
    const settings = reminder.restaurant.settings;
    if (
      reminder.order.customer.optOutCalls ||
      settings?.outgoingCallsEnabled === false ||
      reminder.order.status === "CANCELLED" ||
      reminder.order.status === "NEW"
    ) {
      await prisma.reminder.updateMany({
        where: { id: reminder.id, status: "SCHEDULED" },
        data: { status: "CANCELLED" },
      });
      continue;
    }

    const startHour = settings?.reminderAllowedStartHour ?? 8;
    const endHour = settings?.reminderAllowedEndHour ?? 20;
    const now = new Date();
    const allowedTime = nextAllowedReminderTime(
      now,
      reminder.restaurant.timezone,
      startHour,
      endHour,
    );
    if (allowedTime.getTime() > now.getTime()) {
      await prisma.reminder.updateMany({
        where: { id: reminder.id, status: "SCHEDULED" },
        data: { scheduledAt: allowedTime },
      });
      deferred += 1;
      continue;
    }

    const claim = await prisma.reminder.updateMany({
      where: { id: reminder.id, status: "SCHEDULED", scheduledAt: { lte: now } },
      data: {
        status: "CALLING",
        attempts: { increment: 1 },
        lastAttemptAt: now,
      },
    });
    if (claim.count !== 1) {
      continue;
    }

    try {
      const call = await client.calls.create({
        to: reminder.order.customer.phone,
        from: fromNumber,
        twiml: createReminderTwiML(
          reminder.restaurant.name,
          reminder.order.requestedFor ?? reminder.order.createdAt,
          reminder.restaurant.timezone,
        ),
        statusCallback: getStatusCallbackUrl(reminder.id),
        statusCallbackMethod: "POST",
        statusCallbackEvent: ["completed"],
      });

      await prisma.callLog.create({
        data: {
          restaurantId: reminder.restaurantId,
          customerId: reminder.order.customerId,
          direction: "OUTBOUND",
          fromNumber,
          toNumber: reminder.order.customer.phone,
          providerCallId: call.sid,
          status: call.status.toUpperCase(),
        },
      });
      started += 1;
    } catch {
      await prisma.reminder.update({
        where: { id: reminder.id },
        data: { status: "FAILED" },
      });
      failed += 1;
      try {
        await sendTelegramNotification(
          reminder.restaurantId,
          "reminder.failed",
          `Échec du lancement du rappel pour la commande ${reminder.order.id} de ${reminder.order.customer.name}.`,
          { reminderId: reminder.id, orderId: reminder.order.id },
        );
      } catch {
        console.error("Could not notify the restaurant about a failed reminder:", reminder.id);
      }
    }
  }

  return NextResponse.json({
    processed: dueReminders.length,
    callsStarted: started,
    deferred,
    failed,
  });
}
