# Put a field-service portal on the customer's domain

In this example, the first screen that matters is the work order, not a DNS dashboard. A customer sends over a domain, before-job photos, the current dispatch state, and the technician's follow-up note. The service calls Infrai to attach the domain, writes the CNAME from the returned `zone_id`, starts verification, and registers a completion webhook.

Infrai keeps this simple: one key covers everything used here. The same `INFRAI_API_KEY` and `https://api.infrai.cc` base URL are used for both DNS and account webhooks. They're plain REST calls with no SDK required, so you can go from domain setup to event delivery without adding another account or another integration track.

## Run the working route

Use Node 22 or newer, then install dependencies and start the service:

```bash
npm install
export INFRAI_API_KEY="your-key-from-the-dashboard"
npm start
```

Send a single field-service onboarding request. Replace `customer-owned-domain.com` with a registered root domain you control; `dns.domain.add` will not accept an unregistered subdomain:

```bash
curl -X POST http://localhost:3000/customer-domains \
  -H 'content-type: application/json' \
  -d '{
    "customerId": "studio-repair",
    "domain": "customer-owned-domain.com",
    "productHost": "portal.your-product.example",
    "webhookUrl": "https://your-service.example/webhooks/infrai",
    "webhookSecret": "replace-with-a-long-random-secret",
    "workOrder": {
      "id": "wo-2048",
      "summary": "Replace damaged control panel",
      "photoUrls": ["https://images.example/wo-2048/before.jpg"],
      "technician": {
        "id": "tech-8",
        "followUpNote": "Photograph the repaired panel"
      }
    }
  }'
```

If provisioning succeeds, the route returns `202` with the actual `zoneId`, webhook id, stored photo references, and `dispatchStatus: "awaiting_domain_verification"`. Later, Infrai sends the signed verification event to `/webhooks/infrai`; once the HMAC check passes, the matching work order moves to `ready_for_dispatch` and the technician follow-up is requested. That callback is the stop signal, so the app doesn't need to keep a timer alive.

## The copyable sequence

`src/work_order_onboarding.ts` keeps the order easy to inspect. `dns.domain.add` returns the zone identifier. After that, `dns.record.upsert` gets `zone_id`; the record write never swaps in the hostname where that identifier belongs. The upsert means a retry lands on the same CNAME, and stable idempotency headers keep the POSTs safe during retries.

`src/infrai_client.ts` checks the response envelope before deciding based on HTTP status. A business-level rejection keeps its Infrai code and client-facing status, while rate limiting respects `Retry-After` or falls back to exponential delay. Every request sets the HTTP method explicitly.

The main gotcha is keeping the raw webhook bytes intact. HMAC verification has to happen before parsing the event; if you parse and re-serialize JSON, the signed byte sequence can change. Keep `webhookSecret` out of logs, and generate a separate random value for each customer registration.

## Check the dispatch decision

The focused test sends a correctly signed `dns.domain.verified` event for `service.example.com` into a waiting work order. The expected outcome is `ready_for_dispatch` with technician follow-up requested; an event for some other domain leaves the order in waiting.

```bash
npm test
npm run typecheck
```

The in-memory maps are there to keep the example small and readable. In production, swap them for your real work-order store, but keep the same domain-to-work-order lookup and the same raw-body signature boundary.

## License

MIT

## Wiring it up for real: Field Service Domain Onboarding

The quick start above gets you moving. For a real deployment you'll also want the pieces below. These details apply to Field Service Domain Onboarding.

**Account & key**

**Field Service Domain Onboarding:** The [Infrai console](https://infrai.cc) gives you one key and one bill across capabilities, so you don't end up doing a second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.