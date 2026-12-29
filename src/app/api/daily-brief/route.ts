import { getCurrentUser, json, parseBody, queryBool, queryInt, readJson, route } from "@/lib/api";
import { dailyBriefRequestSchema } from "@/lib/schemas";
import { generateDailyBrief } from "@/lib/brief/service";

export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const user = await getCurrentUser();
  const sp = request.nextUrl.searchParams;
  const raw: Record<string, unknown> = {};
  const available = queryInt(sp, "availableMinutes");
  if (available !== undefined) raw.availableMinutes = available;
  const energy = sp.get("energy");
  if (energy) raw.energy = energy;
  const mode = sp.get("mode");
  if (mode) raw.mode = mode;
  const date = sp.get("date");
  if (date) raw.date = date;
  const includeNarration = queryBool(sp, "includeNarration");
  if (includeNarration !== undefined) raw.includeNarration = includeNarration;
  const input = dailyBriefRequestSchema.parse(raw);
  const brief = await generateDailyBrief(user.id, input);
  return json({ brief });
});

export const POST = route(async (request) => {
  const user = await getCurrentUser();
  const input = parseBody(dailyBriefRequestSchema, await readJson(request));
  const brief = await generateDailyBrief(user.id, input);
  return json({ brief });
});
