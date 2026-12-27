const test = require("node:test");
const assert = require("node:assert/strict");
const { GuideState, parseGuidePayload } = require("../app/guide-state");
const { validate, tool } = require("../app/commands");
const { instructions } = require("../app/realtime");
const { google: geminiWire } = require("../app/gemini-wire");

test("parseGuidePayload validates full guide, partial updates, and clear", () => {
  const full = parseGuidePayload(
    JSON.stringify({
      title: "Install\nTeamGPU",
      prompt: "Open your CLI, or say 'open CLI and run these steps'.",
      steps: [
        { title: "Open CLI", detail: "Terminal", status: "in_progress" },
        { title: "Clone repo", command: "git clone https://github.com/org/teamgpu" },
        "Install packages",
      ],
    }),
  );
  assert.equal(full.title, "Install TeamGPU");
  assert.equal(full.steps.length, 3);
  assert.equal(full.steps[0].status, "active");
  assert.equal(full.steps[1].command, "git clone https://github.com/org/teamgpu");
  assert.equal(full.steps[2].title, "Install packages");
  assert.equal(full.steps[2].status, "pending");

  const partial = parseGuidePayload(
    JSON.stringify({
      update: { step: 2, status: "completed", detail: "Cloned" },
      prompt: "Next: install dependencies.",
    }),
  );
  assert.equal(partial.update.step, 2);
  assert.equal(partial.update.status, "done");
  assert.equal(partial.prompt, "Next: install dependencies.");

  assert.deepEqual(parseGuidePayload("clear"), { clear: true });
  assert.deepEqual(parseGuidePayload({ clear: true }), { clear: true });

  for (const bad of ["", "not json", "[]", "{}", '{"steps":[]}']) {
    assert.throws(() => parseGuidePayload(bad), `expected error for ${bad}`);
  }
});

test("GuideState retains steps across updates and describes active guide for context", () => {
  const guide = new GuideState();
  assert.equal(guide.active, false);
  assert.equal(guide.describe(), "");

  guide.apply({
    title: "Install TeamGPU",
    prompt: "Say 'open the CLI' to run step 1.",
    steps: [
      { title: "Open CLI", status: "pending" },
      { title: "Clone repo", command: "git clone https://github.com/org/teamgpu", status: "pending" },
      { title: "Run app", command: "npm start", status: "pending" },
    ],
  });
  assert.equal(guide.active, true);
  assert.equal(guide.snapshot().done, 0);
  assert.equal(guide.snapshot().total, 3);
  assert.equal(guide.snapshot().completed, false);

  // Dynamic step updates retain all other steps.
  guide.apply({ update: { step: 1, status: "done" }, prompt: "Now cloning repo." });
  guide.apply({ update: { title: "Clone repo", status: "active" } });
  const snap = guide.snapshot();
  assert.equal(snap.done, 1);
  assert.equal(snap.steps[0].status, "done");
  assert.equal(snap.steps[1].status, "active");
  assert.equal(snap.steps[2].command, "npm start");
  assert.equal(snap.prompt, "Now cloning repo.");

  const described = guide.describe();
  assert.match(described, /Active on-screen guide/);
  assert.match(described, /1\. \[done\] Open CLI/);
  assert.match(described, /2\. \[active\] Clone repo — cmd: `git clone/);
  assert.match(described, /3\. \[pending\] Run app — cmd: `npm start`/);
  assert.match(described, /Prompt shown to user: Now cloning repo\./);

  guide.apply({ update: { step: 2, status: "done" } });
  guide.apply({ update: { step: 3, status: "skipped" } });
  assert.equal(guide.snapshot().completed, true);

  guide.apply("clear");
  assert.equal(guide.active, false);
  assert.equal(guide.snapshot(), null);
});

test("GuideState rejects updating when no guide is active", () => {
  const guide = new GuideState();
  assert.throws(() => guide.apply({ update: { step: 1, status: "done" } }), /No active guide/);
});

test("desktop tool schema and prompts expose show_guide", () => {
  assert.ok(tool.parameters.properties.steps.items.properties.action.enum.includes("show_guide"));
  const validated = validate([
    {
      action: "show_guide",
      text: JSON.stringify({
        title: "Install TeamGPU",
        steps: [{ title: "Open CLI" }],
      }),
      effect: "none",
    },
  ]);
  assert.equal(validated[0].action, "show_guide");
  assert.throws(() =>
    validate([{ action: "show_guide", text: "invalid-json", effect: "none" }]),
  );
  assert.match(instructions, /## Visual On-Screen Guide/);
  assert.match(instructions, /show_guide/);
  assert.match(
    geminiWire("key", "gemini-4-live", "").setup().setup.systemInstruction
      .parts[0].text,
    /show_guide/,
  );
});
