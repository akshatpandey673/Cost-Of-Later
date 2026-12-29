import { getCurrentUser, json, route } from "@/lib/api";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const user = await getCurrentUser();
  const sp = request.nextUrl.searchParams;
  const taskId = sp.get("taskId") ?? undefined;
  const evidence = await prisma.evidence.findMany({
    where: { userId: user.id, ...(taskId ? { taskId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: { task: { select: { id: true, title: true } } }
  });
  return json({ evidence });
});
