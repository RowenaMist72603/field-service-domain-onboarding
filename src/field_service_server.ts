import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { InfraiClient, InfraiError } from "./infrai_client.ts";
import {
  applyVerificationEvent,
  onboardingRequestSchema,
  onboardCustomerDomain,
  verifyWebhookSignature,
  type WorkOrderState,
} from "./work_order_onboarding.ts";

const apiKey = process.env.INFRAI_API_KEY;
if (!apiKey) throw new Error("Set INFRAI_API_KEY before starting the service");

const infrai = new InfraiClient(apiKey);
const workOrders = new Map<string, WorkOrderState>();
const secrets = new Map<string, string>();

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "POST" && request.url === "/customer-domains") {
      const parsed = onboardingRequestSchema.safeParse(JSON.parse(await readBody(request)));
      if (!parsed.success) return json(response, 400, { error: parsed.error.flatten() });
      const result = await onboardCustomerDomain(parsed.data, infrai);
      workOrders.set(result.state.domain, result.state);
      secrets.set(result.state.domain, parsed.data.webhookSecret);
      return json(response, 202, result);
    }

    if (request.method === "POST" && request.url === "/webhooks/infrai") {
      const rawBody = await readBody(request);
      const signature = request.headers["x-infrai-signature"];
      const candidate = JSON.parse(rawBody) as { data?: { domain?: string } };
      const domain = candidate.data?.domain;
      const state = domain ? workOrders.get(domain) : undefined;
      const secret = domain ? secrets.get(domain) : undefined;
      if (!state || !secret || typeof signature !== "string") {
        return json(response, 400, { error: "Unrecognized verification event" });
      }
      if (!verifyWebhookSignature(rawBody, signature, secret)) {
        return json(response, 401, { error: "Invalid signature" });
      }
      const updated = applyVerificationEvent(state, rawBody);
      workOrders.set(updated.domain, updated);
      return json(response, 200, { received: true, state: updated });
    }

    return json(response, 404, { error: "Route not found" });
  } catch (error) {
    if (error instanceof SyntaxError) return json(response, 400, { error: "Invalid JSON" });
    if (error instanceof InfraiError) {
      const status = error.status >= 400 && error.status < 500 ? error.status : 502;
      return json(response, status, { error: error.code, detail: error.detail });
    }
    return json(response, 500, { error: "Request could not be completed" });
  }
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Field service onboarding listening on http://localhost:${port}`));
