import "dotenv/config";
import { wrapFetchWithPayment, x402HTTPClient } from "@x402/fetch";
import { x402Client } from "@x402/core/client";
import { ExactSvmScheme } from "@x402/svm/exact/client";
import { createKeyPairSignerFromBytes, createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";
import { base58 } from "@scure/base";

const SVM_PRIVATE_KEY = process.env.SVM_PRIVATE_KEY;
if (!SVM_PRIVATE_KEY) {
  throw new Error("SVM_PRIVATE_KEY is required — set a base58-encoded Solana secret (32 or 64 bytes) in .env");
}

type CallArgs = {
  url: string;
  method: string;
  body?: unknown;
};

function parseArgs(argv: string[]): CallArgs {
  const url = process.env.TARGET_URL ?? argv[0];
  if (!url) {
    throw new Error("Usage: client <proxyUrl> [METHOD] [jsonBody]  (or set TARGET_URL/TARGET_METHOD/TARGET_BODY in .env)");
  }
  const method = (process.env.TARGET_METHOD ?? argv[1] ?? "GET").toUpperCase();
  const rawBody = process.env.TARGET_BODY ?? argv[2];
  const body = rawBody ? JSON.parse(rawBody) : undefined;
  return { url, method, body };
}

async function main() {
  const { url, method, body } = parseArgs(process.argv.slice(2));

  const secretBytes = base58.decode(SVM_PRIVATE_KEY!);
  const svmSigner =
    secretBytes.length === 64
      ? await createKeyPairSignerFromBytes(secretBytes)
      : secretBytes.length === 32
        ? await createKeyPairSignerFromPrivateKeyBytes(secretBytes)
        : (() => {
            throw new Error(
              `SVM_PRIVATE_KEY must decode to 32 or 64 bytes (got ${secretBytes.length})`,
            );
          })();

  const client = new x402Client();
  client.register("solana:*", new ExactSvmScheme(svmSigner));

  const fetchWithPayment = wrapFetchWithPayment(fetch, client);
  const httpClient = new x402HTTPClient(client);

  console.log(`Payer: ${svmSigner.address}`);
  console.log(`\n→ ${method} ${url}`);
  if (body !== undefined) console.log(`  body: ${JSON.stringify(body)}`);

  const hasBody = method !== "GET" && method !== "DELETE" && body !== undefined;
  const response = await fetchWithPayment(url, {
    method,
    headers: hasBody ? { "Content-Type": "application/json" } : undefined,
    body: hasBody ? JSON.stringify(body) : undefined,
  });
  const result = await httpClient.processResponse(response);

  console.log("  status:", result.status);
  console.log("  body:", JSON.stringify(result.body));
  console.log("  payment:", result.paymentStatus);
  if (result.paymentStatus === "settled") {
    console.log("  settlement header:", result.header);
  } else if (result.header) {
    console.log("  server reason:", JSON.stringify(result.header, null, 2));
  }
}

main().catch((err) => {
  console.error("Client error:", err);
  process.exit(1);
});
