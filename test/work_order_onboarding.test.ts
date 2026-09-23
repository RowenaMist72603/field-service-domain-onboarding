import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  applyVerificationEvent,
  verifyWebhookSignature,
  type WorkOrderState,
} from "../src/work_order_onboarding.ts";

const waiting: WorkOrderState = {
  workOrderId: "wo-2048",
  customerId: "studio-repair",
  domain: "service.example.com",
  zoneId: "zone-17",
  photos: ["https://images.example.com/wo-2048/before.jpg"],
  dispatchStatus: "awaiting_domain_verification",
  technicianFollowUp: { technicianId: "tech-8", note: "Photograph the repaired panel", requested: false },
};

test("a signed matching verification event releases dispatch and requests follow-up", () => {
  const secret = "local-test-secret-1234";
  const body = JSON.stringify({
    event: "dns.domain.verified",
    data: { domain: "service.example.com", verified: true },
  });
  const signature = createHmac("sha256", secret).update(body).digest("hex");

  assert.equal(verifyWebhookSignature(body, `sha256=${signature}`, secret), true);
  const updated = applyVerificationEvent(waiting, body);
  assert.equal(updated.dispatchStatus, "ready_for_dispatch");
  assert.equal(updated.technicianFollowUp.requested, true);
});

test("an event for another customer leaves the work order waiting", () => {
  const body = JSON.stringify({
    event: "dns.domain.verified",
    data: { domain: "other.example.com", verified: true },
  });
  assert.deepEqual(applyVerificationEvent(waiting, body), waiting);
});
