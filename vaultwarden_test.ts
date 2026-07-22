import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { model } from "./vaultwarden.ts";

const template = `## General
# The domain setting
# DOMAIN=https://example.com
# SIGNUPS_ALLOWED=false
DATABASE_URL=data/db.sqlite3
`;

function text(body: string, status = 200): Response {
  return new Response(body, { status });
}

function context(routes: Record<string, Response>) {
  const writes: Array<{ specName: string; instanceName: string; data: Record<string, unknown> }> = [];
  const requests: string[] = [];
  return {
    writes,
    requests,
    ctx: {
      globalArgs: { version: "latest", fqdn: "vaultwarden.example.com" },
      logger: { info() {}, debug() {}, warning() {}, error() {} },
      writeResource: async (specName: string, instanceName: string, data: Record<string, unknown>) => {
        writes.push({ specName, instanceName, data });
        return { specName, instanceName };
      },
      createFileWriter: () => ({
        writeLine: async () => {},
        finalize: async () => ({ specName: "log", instanceName: "test" }),
      }),
      fetch: async (input: string | URL | Request) => {
        const url = String(input);
        requests.push(url);
        return routes[url] ?? text("missing", 404);
      },
    },
  };
}

Deno.test("discover records the upstream env var catalog", async () => {
  const url = "https://raw.githubusercontent.com/dani-garcia/vaultwarden/main/.env.template";
  const h = context({ [url]: text(template) });

  await model.methods.discover.execute({}, h.ctx);

  assertEquals(h.writes[0].specName, "envTemplate");
  const envVars = h.writes[0].data.envVars as Array<Record<string, unknown>>;
  assertEquals(envVars.length, 3);
  assertEquals(envVars[0].key, "DOMAIN");
});

Deno.test("render-env emits env content for another extension to deploy", async () => {
  const url = "https://raw.githubusercontent.com/dani-garcia/vaultwarden/main/.env.template";
  const h = context({ [url]: text(template) });

  await model.methods["render-env"].execute({ envVars: { SIGNUPS_ALLOWED: "true" } }, h.ctx);

  const data = h.writes[0].data;
  assertEquals(h.writes[0].specName, "envFile");
  assertEquals(data.domain, "https://vaultwarden.example.com");
  assertStringIncludes(data.envFile as string, "DOMAIN='https://vaultwarden.example.com'");
  assertStringIncludes(data.envFile as string, "SIGNUPS_ALLOWED='true'");
});

Deno.test("verify records reachable health", async () => {
  const h = context({ "https://vaultwarden.example.com/alive": text("", 200) });

  await model.methods.verify.execute({}, h.ctx);

  assertEquals(h.writes[0].specName, "verification");
  assertEquals(h.writes[0].data.reachable, true);
  assertEquals(h.writes[0].data.httpStatus, 200);
});

Deno.test("verify records failed health without throwing", async () => {
  const h = context({ "https://vaultwarden.example.com/alive": text("no", 503) });

  await model.methods.verify.execute({}, h.ctx);

  assertEquals(h.writes[0].data.reachable, false);
  assertEquals(h.writes[0].data.httpStatus, 503);
  assert(h.requests.length === 1);
});
