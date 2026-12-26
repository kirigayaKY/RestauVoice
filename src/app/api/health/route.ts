import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({
      status: "ok",
      service: "RestauVoice",
      databaseConfigured: true,
    });
  } catch (error) {
    console.error(
      "Health check database query failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    return NextResponse.json(
      {
        status: "unavailable",
        service: "RestauVoice",
        databaseConfigured: Boolean(process.env.DATABASE_URL),
      },
      { status: 503 },
    );
  }
}
