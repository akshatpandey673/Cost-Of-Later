import { prisma } from "@/lib/db";
import { json, route } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return json({ ok: true, database: "ok", time: new Date().toISOString() });
  } catch (error) {
    return json({ ok: false, database: "error", error: error instanceof Error ? error.message : "unknown", time: new Date().toISOString() }, 500);
  }
});
