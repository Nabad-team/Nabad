// The password rules as the signup and reset-password routes apply them. Every request comes from its own
// client IP and (by default) its own address, so the real signup and reset rate limits stay on without capping
// how much is covered.
const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createTestMongo } = require("./helpers/testMongo");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const User = require("../src/models/User");
const { PASSWORD_MESSAGES } = require("../src/passwordPolicy");
const { verifyPassword } = require("../src/passwordHashing");
const { TEST_PROXY_SECRET, asVisitor } = require("./helpers/proxyHeaders");
let mongod, server, base, ip = 0;
const goodPassword = "my cat sleeps on the sofa";
before(async () => {
  Object.assign(process.env, { NODE_ENV: "test", APP_ENV: "test", JWT_SECRET: crypto.randomBytes(32).toString("hex"), CLIENT_ORIGIN: "http://localhost:3000", API_PROXY_SECRET: TEST_PROXY_SECRET });
  mongod = await createTestMongo();
  process.env.MONGO_URI = mongod.getUri();
  await mongoose.connect(process.env.MONGO_URI);
  await User.init();
  const { createApp } = require("../src/app");
  server = createApp().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
}, { timeout: 240000 });
after(async () => { server?.close(); await mongoose.disconnect(); await mongod?.stop(); delete process.env.API_PROXY_SECRET; delete process.env.PWNED_PASSWORDS_CHECK; });
beforeEach(async () => { await User.deleteMany({}); delete process.env.PWNED_PASSWORDS_CHECK; });
async function post(path, body) {
  const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: process.env.CLIENT_ORIGIN, ...asVisitor(`198.51.100.${++ip}`) }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
// A new address each time by default: sign-up allows 3 tries per address an hour (src/routes/auth.js), and these
// tests are about the password rules, not that limit.
let signups = 0;
const signup = (password, name = "Sam Rivers", email = `sam.rivers.${++signups}@example.test`) => post("/auth/signup", { name, email, password });
// A user with a valid reset link; returns the link token.
async function resetLink({ name = "Sam Rivers", email = "sam.rivers@example.test", passwordHash } = {}) {
  const token = crypto.randomBytes(32).toString("hex");
  await User.create({ name, email, passwordHash: passwordHash || await bcrypt.hash("old password here", 4), resetPasswordTokenHash: crypto.createHash("sha256").update(token).digest("hex"), resetPasswordExpires: new Date(Date.now() + 60000) });
  return token;
}
const rejected = [
  ["too short", "short pass", "tooShort"],
  ["14 characters, one under the minimum of 15", "fourteen chars", "tooShort"],
  ["Leen's old 'strong' rule-follower that is too short", "Short1!Aa", "tooShort"],
  ["longer than 128 characters", "a".repeat(129), "tooLong"],
  ["longer than 128 characters in Arabic", "ب".repeat(129), "tooLong"],
  ["common", "passwordpassword", "common"],
  ["common in a different case", "PassWordPassWord", "common"],
  ["contains the name", "sam likes long walks", "hasName"],
  ["contains the email name", "sam.rivers loves tea", "hasEmail"],
  ["contains Nabad", "my nabad heart app", "hasSiteName"],
];

for (const [label, password, code] of rejected) {
  test(`signup rejects a password that is ${label}`, async () => {
    // For the email case the name differs from the email, so the name check does not catch it first.
    const result = await signup(password, code === "hasEmail" ? "Pat Kim" : "Sam Rivers");
    assert.deepEqual(result, { status: 400, body: { error: PASSWORD_MESSAGES[code] } });
    assert.equal(await User.countDocuments(), 0);
  });
}

test("signup accepts long passphrases with spaces, Arabic, and emoji, and no forced character mixes", async () => {
  for (const [i, password] of [goodPassword, "قطتي تحب الشمس كثيرا", "🌙 quiet evening 🌟", "ALL CAPS NO DIGITS", "a".repeat(128), "ب".repeat(128)].entries()) {
    const result = await signup(password, "Pat Kim", `pat${i}@example.test`);
    assert.equal(result.status, 201, password);
    assert.equal((await verifyPassword((await User.findOne({ email: `pat${i}@example.test` })).passwordHash, password)).ok, true);
  }
});

test("signup reports the password problem without revealing whether the email has an account", async () => {
  await User.create({ name: "Taken", email: "taken@example.test", passwordHash: await bcrypt.hash(goodPassword, 4) });
  const result = await signup("passwordpassword", "Pat Kim", "taken@example.test");
  assert.deepEqual(result, { status: 400, body: { error: PASSWORD_MESSAGES.common } });
});

test("signup rejects a breached password and still sends Have I Been Pwned only 5 hash characters", async () => {
  process.env.PWNED_PASSWORDS_CHECK = "on";
  const digest = crypto.createHash("sha1").update(goodPassword).digest("hex").toUpperCase();
  const realFetch = globalThis.fetch, ranges = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    if (!String(url).startsWith("https://api.pwnedpasswords.com/")) return realFetch(url, options);
    ranges.push(String(url));
    return new Response(`${digest.slice(5)}:7\n`);
  });
  try {
    const result = await signup(goodPassword, "Pat Kim", "pat@example.test");
    assert.deepEqual(result, { status: 400, body: { error: PASSWORD_MESSAGES.breached } });
    assert.deepEqual(ranges, ["https://api.pwnedpasswords.com/range/" + digest.slice(0, 5)]);
    assert.equal((await signup("a calm and different sentence", "Pat Kim", "pat@example.test")).status, 201);
  } finally { mock.restoreAll(); }
});

test("signup still works when Have I Been Pwned is down", async () => {
  process.env.PWNED_PASSWORDS_CHECK = "on";
  const realFetch = globalThis.fetch;
  mock.method(globalThis, "fetch", async (url, options) => String(url).startsWith("https://api.pwnedpasswords.com/") ? new Response("", { status: 503 }) : realFetch(url, options));
  try { assert.equal((await signup(goodPassword, "Pat Kim", "pat@example.test")).status, 201); } finally { mock.restoreAll(); }
});

for (const [label, password, code] of rejected) {
  test(`reset-password rejects a password that is ${label} and keeps the link usable`, async () => {
    const token = await resetLink(code === "hasEmail" ? { name: "Pat Kim" } : {});
    assert.deepEqual(await post("/auth/reset-password", { token, password }), { status: 400, body: { error: PASSWORD_MESSAGES[code] } });
    assert.equal((await post("/auth/reset-password", { token, password: goodPassword })).status, 200);
  });
}

test("reset-password checks the link before the password, so it says nothing about other accounts", async () => {
  await resetLink();
  for (const password of ["sam likes long walks", goodPassword]) {
    assert.deepEqual(await post("/auth/reset-password", { token: "f".repeat(64), password }), { status: 400, body: { error: "This reset link is invalid or expired. Request a new one." } });
  }
});

test("signup takes exactly 15 characters and refuses 14 (NIST SP 800-63B-4)", async () => {
  assert.deepEqual(await signup("fourteen chars", "Pat Kim", "pat.kim.14@example.test"), { status: 400, body: { error: PASSWORD_MESSAGES.tooShort } });
  assert.equal(PASSWORD_MESSAGES.tooShort, "Your password needs at least 15 characters. A short sentence works great.");
  const accepted = await signup("fifteen letters", "Pat Kim", "pat.kim.15@example.test");
  assert.equal(accepted.status, 201);
  assert.equal((await verifyPassword((await User.findOne({ email: "pat.kim.15@example.test" })).passwordHash, "fifteen letters")).ok, true);
});

test("sign-in never checks the length: accounts with 12, 13 or 14-character passwords from the old minimum still sign in", async () => {
  const { hashPassword } = require("../src/passwordHashing");
  // Argon2id hashes, as accounts created under the 12-character rule have them today (the demo account included).
  for (const [i, oldPassword] of ["twelve chars", "thirteen char", "fourteen chars"].entries()) {
    assert.equal(PASSWORD_MESSAGES.tooShort, (await signup(oldPassword, "Pat Kim", `new${i}@example.test`)).body.error, "new passwords this short are refused");
    await User.create({ name: "Old User", email: `short${i}@example.test`, passwordHash: await hashPassword(oldPassword), emailVerified: true });
    const login = await post("/auth/login", { email: `short${i}@example.test`, password: oldPassword });
    assert.equal(login.status, 200, oldPassword);
    assert.equal(login.body.user.email, `short${i}@example.test`);
    // A wrong password of the same length is still just a wrong password, not a length message.
    const wrong = await post("/auth/login", { email: `short${i}@example.test`, password: oldPassword.toUpperCase() });
    assert.deepEqual(wrong, { status: 401, body: { error: "Invalid email or password." } });
  }
});

test("existing users keep signing in with passwords from the old rules", async () => {
  for (const [i, oldPassword] of ["eightch1", "NoSymbol12345", "password1234"].entries()) {
    await User.create({ name: "Old User", email: `old${i}@example.test`, passwordHash: await bcrypt.hash(oldPassword, 4) });
    const login = await post("/auth/login", { email: `old${i}@example.test`, password: oldPassword });
    assert.equal(login.status, 200, oldPassword);
    assert.equal(login.body.user.email, `old${i}@example.test`);
  }
});
