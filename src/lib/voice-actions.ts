import { prisma } from "./prisma";
import { sendTelegramNotification } from "./telegram";

type JsonRecord = Record<string, unknown>;

export class VoiceActionError extends Error {}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, maximum = 120) {
  if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > maximum) {
    throw new VoiceActionError(`${label} is missing or invalid`);
  }
  return value.trim();
}

function parseFutureDate(value: unknown, label: string) {
  if (typeof value !== "string") {
    throw new VoiceActionError(`${label} must include a date and time`);
  }

  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    throw new VoiceActionError(`${label} must be a valid future date and time`);
  }
  return date;
}

function normalizePhone(value: string) {
  const normalized = value.replace(/[^\d+]/g, "");
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new VoiceActionError("The caller phone number is unavailable or invalid");
  }
  return normalized;
}

function normalizeName(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("fr")
    .trim();
}

async function getRestaurant(restaurantId: string) {
  const restaurant = await prisma.restaurant.findFirst({
    where: { id: restaurantId, active: true },
    include: { settings: true },
  });
  if (!restaurant) {
    throw new VoiceActionError("This restaurant is not configured or is inactive");
  }
  return restaurant;
}

export async function getVoiceContext(restaurantId: string) {
  const restaurant = await getRestaurant(restaurantId);
  const menus = await prisma.menu.findMany({
    where: { restaurantId, active: true },
    include: { items: { where: { available: true }, orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      phone: restaurant.phone,
      address: restaurant.address,
      timezone: restaurant.timezone,
      currency: restaurant.settings?.currency ?? "XOF",
      assistantName: restaurant.settings?.assistantName ?? "Assistant RestauVoice",
      voice: restaurant.settings?.voice ?? process.env.OPENAI_REALTIME_VOICE ?? "verse",
      openingHours: restaurant.settings?.openingHours ?? null,
    },
    menu: menus.flatMap((menu) =>
      menu.items.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        description: item.description,
        price: item.price,
        currency: restaurant.settings?.currency ?? "XOF",
      })),
    ),
  };
}

async function listMenu(restaurantId: string) {
  const context = await getVoiceContext(restaurantId);
  if (context.menu.length === 0) {
    return { ok: false, message: "The restaurant menu is not configured yet." };
  }
  return { ok: true, restaurant: context.restaurant.name, items: context.menu };
}

async function createOrder(
  restaurantId: string,
  callerPhone: string | undefined,
  args: JsonRecord,
  callSid?: string,
) {
  if (args.confirmedByCaller !== true) {
    throw new VoiceActionError("The caller must confirm the complete order before it can be saved");
  }

  const phone = normalizePhone(callerPhone ?? "");
  const customerName = requiredText(args.customerName, "Customer name");
  if (!Array.isArray(args.items) || args.items.length === 0 || args.items.length > 30) {
    throw new VoiceActionError("Order items are missing or invalid");
  }

  const orderLines = args.items.map((line) => {
    if (!isRecord(line)) {
      throw new VoiceActionError("An order line is invalid");
    }

    const name = requiredText(line.name, "Menu item name");
    const quantity = Number(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new VoiceActionError(`Quantity for ${name} must be between 1 and 20`);
    }
    return {
      name,
      normalizedName: normalizeName(name),
      quantity,
      options: typeof line.options === "string" ? line.options.trim().slice(0, 250) : null,
    };
  });

  const requestedFor =
    args.requestedFor === undefined || args.requestedFor === null
      ? null
      : parseFutureDate(args.requestedFor, "Requested order time");
  const mode = args.mode === "delivery" ? "DELIVERY" : args.mode === "pickup" ? "PICKUP" : null;
  if (!mode) {
    throw new VoiceActionError("Order mode must be pickup or delivery");
  }
  const deliveryAddress =
    mode === "DELIVERY" ? requiredText(args.deliveryAddress, "Delivery address", 300) : null;

  const menus = await prisma.menu.findMany({
    where: { restaurantId, active: true },
    include: { items: { where: { available: true } } },
  });
  const availableItems = menus.flatMap((menu) => menu.items);
  const resolvedLines = orderLines.map((line) => {
    const menuItem = availableItems.find(
      (item) => normalizeName(item.name) === line.normalizedName,
    );
    if (!menuItem) {
      throw new VoiceActionError(`${line.name} is not available on the current menu`);
    }
    return { ...line, menuItem };
  });

  const restaurant = await getRestaurant(restaurantId);
  const settings = restaurant.settings;
  const total = resolvedLines.reduce(
    (sum, line) => sum + line.menuItem.price * line.quantity,
    0,
  );
  const reminderConsent = args.reminderConsent === true;

  const { order, reminderScheduled } = await prisma.$transaction(async (transaction) => {
    const customer = await transaction.customer.upsert({
      where: { restaurantId_phone: { restaurantId, phone } },
      create: { restaurantId, name: customerName, phone },
      update: { name: customerName },
    });
    if (callSid) {
      await transaction.callLog.updateMany({
        where: { providerCallId: callSid },
        data: { customerId: customer.id },
      });
    }

    const createdOrder = await transaction.order.create({
      data: {
        restaurantId,
        customerId: customer.id,
        status: "NEW",
        recoveryMode: mode,
        deliveryAddress,
        requestedFor,
        estimatedAmount: total,
        items: {
          create: resolvedLines.map((line) => ({
            menuItemId: line.menuItem.id,
            quantity: line.quantity,
            unitPrice: line.menuItem.price,
            options: line.options,
          })),
        },
      },
      include: { customer: true, items: { include: { menuItem: true } } },
    });

    const shouldScheduleReminder =
      requestedFor !== null &&
      reminderConsent &&
      !customer.optOutCalls &&
      settings?.outgoingCallsEnabled !== false;
    if (requestedFor && shouldScheduleReminder) {
      const leadMinutes = settings?.reminderLeadMinutes ?? 60;
      const target = new Date(requestedFor.getTime() - leadMinutes * 60_000);
      const scheduledAt = target.getTime() > Date.now() ? target : new Date();
      await transaction.reminder.create({
        data: { restaurantId, orderId: createdOrder.id, scheduledAt },
      });
    }

    return { order: createdOrder, reminderScheduled: shouldScheduleReminder };
  });

  let notificationSent = true;
  try {
    const itemText = resolvedLines
      .map((line) => `${line.quantity} × ${line.menuItem.name}`)
      .join("\n");
    await sendTelegramNotification(
      restaurantId,
      "order.created",
      `Nouvelle commande (${mode === "DELIVERY" ? "livraison" : "à emporter"})\n` +
        `Client : ${customerName}\nTéléphone : ${phone}\n${itemText}\nTotal : ${total}`,
      {
        orderId: order.id,
        customerName,
        phone,
        total,
        mode,
      },
    );
  } catch {
    notificationSent = false;
    console.error("Order saved but Telegram notification failed:", order.id);
  }

  return {
    ok: true,
    orderId: order.id,
    estimatedAmount: total,
    status: order.status,
    notificationSent,
    reminderScheduled,
    callerMessage: notificationSent
      ? "The order has been recorded as pending restaurant confirmation."
      : "The order is recorded, but the restaurant notification failed. Ask the caller to contact the restaurant directly.",
  };
}

async function createReservation(
  restaurantId: string,
  callerPhone: string | undefined,
  args: JsonRecord,
  callSid?: string,
) {
  if (args.confirmedByCaller !== true) {
    throw new VoiceActionError("The caller must confirm the reservation details before it can be saved");
  }

  const phone = normalizePhone(callerPhone ?? "");
  const customerName = requiredText(args.customerName, "Customer name");
  const partySize = Number(args.partySize);
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 30) {
    throw new VoiceActionError("Party size must be between 1 and 30");
  }
  const reservedAt = parseFutureDate(args.reservedAt, "Reservation time");
  const preferences =
    typeof args.preferences === "string" ? args.preferences.trim().slice(0, 500) : null;
  const restaurant = await getRestaurant(restaurantId);

  const reservation = await prisma.$transaction(async (transaction) => {
    const customer = await transaction.customer.upsert({
      where: { restaurantId_phone: { restaurantId, phone } },
      create: { restaurantId, name: customerName, phone },
      update: { name: customerName },
    });
    if (callSid) {
      await transaction.callLog.updateMany({
        where: { providerCallId: callSid },
        data: { customerId: customer.id },
      });
    }
    return transaction.reservation.create({
      data: {
        restaurantId,
        customerId: customer.id,
        partySize,
        reservedAt,
        preferences,
        status: "NEW",
      },
    });
  });

  let notificationSent = true;
  try {
    await sendTelegramNotification(
      restaurantId,
      "reservation.created",
      `Demande de réservation à confirmer\n` +
        `Restaurant : ${restaurant.name}\nClient : ${customerName}\nTéléphone : ${phone}\n` +
        `Personnes : ${partySize}\nDate : ${reservedAt.toISOString()}` +
        (preferences ? `\nPréférences : ${preferences}` : ""),
      { reservationId: reservation.id, customerName, phone, partySize },
    );
  } catch {
    notificationSent = false;
    console.error("Reservation saved but Telegram notification failed:", reservation.id);
  }

  return {
    ok: true,
    reservationId: reservation.id,
    status: reservation.status,
    notificationSent,
    callerMessage: notificationSent
      ? "The reservation request has been sent to the restaurant for confirmation."
      : "The reservation request is saved, but the restaurant was not notified. Ask the caller to contact the restaurant directly.",
  };
}

export async function executeVoiceAction(
  action: unknown,
  restaurantId: string,
  callerPhone: string | undefined,
  rawArguments: unknown,
  callSid?: string,
) {
  if (!isRecord(rawArguments)) {
    throw new VoiceActionError("Tool arguments are invalid");
  }

  if (action === "get_menu") {
    return listMenu(restaurantId);
  }
  if (action === "create_order") {
    return createOrder(restaurantId, callerPhone, rawArguments, callSid);
  }
  if (action === "create_reservation") {
    return createReservation(restaurantId, callerPhone, rawArguments, callSid);
  }
  throw new VoiceActionError("Unsupported voice action");
}
