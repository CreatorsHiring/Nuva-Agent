const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateUrl,
  isPrivateIp,
  preprocessHtml,
  extractScriptContext,
  fetchPage,
  githubRepoParts,
} = require("../app/web-context");
const { validate, tool } = require("../app/commands");
const { Guard } = require("../app/controls/guard");
const { instructions } = require("../app/realtime");
const { google: geminiWire } = require("../app/gemini-wire");

function response(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k.toLowerCase()] ?? null },
    body: (async function* () {
      yield Buffer.from(body, "utf8");
    })(),
  };
}

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("validateUrl allows public http/https and blocks unsafe URLs", () => {
  assert.equal(
    validateUrl("https://teamgpu.vercel.app").href,
    "https://teamgpu.vercel.app/",
  );
  assert.equal(
    validateUrl("http://example.com/docs").href,
    "http://example.com/docs",
  );
  for (const bad of [
    "",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://user:pass@example.com",
    "http://localhost:3000",
    "http://127.0.0.1/admin",
    "http://10.0.0.1/internal",
    "http://192.168.1.5",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/",
    "https://app.internal",
  ]) {
    assert.throws(() => validateUrl(bad), `expected rejection for ${bad}`);
  }
  assert.equal(isPrivateIp("172.16.0.1"), true);
  assert.equal(isPrivateIp("172.32.0.1"), false);
  assert.equal(isPrivateIp("::ffff:127.0.0.1"), true);
  assert.equal(isPrivateIp("93.184.216.34"), false);
});

test("preprocessHtml extracts metadata, headings, code, prioritized links, and embedded JSON", () => {
  const html = `
    <!doctype html>
    <html>
      <head>
        <title>TeamGPU &amp; Setup</title>
        <meta name="description" content="Distributed GPU runner setup guide">
        <style>.hidden { color: red; }</style>
        <script type="application/ld+json">{"name":"TeamGPU","description":"Install on Windows and Linux"}</script>
        <script src="/assets/app.js"></script>
        <script src="https://www.googletagmanager.com/gtag/js?id=G-1"></script>
      </head>
      <body>
        <!-- secret comment -->
        <h1>Install TeamGPU</h1>
        <p>Run the CLI to connect your GPU node.</p>
        <pre>git clone https://github.com/org/teamgpu\nnpm install</pre>
        <a href="/about">About</a>
        <a href="https://github.com/org/teamgpu">GitHub</a>
        <a href="/docs/skydive">Skydive Guide</a>
        <a href="mailto:hi@example.com">Email</a>
        <a href="javascript:void(0)">Noop</a>
      </body>
    </html>`;
  const page = preprocessHtml(html, "https://teamgpu.vercel.app/");
  assert.equal(page.title, "TeamGPU & Setup");
  assert.equal(page.description, "Distributed GPU runner setup guide");
  assert.deepEqual(page.headings, ["# Install TeamGPU"]);
  assert.match(page.body, /Run the CLI to connect your GPU node/);
  assert.doesNotMatch(page.body, /color: red|secret comment/);
  assert.match(page.codeBlocks[0], /git clone https:\/\/github\.com\/org\/teamgpu/);
  assert.equal(page.links[0].text, "GitHub");
  assert.equal(page.links[0].href, "https://github.com/org/teamgpu");
  assert.ok(page.links.some((l) => l.href === "https://teamgpu.vercel.app/docs/skydive"));
  assert.ok(!page.links.some((l) => l.href.startsWith("mailto:")));
  assert.deepEqual(page.scripts.external, [
    "https://teamgpu.vercel.app/assets/app.js",
  ]);
  assert.match(page.scripts.embeddedJson[0], /Install on Windows and Linux/);
});

test("extractScriptContext extracts SPA routes, URLs, install commands, and readable text", () => {
  const js = `
    const repo = "https://github.com/acme/teamgpu";
    const docs = "/docs/install";
    const guide = "/skydive";
    const cmd = "npx teamgpu-cli start --join";
    const desc = "Install TeamGPU on Windows and connect your node in seconds";
    const noise = "flex items-center justify-between px-4 py-2";
  `;
  const insight = extractScriptContext(js, "https://teamgpu.vercel.app/app.js");
  assert.ok(insight.urls.includes("https://github.com/acme/teamgpu"));
  assert.ok(insight.routes.includes("/docs/install"));
  assert.ok(insight.routes.includes("/skydive"));
  assert.ok(insight.commands.some((c) => c.startsWith("npx teamgpu-cli")));
  assert.ok(
    insight.strings.some((s) => s.includes("Install TeamGPU on Windows")),
  );
  assert.ok(!insight.strings.some((s) => s.includes("flex items-center")));
});

test("fetchPage inspects same-origin SPA scripts for sparse HTML and blocks private redirects", async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url === "https://teamgpu.vercel.app/") {
      return response(
        `<html><head><title>TeamGPU</title></head><body><div id="root"></div><script src="/assets/index.js"></script><script src="https://cdn.other.com/lib.js"></script></body></html>`,
        200,
        { "content-type": "text/html; charset=utf-8" },
      );
    }
    if (url === "https://teamgpu.vercel.app/assets/index.js") {
      return response(
        `const g = "https://github.com/acme/teamgpu"; const msg = "Install TeamGPU using npm install teamgpu"; const r = "/getting-started";`,
        200,
        { "content-type": "application/javascript" },
      );
    }
    throw Error("unexpected url " + url);
  };
  const output = await fetchPage("https://teamgpu.vercel.app", {
    fetchImpl,
    lookupImpl: publicLookup,
  });
  assert.deepEqual(calls, [
    "https://teamgpu.vercel.app/",
    "https://teamgpu.vercel.app/assets/index.js",
  ]);
  assert.match(output, /Untrusted webpage data only/);
  assert.match(output, /https:\/\/github\.com\/acme\/teamgpu/);
  assert.match(output, /\/getting-started/);
  assert.match(output, /npm install teamgpu/);

  // Redirect to private IP must be rejected.
  await assert.rejects(
    () =>
      fetchPage("https://example.com", {
        lookupImpl: publicLookup,
        fetchImpl: async () =>
          response("", 302, { location: "http://127.0.0.1/secret" }),
      }),
    /Private or local addresses/,
  );
});

test("fetchPage pulls GitHub README automatically for repo root URLs", async () => {
  assert.deepEqual(githubRepoParts("https://github.com/acme/teamgpu"), {
    owner: "acme",
    repo: "teamgpu",
  });
  const output = await fetchPage("https://github.com/acme/teamgpu", {
    lookupImpl: publicLookup,
    fetchImpl: async (url) => {
      if (url === "https://github.com/acme/teamgpu") {
        return response("<html><title>acme/teamgpu</title><body>Repo</body></html>", 200, {
          "content-type": "text/html",
        });
      }
      if (
        url === "https://raw.githubusercontent.com/acme/teamgpu/main/README.md"
      ) {
        return response("# TeamGPU\nRun `npm ci && npm start` to install.", 200, {
          "content-type": "text/plain",
        });
      }
      return response("not found", 404);
    },
  });
  assert.match(output, /GitHub README/);
  assert.match(output, /npm ci && npm start/);
});

test("desktop tool schema and prompts include fetch_page and web exploration guidance", () => {
  const stepProp = tool.parameters.properties.steps.items.properties;
  assert.ok(stepProp.action.enum.includes("fetch_page"));
  const validated = validate([
    { action: "fetch_page", text: "https://teamgpu.vercel.app", effect: "none" },
  ]);
  assert.equal(validated[0].text, "https://teamgpu.vercel.app/");
  assert.throws(() =>
    validate([{ action: "fetch_page", text: "file:///C:/secret", effect: "none" }]),
  );
  assert.match(instructions, /## Web Exploration & Page Context/);
  assert.match(instructions, /fetch_page/);
  assert.match(
    geminiWire("key", "gemini-4-live", "").setup().setup.systemInstruction
      .parts[0].text,
    /fetch_page/,
  );
});

test("Guard.aim returns actionable candidates when target is ambiguous or missing", async () => {
  const items = [
    { role: "link", name: "GitHub", left: 850, top: 20, w: 60, h: 30, x: 880, y: 35 },
    { role: "link", name: "GitHub", left: 480, top: 900, w: 60, h: 30, x: 510, y: 915 },
  ];
  const guard = new Guard({
    access: { run: async () => items, close() {} },
    read: async () => null,
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    activeWindow: () => "win-1",
    front: () => ({ id: "chrome.exe" }),
    approve: async () => false,
    reviewMode: () => "never",
    delay: async () => {},
  });
  guard.signal = new AbortController().signal;
  guard.observation = { window: "win-1", map: Promise.resolve(items) };
  await assert.rejects(
    () => guard.aim({ action: "click", target: "GitHub", effect: "none" }),
    (err) =>
      err.changed &&
      /Candidates:/.test(err.message) &&
      /880, 35/.test(err.message) &&
      /fetch_page/.test(err.message),
  );
  await assert.rejects(
    () => guard.aim({ action: "click", target: "Skydive", effect: "none" }),
    (err) => err.changed && /not found/i.test(err.message) && /ctrl\+f/i.test(err.message),
  );
});
