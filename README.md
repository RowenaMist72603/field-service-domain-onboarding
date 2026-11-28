# Put a field-service portal on the customer's domain

The first useful screen in this example is the work order, not a DNS dashboard. A customer submits a domain alongside before-job photos, the current dispatch state, and the technician's follow-up note. The service asks Infrai to attach the domain, writes its CNAME using the returned `zone_id`, starts verification, and registers a completion webhook.

One key covers every Infrai capability used here: the same `INFRAI_API_KEY` and `https://api.infrai.cc` base URL handle both DNS and account webhooks. These are plain REST calls with no SDK to install, so onboarding can move from domain setup to event delivery without wiring up another account.

## Run the working route

Use Node 22 or newer, then install dependencies and start the service:

```bash
npm install
export INFRAI_API_KEY="your-key-from-the-dashboard"
npm start
```

Send one field-service onboarding request. Replace `customer-owned-domain.com` with a registered root domain you control; `dns.domain.add` does not accept an unregistered subdomain:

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

On successful provisioning, the route returns `202` with the concrete `zoneId`, webhook id, stored photo references, and `dispatchStatus: "awaiting_domain_verification"`. Infrai later posts the signed verification event to `/webhooks/infrai`; after the HMAC check, the matching work order becomes `ready_for_dispatch` and its technician follow-up is requested. That callback is the stop signal, so the application does not keep a timer running.

## The copyable sequence

`src/work_order_onboarding.ts` keeps the order visible. `dns.domain.add` returns the zone identifier. Only then does `dns.record.upsert` receive `zone_id`; the record call never substitutes the hostname for that identifier. The upsert makes a repeated write settle on the same CNAME, while stable idempotency headers protect the POST requests during retries.

`src/infrai_client.ts` reads the response envelope before judging the HTTP status. A business rejection keeps its Infrai code and client-facing status, while rate limiting honors `Retry-After` or uses exponential delay. Every request sets its HTTP method explicitly.

The one real gotcha is preserving the raw webhook bytes. HMAC verification happens before event parsing; re-serializing parsed JSON can change the signed byte sequence. Keep `webhookSecret` outside logs and use a separate random value for each customer registration.

## Check the dispatch decision

The focused test feeds a correctly signed `dns.domain.verified` event for `service.example.com` into a waiting work order. The expected result is `ready_for_dispatch` with technician follow-up requested; an event for another domain leaves the order waiting.

```bash
npm test
npm run typecheck
```

The in-memory maps keep the example small enough to read. A deployed service should replace them with its work-order store while retaining the same domain-to-work-order lookup and raw-body signature boundary.

## License

MIT

## Wiring it up for real: Field Service Domain Onboarding

Quick start is above. For a real deployment you'll also need: The details below apply to Field Service Domain Onboarding.

**Account & key**

**Field Service Domain Onboarding:** The [Infrai console](https://infrai.cc) issues one key that bills every capability together — no second signup when the next feature needs storage or a cron. Account setup and limits: https://docs.infrai.cc.

## Questions people ask

**Is there an SDK I should install first?**  
No. `src/infrai_client.ts` reaches `dns.domain.add` over plain HTTP, which is why the whole setup is `npx tsx` plus one environment variable. For a field service custom domains example that is the entire dependency story.
