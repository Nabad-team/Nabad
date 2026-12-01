const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { checkNewPassword, findPasswordProblem, isBreachedPassword, breachCheckEnabled, PASSWORD_MESSAGES, COMMON_PASSWORDS, MAX_BYTES } = require("../src/passwordPolicy");
const { loadConfig } = require("../src/config");

const code = (password, context) => findPasswordProblem(password, context)?.code ?? null;
const person = { name: "Leen El Baba", email: "leen.elbaba25@example.test" };
// Captures the log lines the logger writes while fn runs; anything else (the test reporter) passes through.
async function captureStdout(fn) {
  const original = process.stdout.write, lines = [];
  process.stdout.write = function (chunk, ...rest) {
    if (String(chunk).startsWith('{"time"')) { lines.push(String(chunk)); return true; }
    return original.call(this, chunk, ...rest);
  };
  try { await fn(); } finally { process.stdout.write = original; }
  return lines.join("");
}
const sha1 = (value) => crypto.createHash("sha1").update(value, "utf8").digest("hex").toUpperCase();
const rangeResponse = (body, status = 200) => ({ ok: status === 200, status, text: async () => body });

test("accepts 15 or more characters of any kind, with no forced character mixes", () => {
  for (const password of ["correct horse battery", "all lowercase words", "ALLUPPERCASEWORDS", "123456789012345678", "my cat sleeps on the sofa", "🌙🌟🌙🌟 sunny sky ☀️"]) {
    assert.equal(code(password, person), null, password);
  }
});

test("counts characters after NFKC normalization, so Arabic and emoji count one per character", () => {
  assert.equal(code("قطتي تحب الشمس"), "tooShort"); // 14 Arabic characters and spaces
  assert.equal(code("قطتي تحب الشمسَ"), null); // 15: the same sentence with one more mark
  assert.equal(code("ب".repeat(14)), "tooShort");
  assert.equal(code("ب".repeat(15)), null);
  assert.equal(code("😀".repeat(14)), "tooShort"); // 56 bytes but only 14 characters
  assert.equal(code("😀".repeat(15)), null);
  // "ﷺ" is one code point that NFKC expands to 18, so it is counted as 18 characters.
  assert.equal(code("ﷺ"), null);
  // A decomposed "é" (2 code points) is one character after normalization: 29 code points, 15 characters.
  assert.equal(code("é".repeat(13) + "x"), "tooShort");
  assert.equal(code("é".repeat(14) + "x"), null);
});

test("rejects passwords shorter than 15 characters (NIST SP 800-63B-4), and missing passwords", () => {
  for (const password of ["", "elevenchars", "Short1!Aa", "twelve chars", "thirteen char", "fourteen chars", undefined, null, 123456789012345]) {
    assert.equal(code(password), "tooShort", String(password));
  }
  assert.equal(code("fifteen letters"), null);
});

test("allows up to 128 characters in any script, counted after NFKC, and rejects longer", () => {
  assert.equal(code("a".repeat(128)), null);
  assert.equal(code("a".repeat(129)), "tooLong");
  assert.equal(code("ب".repeat(128)), null); // 2 bytes each: well past bcrypt's old 72-byte limit
  assert.equal(code("ب".repeat(129)), "tooLong");
  assert.equal(code("😀".repeat(128)), null); // 4 bytes each, 512 bytes in all
  assert.equal(code("😀".repeat(129)), "tooLong");
  // "é" typed as e + combining accent is 2 code points, but 1 character after NFKC.
  assert.equal(code("é".repeat(128)), null);
  // One ligature that NFKC expands to 18 characters: 8 of them are 144 characters.
  assert.equal(code("ﷺ".repeat(7)), null);
  assert.equal(code("ﷺ".repeat(8)), "tooLong");
});

test("rejects a huge input by its size first, without normalizing it", () => {
  assert.equal(MAX_BYTES, 1024);
  assert.equal(code("a" + "́".repeat(600)), "tooLong"); // 1201 bytes
  const huge = "x".repeat(5 * 1024 * 1024);
  const started = performance.now();
  assert.equal(code(huge), "tooLong");
  assert.ok(performance.now() - started < 100, "a 5 MB input is refused at once");
});

test("bundles at least 10,000 common passwords and blocks them ignoring case", () => {
  assert.ok(COMMON_PASSWORDS.size >= 10000, `only ${COMMON_PASSWORDS.size} entries`);
  for (const password of ["passwordpassword", "PASSWORDPASSWORD", "PasswordPassword", "1qaz2wsx3edc4rfv", "qwertyuiopasdfg", "111111111111111"]) {
    assert.equal(code(password), "common", password);
  }
});

test("blocks the user's name, the name part of their email, and the word Nabad", () => {
  assert.equal(code("leen loves the sea", person), "hasName");
  assert.equal(code("my friend BABA rocks", person), "hasName");
  assert.equal(code("leen.elbaba25 is me", { email: person.email }), "hasEmail");
  assert.equal(code("my code is elbaba25", { name: "Sam Rivers", email: person.email }), "hasEmail");
  assert.equal(code("ELBABA quiet garden", { email: "elbaba@example.test" }), "hasEmail");
  assert.equal(code("I love my nabad app", person), "hasSiteName");
  assert.equal(code("NABAD is wonderful", {}), "hasSiteName");
  // Name and email pieces under 3 characters are too common in ordinary words to block.
  assert.equal(code("elderberry jam pie", person), null);
  assert.equal(code("joyful morning walk", { name: "Jo", email: "jo@example.test" }), null);
  // Arabic names are checked too.
  assert.equal(code("ليلى تحب البحر كثيرا", { name: "ليلى" }), "hasName");
});

test("gives a specific plain-language message for each problem", () => {
  const messages = Object.values(PASSWORD_MESSAGES);
  assert.equal(new Set(messages).size, messages.length);
  assert.equal(PASSWORD_MESSAGES.tooLong, "Your password can be up to 128 characters. Please use a shorter one.");
  for (const message of messages) assert.doesNotMatch(message, /byte|utf|bcrypt|hash|unicode|account/i);
  assert.deepEqual(findPasswordProblem("short"), { code: "tooShort", message: PASSWORD_MESSAGES.tooShort });
});

test("breach check sends only the first 5 hash characters and matches the suffix locally", async () => {
  const password = "a perfectly ordinary sentence", digest = sha1(password);
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return rangeResponse(`0000000000000000000000000000000000A:3\r\n${digest.slice(5)}:12\r\n`); };
  assert.equal(await isBreachedPassword(password, { fetchImpl }), true);
  assert.equal(calls[0].url, "https://api.pwnedpasswords.com/range/" + digest.slice(0, 5));
  assert.equal(calls[0].options.headers["Add-Padding"], "true");
  assert.equal(calls[0].options.body, undefined);
  assert.ok(!JSON.stringify(calls).includes(digest.slice(5)) && !JSON.stringify(calls).includes(password));
  assert.equal(await isBreachedPassword("another fine sentence", { fetchImpl }), false);
});

test("breach check ignores padding lines with a count of 0", async () => {
  const password = "a perfectly ordinary sentence";
  assert.equal(await isBreachedPassword(password, { fetchImpl: async () => rangeResponse(`${sha1(password).slice(5)}:0\n`) }), false);
});

test("checkNewPassword rejects breached passwords with a clear message", async () => {
  const password = "a perfectly ordinary sentence";
  const fetchImpl = async () => rangeResponse(`${sha1(password).slice(5)}:40`);
  assert.deepEqual(await checkNewPassword(password, person, { breachCheck: true, fetchImpl }), { code: "breached", message: PASSWORD_MESSAGES.breached });
  assert.equal(await checkNewPassword("a different calm sentence", person, { breachCheck: true, fetchImpl }), null);
});

test("checkNewPassword skips the network for passwords that already fail a rule, and when the check is off", async () => {
  let called = 0;
  const fetchImpl = async () => { called++; return rangeResponse(""); };
  assert.equal((await checkNewPassword("passwordpassword", person, { breachCheck: true, fetchImpl })).code, "common");
  assert.equal(await checkNewPassword("a perfectly ordinary sentence", person, { breachCheck: false, fetchImpl }), null);
  assert.equal(called, 0);
});

// A fetch that never answers on its own: it only ends when the request's signal aborts, like a server that hangs.
const hangingFetch = (url, { signal }) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  signal.addEventListener("abort", () => reject(signal.reason));
});
// Replaces AbortSignal.timeout with one that fires on the next turn of the event loop instead of after
// real seconds, and records the time limit the code asked for. Tests stay instant and can't be slowed by load.
function instantTimeouts(t) {
  const requested = [];
  t.mock.method(AbortSignal, "timeout", (ms) => {
    requested.push(ms);
    const controller = new AbortController();
    setImmediate(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")));
    return controller.signal;
  });
  return requested;
}

test("if Have I Been Pwned is down or slow the password is allowed and only the failure type is logged", async (t) => {
  const password = "a perfectly ordinary sentence", digest = sha1(password);
  const failures = [
    ["server error", async () => rangeResponse("", 503), /"errorCode":"HTTP_503"/],
    ["network error", async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error("getaddrinfo"), { code: "ENOTFOUND" }) }); }, /"errorCode":"ENOTFOUND"/],
    ["timeout", hangingFetch, /"errorType":"TimeoutError"/],
  ];
  for (const [label, fetchImpl, expected] of failures) {
    await t.test(label, async (st) => {
      let result;
      // A hanging server still ends the check (the result below could not arrive otherwise).
      const requested = instantTimeouts(st);
      const output = await captureStdout(async () => { result = await checkNewPassword(password, person, { breachCheck: true, fetchImpl, requestId: "req-1" }); });
      assert.equal(result, null);
      assert.deepEqual(requested, [2000]);
      assert.match(output, /"event":"breach_check_failed"/);
      assert.match(output, /"requestId":"req-1"/);
      assert.match(output, expected);
      for (const secret of [password, digest, digest.slice(0, 5), digest.slice(5), digest.toLowerCase().slice(0, 5)]) assert.ok(!output.includes(secret), "log leaked " + secret);
    });
  }
});

test("breach check uses a 2-second timeout", async (t) => {
  // The limit the code asks for is checked directly, instead of timing a real 2-second wait.
  const requested = instantTimeouts(t);
  await assert.rejects(isBreachedPassword("a perfectly ordinary sentence", { fetchImpl: hangingFetch }), { name: "TimeoutError" });
  assert.deepEqual(requested, [2000]);
});

test("breach check is on by default, off in tests, and PWNED_PASSWORDS_CHECK overrides both", () => {
  assert.equal(breachCheckEnabled({ APP_ENV: "production" }), true);
  assert.equal(breachCheckEnabled({}), true);
  assert.equal(breachCheckEnabled({ NODE_ENV: "test" }), false);
  assert.equal(breachCheckEnabled({ APP_ENV: "production", PWNED_PASSWORDS_CHECK: "off" }), false);
  assert.equal(breachCheckEnabled({ NODE_ENV: "test", PWNED_PASSWORDS_CHECK: "on" }), true);
  const base = { MONGO_URI: "mongodb://localhost:27017", JWT_SECRET: "x".repeat(32) };
  assert.throws(() => loadConfig({ ...base, PWNED_PASSWORDS_CHECK: "yes" }), /PWNED_PASSWORDS_CHECK/);
  assert.doesNotThrow(() => loadConfig({ ...base, PWNED_PASSWORDS_CHECK: "off" }));
});
