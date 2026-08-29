const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const modulePath = path.resolve(__dirname, "../miniprogram/utils/privacy.js");

function loadPrivacy(wxApi) {
  global.wx = wxApi;
  delete require.cache[modulePath];
  return require(modulePath);
}

test.afterEach(() => {
  delete global.wx;
  delete require.cache[modulePath];
});

test("clipboard writes stay synchronous when the privacy API is unavailable", () => {
  let copied = "";
  const privacy = loadPrivacy({
    setClipboardData(options) {
      copied = options.data;
      if (options.success) options.success();
    },
  });

  privacy.setClipboardData({ data: "room-123" });
  assert.equal(copied, "room-123");
});

test("clipboard writes wait for privacy authorization on supported libraries", async () => {
  let approve;
  let copied = "";
  const privacy = loadPrivacy({
    requirePrivacyAuthorize(options) { approve = options.success; },
    setClipboardData(options) { copied = options.data; },
  });

  privacy.setClipboardData({ data: "formula" });
  assert.equal(copied, "");
  approve({});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(copied, "formula");
});

test("concurrent clipboard writes share a single privacy authorization", async () => {
  let approve;
  let authorizationCalls = 0;
  const copied = [];
  const privacy = loadPrivacy({
    requirePrivacyAuthorize(options) {
      authorizationCalls += 1;
      approve = options.success;
    },
    setClipboardData(options) { copied.push(options.data); },
  });

  privacy.setClipboardData({ data: "first" });
  privacy.setClipboardData({ data: "second" });
  assert.equal(authorizationCalls, 1);
  approve({});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(copied, ["first", "second"]);
});

test("a rejected privacy request does not write the clipboard", async () => {
  let rejectAuthorization;
  let clipboardCalls = 0;
  let failure;
  const privacy = loadPrivacy({
    requirePrivacyAuthorize(options) { rejectAuthorization = options.fail; },
    setClipboardData() { clipboardCalls += 1; },
  });

  privacy.setClipboardData({ data: "private", fail: (error) => { failure = error; } });
  rejectAuthorization({ errMsg: "requirePrivacyAuthorize:fail privacy permission is not authorized" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(clipboardCalls, 0);
  assert.match(failure.errMsg, /privacy permission/i);
});


