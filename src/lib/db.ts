import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

function prepareVercelDatabase() {
  if (!process.env.VERCEL) return;
  const dbPath = "/tmp/later.db";
  if (!fs.existsSync(dbPath)) {
    const candidates = [
      path.join(process.cwd(), "prisma", "template.sqlite"),
      path.join(process.cwd(), ".next", "server", "prisma", "template.sqlite"),
      path.join(process.cwd(), "template.sqlite")
    ];
    const source = candidates.find((candidate) => fs.existsSync(candidate));
    if (source) {
      const tmp = `${dbPath}.${process.pid}.${Date.now()}`;
      fs.copyFileSync(source, tmp);
      fs.renameSync(tmp, dbPath);
    }
  }
  process.env.DATABASE_URL = `file:${dbPath}`;
}

prepareVercelDatabase();

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"]
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
