const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");

const BRIDGE_PATH = "miniprogram/pages/online/index.js";

function loadBridge() {
  let definition;
  const redirects = [];
  vm.runInNewContext(fs.readFileSync(BRIDGE_PATH, "utf8"), {
    Page(value) { definition = value; },
    require(name) {
      if (name === "../../utils/i18n") return { getLanguage() { return "zh"; } };
      throw new Error(`Unexpected dependency: ${name}`);
    },
    console,
    wx: {
      navigateTo(options) { redirects.push(options); },
      redirectTo(options) { redirects.push(options); },
      reLaunch(options) { redirects.push(options); },
    },
  }, { filename: BRIDGE_PATH });
  const context = {
    data: { ...definition.data },
    setData(update) { this.data = { ...this.data, ...update }; },
  };
  for (const [name, method] of Object.entries(definition)) {
    if (typeof method === "function") context[name] = method.bind(context);
  }
  return { context, definition, redirects };
}

test("the QR compatibility bridge forwards every launch parameter to the full online page", () => {
  const { context, definition, redirects } = loadBridge();
  definition.onLoad.call(context, { room: "123456", envVersion: "trial" });

  assert.equal(redirects.length, 1);
  const [target, query = ""] = redirects[0].url.split("?", 2);
  assert.equal(target, "/subpackages/werewolf/online/index");
  const params = new URLSearchParams(query);
  assert.equal(params.get("room"), "123456");
  assert.equal(params.get("envVersion"), "trial");
});


