// Pipe "wrangler auth token --json" into this read-only account check.
import { readFileSync } from "node:fs";

const { account_id: account, name } = JSON.parse(readFileSync(new URL("wrangler.jsonc", import.meta.url)));
const token = process.env.CLOUDFLARE_API_TOKEN || JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, "")).token;
if (!token || /\s/.test(token)) throw new Error("Esperava um token do Wrangler na entrada padrão.");
const api = "https://api.cloudflare.com/client/v4";
const headers = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
async function query(path, body, optional = false) {
  const response = await fetch(api + path, { headers, method: body ? "POST" : "GET", body: JSON.stringify(body) });
  const json = await response.json();
  if (json.errors?.length || !response.ok) {
    console.error(path, response.status, json.errors?.map(e => e.message).join(", "));
    if (!optional || response.status !== 403) process.exitCode = 1;
    return;
  }
  return json.result ?? json.data;
}
const now = new Date();
const since = now.toISOString().slice(0, 10) + "T00:00:00Z";
const from = "/accounts/" + account;
const scripts = await query(from + "/workers/scripts");
if (scripts) console.log({ workers: scripts.length, existingWorker: scripts.some(w => w.id === name) });
const settings = await query(from + "/workers/account-settings");
if (settings) console.log({ defaultUsageModel: settings.default_usage_model });
const subscriptions = await query(from + "/subscriptions", undefined, true);
if (subscriptions) console.log({ subscriptions: subscriptions.map(s => s.rate_plan?.public_name ?? s.rate_plan?.id) });
const usage = await query("/graphql", {
  query: `query($account: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter:{accountTag:$account}) {
      workersInvocationsAdaptive(limit:1, filter:{datetime_geq:$since,datetime_lt:$until}) {sum {requests}}
    } }
  }`, variables: {account, since, until: now.toISOString()}
});
if (usage) {
  const requests = usage.viewer.accounts[0]?.workersInvocationsAdaptive?.[0]?.sum?.requests;
  console.log({since, until:now.toISOString(), requests, remainingFreeRequests: typeof requests === "number" ? 100000 - requests : null});
}
if (process.argv[2]) {
  const start = new Date(process.argv[2]).toISOString();
  const report = await query("/graphql", {
    query: `query($account: string!, $name:string!, $start:Time!, $until:Time!) {
      viewer { accounts(filter:{accountTag:$account}) {
        workersInvocationsAdaptive(limit:1,filter:{scriptName:$name,datetime_geq:$start,datetime_lt:$until}) {
          sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 }
        }
      } }
    }`, variables:{account, name, start, until:now.toISOString()}
  });
  if (report) console.log(JSON.stringify({name, start, until:now.toISOString(), analytics:report.viewer.accounts[0].workersInvocationsAdaptive}));
}
