import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { InfraiClient } from "./infrai_client.ts";

export const onboardingRequestSchema = z.object({
  customerId: z.string().min(1),
  domain: z.string().min(3).regex(/^[a-z0-9.-]+$/),
  productHost: z.string().min(3).regex(/^[a-z0-9.-]+$/),
  webhookUrl: z.string().url(),
  webhookSecret: z.string().min(16),
  workOrder: z.object({
    id: z.string().min(1),
    summary: z.string().min(1),
    photoUrls: z.array(z.string().url()).min(1),
    technician: z.object({
      id: z.string().min(1),
      followUpNote: z.string().min(1),
    }),
  }),
});

export type OnboardingRequest = z.infer<typeof onboardingRequestSchema>;

export type WorkOrderState = {
  workOrderId: string;
  customerId: string;
  domain: string;
  zoneId: string;
  photos: string[];
  dispatchStatus: "awaiting_domain_verification" | "ready_for_dispatch";
  technicianFollowUp: { technicianId: string; note: string; requested: boolean };
};

type DomainAddResult = { zone_id: string };
type WebhookResult = { id: string };

export async function onboardCustomerDomain(
  input: OnboardingRequest,
  infrai: InfraiClient,
): Promise<{ state: WorkOrderState; webhookId: string }> {
  const domain = await infrai.request<DomainAddResult>("/v1/dns/domain/add", {
    method: "POST",
    body: {
      domain: input.domain,
      vendor: "field-service",
      account_id: input.customerId,
      metadata: { work_order_id: input.workOrder.id },
    },
    idempotencyKey: `domain:${input.customerId}:${input.domain}`,
  });

  await infrai.request("/v1/dns/record/upsert", {
    method: "PUT",
    body: {
      zone_id: domain.zone_id,
      record_type: "CNAME",
      name: input.domain,
      content: input.productHost,
      ttl: 300,
      proxied: true,
      metadata: { work_order_id: input.workOrder.id },
    },
  });

  await infrai.request("/v1/dns/domain/verify", {
    method: "POST",
    body: { domain: input.domain },
    idempotencyKey: `verify:${input.customerId}:${input.domain}`,
  });

  const webhook = await infrai.request<WebhookResult>("/v1/account/webhooks/register", {
    method: "POST",
    body: {
      url: input.webhookUrl,
      events: ["dns.domain.verified"],
      description: `Domain readiness for ${input.customerId}`,
      secret: input.webhookSecret,
      headers: { "X-Customer-Id": input.customerId },
    },
    idempotencyKey: `webhook:${input.customerId}:${input.domain}`,
  });

  return {
    webhookId: webhook.id,
    state: {
      workOrderId: input.workOrder.id,
      customerId: input.customerId,
      domain: input.domain,
      zoneId: domain.zone_id,
      photos: input.workOrder.photoUrls,
      dispatchStatus: "awaiting_domain_verification",
      technicianFollowUp: {
        technicianId: input.workOrder.technician.id,
        note: input.workOrder.technician.followUpNote,
        requested: false,
      },
    },
  };
}

const verificationEventSchema = z.object({
  event: z.literal("dns.domain.verified"),
  data: z.object({ domain: z.string(), verified: z.literal(true) }),
});

export function applyVerificationEvent(state: WorkOrderState, rawBody: string): WorkOrderState {
  const event = verificationEventSchema.parse(JSON.parse(rawBody));
  if (event.data.domain !== state.domain) return state;
  return {
    ...state,
    dispatchStatus: "ready_for_dispatch",
    technicianFollowUp: { ...state.technicianFollowUp, requested: true },
  };
}

export function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const received = signature.replace(/^sha256=/, "");
  if (received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}
