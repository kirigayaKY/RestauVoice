import type { Prisma } from "../generated/prisma/client";
import { prisma } from "./prisma";

export async function sendTelegramNotification(
  restaurantId: string,
  eventType: string,
  message: string,
  payload: Record<string, string | number | boolean | null>,
) {
  const connection = await prisma.telegramConnection.findUnique({
    where: { restaurantId },
    select: { botToken: true, chatId: true, active: true },
  });
  const botToken = connection?.active ? connection.botToken : process.env.TELEGRAM_BOT_TOKEN;
  const chatId = connection?.active ? connection.chatId : process.env.TELEGRAM_CHAT_ID;

  if (!botToken || !chatId) {
    throw new Error("Telegram connection is not configured for this restaurant");
  }

  const notification = await prisma.notification.create({
    data: {
      restaurantId,
      channel: "telegram",
      eventType,
      payload: payload as Prisma.InputJsonValue,
    },
  });

  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Telegram returned HTTP ${response.status}`);
    }

    const result: unknown = await response.json();
    if (
      typeof result !== "object" ||
      result === null ||
      !("ok" in result) ||
      result.ok !== true
    ) {
      throw new Error("Telegram rejected the notification");
    }

    await prisma.notification.update({
      where: { id: notification.id },
      data: { delivered: true },
    });
  } catch {
    await prisma.notification.update({
      where: { id: notification.id },
      data: { error: "Telegram delivery failed" },
    });
    throw new Error("Telegram notification delivery failed");
  }

  return notification.id;
}
