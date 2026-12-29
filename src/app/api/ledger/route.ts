import { getCurrentUser, json, queryInt, route } from "@/lib/api";
import { badRequest } from "@/lib/errors";
import { getLedger } from "@/lib/economics/ledger";

export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const user = await getCurrentUser();
  const sp = request.nextUrl.searchParams;
  const horizon = queryInt(sp, "horizonDays");
  if (horizon !== undefined && (horizon < 1 || horizon > 60)) {
    throw badRequest("horizonDays must be between 1 and 60.");
  }
  const ledger = await getLedger(user.id, new Date(), horizon !== undefined ? { horizonDays: horizon } : {});
  return json({ ledger });
});
