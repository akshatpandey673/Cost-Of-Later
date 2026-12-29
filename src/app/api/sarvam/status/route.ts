import { getSarvamStatus } from "@/lib/sarvam/status";
import { json, route } from "@/lib/api";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  return json({ sarvam: getSarvamStatus(), time: new Date().toISOString() });
});
