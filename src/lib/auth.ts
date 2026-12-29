import { prisma } from "@/lib/db";

/**
 * LATER is single-user and local-first. Every record still carries a userId so
 * multi-user support can be added without a schema rewrite.
 */
export const DEFAULT_USER_EMAIL = "local@later.app";

export interface CurrentUser {
  id: string;
  email: string | null;
  name: string;
}

export async function ensureDefaultUser(): Promise<CurrentUser> {
  const name = process.env.LATER_USER_NAME?.trim() || "Local User";
  const user = await prisma.user.upsert({
    where: { email: DEFAULT_USER_EMAIL },
    update: {},
    create: {
      email: DEFAULT_USER_EMAIL,
      name,
      isLocal: true,
      settings: {
        create: {}
      }
    },
    select: { id: true, email: true, name: true }
  });
  // Make sure settings exist even for databases created by an older seed.
  await prisma.userSettings.upsert({
    where: { userId: user.id },
    update: {},
    create: { userId: user.id }
  });
  return user;
}
