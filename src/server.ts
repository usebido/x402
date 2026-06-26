import "dotenv/config";
import { randomUUID } from "node:crypto";
import express from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { decodePaymentResponseHeader } from "@x402/core/http";

const PORT = Number(process.env.SERVER_PORT ?? 4021);
const NETWORK = (process.env.SOLANA_NETWORK ?? "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1") as `${string}:${string}`;
const FACILITATOR_URL = process.env.FACILITATOR_URL ?? "https://x402.org/facilitator";
const PAY_TO = process.env.SVM_PAY_TO;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL ?? `http://localhost:${PORT}`;

if (!PAY_TO) {
  throw new Error("SVM_PAY_TO is required — set a Solana receiving address in .env");
}

const MAINNET_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const SOLSCAN_CLUSTER = NETWORK === MAINNET_CAIP2 ? "" : "?cluster=devnet";

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const ALLOWED_METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

type ApiEntry = {
  id: string;
  upstreamUrl: string;
  method: HttpMethod;
  price: string;
  description: string;
  forwardHeaders: Record<string, string>;
  createdAt: string;
};

const registry = new Map<string, ApiEntry>();

const facilitatorClient = new HTTPFacilitatorClient({ url: FACILITATOR_URL });

const svmAccept = {
  scheme: "exact" as const,
  network: NETWORK,
  payTo: PAY_TO,
};

const app = express();
app.use(express.json());

app.use((_req, res, next) => {
  res.on("finish", () => {
    const header = res.getHeader("x-payment-response");
    if (typeof header !== "string" || header.length === 0) return;
    try {
      const settle = decodePaymentResponseHeader(header);
      if (settle.success && settle.transaction) {
        console.log(`Paid: https://solscan.io/tx/${settle.transaction}${SOLSCAN_CLUSTER}`);
        if (settle.payer) console.log(`  payer: ${settle.payer}`);
      }
    } catch {
      // ignore malformed header
    }
  });
  next();
});

let proxyRouter: express.Router = express.Router();

function buildProxyRouter(): express.Router {
  const router = express.Router();
  if (registry.size === 0) return router;

  const config: Record<string, unknown> = {};
  for (const [id, entry] of registry) {
    config[`${entry.method} /proxy/${id}`] = {
      accepts: [{ ...svmAccept, price: entry.price }],
      description: entry.description,
      mimeType: "application/json",
    };
  }

  router.use(
    paymentMiddleware(
      config as Parameters<typeof paymentMiddleware>[0],
      new x402ResourceServer(facilitatorClient).register(NETWORK, new ExactSvmScheme()),
    ),
  );

  for (const [id, entry] of registry) {
    const path = `/proxy/${id}`;
    const handler: express.RequestHandler = async (req, res) => {
      try {
        const hasBody = entry.method !== "GET" && entry.method !== "DELETE";
        const upstreamRes = await fetch(entry.upstreamUrl, {
          method: entry.method,
          headers: {
            "content-type": "application/json",
            ...entry.forwardHeaders,
          },
          body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
        });
        const text = await upstreamRes.text();
        const ct = upstreamRes.headers.get("content-type");
        if (ct) res.setHeader("content-type", ct);
        res.status(upstreamRes.status).send(text);
      } catch (err) {
        res.status(502).json({
          error: "upstream_fetch_failed",
          message: (err as Error).message,
        });
      }
    };

    switch (entry.method) {
      case "GET":
        router.get(path, handler);
        break;
      case "POST":
        router.post(path, handler);
        break;
      case "PUT":
        router.put(path, handler);
        break;
      case "PATCH":
        router.patch(path, handler);
        break;
      case "DELETE":
        router.delete(path, handler);
        break;
    }
  }

  return router;
}

proxyRouter = buildProxyRouter();
app.use((req, res, next) => proxyRouter(req, res, next));

app.post("/apis", (req, res) => {
  const body = (req.body ?? {}) as Partial<{
    id: string;
    upstreamUrl: string;
    method: string;
    price: string;
    description: string;
    forwardHeaders: Record<string, string>;
  }>;

  if (typeof body.upstreamUrl !== "string" || body.upstreamUrl.length === 0) {
    return res.status(400).json({ error: "upstreamUrl is required (string)" });
  }
  try {
    new URL(body.upstreamUrl);
  } catch {
    return res.status(400).json({ error: "upstreamUrl must be a valid absolute URL" });
  }

  const method = String(body.method ?? "GET").toUpperCase() as HttpMethod;
  if (!ALLOWED_METHODS.includes(method)) {
    return res.status(400).json({
      error: `method must be one of ${ALLOWED_METHODS.join("|")}`,
    });
  }

  if (typeof body.price !== "string" || body.price.length === 0) {
    return res.status(400).json({ error: 'price is required (e.g. "$0.001")' });
  }

  const id = typeof body.id === "string" && body.id.length > 0 ? body.id : randomUUID();
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
    return res.status(400).json({ error: "id must match /^[a-zA-Z0-9_-]+$/" });
  }
  if (registry.has(id)) {
    return res.status(409).json({ error: "id already registered", id });
  }

  const entry: ApiEntry = {
    id,
    upstreamUrl: body.upstreamUrl,
    method,
    price: body.price,
    description:
      typeof body.description === "string" && body.description.length > 0
        ? body.description
        : `Proxied ${method} ${body.upstreamUrl}`,
    forwardHeaders:
      body.forwardHeaders && typeof body.forwardHeaders === "object"
        ? Object.fromEntries(
            Object.entries(body.forwardHeaders).filter(
              ([, v]) => typeof v === "string",
            ),
          )
        : {},
    createdAt: new Date().toISOString(),
  };

  registry.set(id, entry);
  proxyRouter = buildProxyRouter();

  res.status(201).json({
    ...entry,
    proxyUrl: `${PUBLIC_BASE_URL}/proxy/${id}`,
  });
});

app.get("/apis", (_req, res) => {
  res.json(
    Array.from(registry.values()).map((e) => ({
      ...e,
      proxyUrl: `${PUBLIC_BASE_URL}/proxy/${e.id}`,
    })),
  );
});

app.get("/apis/:id", (req, res) => {
  const entry = registry.get(req.params.id);
  if (!entry) return res.status(404).json({ error: "not_found" });
  res.json({ ...entry, proxyUrl: `${PUBLIC_BASE_URL}/proxy/${entry.id}` });
});

app.delete("/apis/:id", (req, res) => {
  const existed = registry.delete(req.params.id);
  if (!existed) return res.status(404).json({ error: "not_found" });
  proxyRouter = buildProxyRouter();
  res.json({ deleted: req.params.id });
});

app.get("/health", (_req, res) => {
  res.json({ ok: true, registered: registry.size });
});

app.listen(PORT, () => {
  console.log(`x402 gateway on ${PUBLIC_BASE_URL}`);
  console.log(`  POST   /apis              register an upstream API`);
  console.log(`  GET    /apis              list registered APIs`);
  console.log(`  GET    /apis/:id          inspect one`);
  console.log(`  DELETE /apis/:id          unregister`);
  console.log(`  *      /proxy/:id         paid proxy → upstream`);
  console.log(`Network:     ${NETWORK}`);
  console.log(`Receiving:   ${PAY_TO}`);
  console.log(`Facilitator: ${FACILITATOR_URL}`);
});
