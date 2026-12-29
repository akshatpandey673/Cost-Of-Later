import { prisma } from "@/lib/db";
import { z } from "zod";
import type { settingsUpdateSchema } from "@/lib/schemas";

export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;

export type UserSettingsRecord = Awaited<ReturnType<typeof getSettings>>;

export async function getSettings(userId: string) {
  const existing = await prisma.userSettings.findUnique({ where: { userId } });
  if (existing) return existing;
  return prisma.userSettings.upsert({ where: { userId }, create: { userId }, update: {} });
}

export async function updateSettings(userId: string, patch: SettingsUpdateInput) {
  const { name, ...rest } = patch;
  if (name !== undefined) {
    await prisma.user.update({ where: { id: userId }, data: { name } });
  }
  await getSettings(userId);
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) data[key] = value;
  }
  if (Object.keys(data).length === 0) return getSettings(userId);
  return prisma.userSettings.update({ where: { userId }, data });
}
