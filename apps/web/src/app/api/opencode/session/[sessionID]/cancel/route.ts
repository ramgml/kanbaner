import { handleOpenCodeSessionCancel } from "../../../../../../server/opencode-http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface CancelRouteContext {
  readonly params: Promise<{ readonly sessionID: string }>;
}

export async function POST(request: Request, context: CancelRouteContext): Promise<Response> {
  const { sessionID } = await context.params;
  return handleOpenCodeSessionCancel(sessionID, request);
}
