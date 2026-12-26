import { config } from "dotenv";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "../src/generated/prisma/client";

config({ path: ".env.local" });
config({ path: ".env" });

type MenuSeedItem = {
  name: string;
  category?: string;
  description?: string;
  price: number;
};

function readMenu(): MenuSeedItem[] {
  const raw = process.env.RESTAURANT_MENU_JSON;
  if (!raw) {
    return [];
  }

  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error("RESTAURANT_MENU_JSON must be a JSON array");
  }

  return parsed.map((item, index) => {
    if (
      typeof item !== "object" ||
      item === null ||
      !("name" in item) ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      !("price" in item) ||
      typeof item.price !== "number" ||
      !Number.isInteger(item.price) ||
      item.price < 0
    ) {
      throw new Error(`Menu entry ${index + 1} needs a name and a non-negative integer price`);
    }

    return {
      name: item.name.trim(),
      category:
        "category" in item && typeof item.category === "string"
          ? item.category.trim()
          : undefined,
      description:
        "description" in item && typeof item.description === "string"
          ? item.description.trim()
          : undefined,
      price: item.price,
    };
  });
}

const connectionString = process.env.DATABASE_URL;
const name = process.env.RESTAURANT_NAME?.trim();
const phone = process.env.RESTAURANT_PHONE?.trim() || process.env.TELEPHONY_PHONE_NUMBER?.trim();
if (!connectionString || !name || !phone) {
  throw new Error(
    "Set DATABASE_URL, RESTAURANT_NAME, and RESTAURANT_PHONE (or TELEPHONY_PHONE_NUMBER) before seeding",
  );
}

const slug =
  process.env.RESTAURANT_SLUG?.trim() ||
  name
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
if (!slug) {
  throw new Error("RESTAURANT_SLUG could not be generated from RESTAURANT_NAME");
}

const adapter = new PrismaNeon({ connectionString });
const prisma = new PrismaClient({ adapter });

try {
  const restaurant = await prisma.restaurant.upsert({
    where: { slug },
    create: {
      name,
      slug,
      phone,
      timezone: process.env.RESTAURANT_TIMEZONE || "Africa/Abidjan",
      settings: {
        create: {
          currency: process.env.RESTAURANT_CURRENCY || "XOF",
          voice: process.env.OPENAI_REALTIME_VOICE || "verse",
        },
      },
    },
    update: {
      name,
      phone,
      timezone: process.env.RESTAURANT_TIMEZONE || "Africa/Abidjan",
      settings: {
        upsert: {
          create: {
            currency: process.env.RESTAURANT_CURRENCY || "XOF",
            voice: process.env.OPENAI_REALTIME_VOICE || "verse",
          },
          update: {
            currency: process.env.RESTAURANT_CURRENCY || "XOF",
            voice: process.env.OPENAI_REALTIME_VOICE || "verse",
          },
        },
      },
    },
  });

  const menuItems = readMenu();
  if (menuItems.length > 0) {
    const menu =
      (await prisma.menu.findFirst({ where: { restaurantId: restaurant.id, name: "Menu principal" } })) ??
      (await prisma.menu.create({
        data: { restaurantId: restaurant.id, name: "Menu principal" },
      }));

    for (const item of menuItems) {
      const existing = await prisma.menuItem.findFirst({
        where: { menuId: menu.id, name: item.name },
      });
      if (existing) {
        await prisma.menuItem.update({
          where: { id: existing.id },
          data: {
            category: item.category ?? null,
            description: item.description ?? null,
            price: item.price,
            available: true,
          },
        });
      } else {
        await prisma.menuItem.create({
          data: { menuId: menu.id, ...item },
        });
      }
    }
  }

  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) {
    console.warn("Telegram alerts are not ready: configure TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.");
  }
  console.log(`Restaurant configured: ${restaurant.slug}; menu items loaded: ${menuItems.length}`);
} finally {
  await prisma.$disconnect();
}
