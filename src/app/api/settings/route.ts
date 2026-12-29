import { getCurrentUser, json, parseBody, readJson, route } from "@/lib/api";
import { settingsUpdateSchema } from "@/lib/schemas";
import { getSettings, updateSettings } from "@/lib/settings";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await getCurrentUser();
  const settings = await getSettings(user.id);
  return json({ user, settings });
});

export const PATCH = route(async (request) => {
  const user = await getCurrentUser();
  const body = parseBody(settingsUpdateSchema, await readJson(request));
  await updateSettings(user.id, body);
  const [settings, freshUser] = await Promise.all([
    getSettings(user.id),
    prisma.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, name: true } })
  ]);
  return json({ user: freshUser ?? user, settings });
});
