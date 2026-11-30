const { test, before, after, beforeEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createTestMongo } = require("./helpers/testMongo");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const nodemailer = require("nodemailer");
const User = require("../src/models/User");
const passwordHashing = require("../src/passwordHashing");
const lockout = require("../src/passwordLockout");
const { TEST_PROXY_SECRET, asVisitor } = require("./helpers/proxyHeaders");

// Per-account password sign-in lock (src/passwordLockout.js): 5 consecutive wrong passwords lock password sign-in
// for 15, then 30, then 60 minutes (capped), from any network, without revealing that the account exists or is locked.
let mongod, server, base, sent = [];
const EMAIL = "owner@example.test";
const PASSWORD = "Lockout test password 123!";
const WRONG = "not the right password 456";
const MINUTE = 60 * 1000;
const GENERIC = { error: "Invalid email or password." };
const ALERT_SUBJECT = "Password sign-in paused on your Nabad account";

before(async () => {
  process.env.NODE_ENV = "test";
  process.env.APP_ENV = "test";
  process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.CLIENT_ORIGIN = "http://localhost:3000";
  // Each request comes from a new address, so the per-IP and per-account-and-IP limiters never step in: the lock must
  // hold on its own, as it would against an attacker rotating IPs.
  process.env.API_PROXY_SECRET = TEST_PROXY_SECRET;
  for (const key of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"]) process.env[key] = "test";
  mock.method(nodemailer, "createTransport", () => ({ sendMail: async (message) => { sent.push(message); } }));
  mongod = await createTestMongo();
  process.env.MONGO_URI = mongod.getUri();
  await mongoose.connect(process.env.MONGO_URI);
  await User.init();
  await passwordHashing.dummyHashes();
  const { createApp } = require("../src/app");
  server = createApp().listen(0, "127.0.0.1");
  delete process.env.API_PROXY_SECRET;
  await new Promise(resolve => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
}, { timeout: 240000 });
after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});
beforeEach(async () => {
  await User.deleteMany({});
  sent = [];
});

let visitor = 0;
async function request(method, path, body) {
  visitor += 1;
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", Origin: process.env.CLIENT_ORIGIN, ...asVisitor(`203.0.${Math.floor(visitor / 250) % 250}.${visitor % 250}`) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, contentType: response.headers.get("content-type"), cookie: response.headers.get("set-cookie") || "" };
}
const account = async (fields = {}) => User.create({ name: "Owner", email: EMAIL, passwordHash: await bcrypt.hash(PASSWORD, 4), emailVerified: true, ...fields });
const login = (password = PASSWORD, email = EMAIL) => request("POST", "/auth/login", { email, password });
const wrongPasswords = async (n, email = EMAIL) => { const results = []; for (let i = 0; i < n; i++) results.push(await login(WRONG, email)); return results; };
const alerts = (email = EMAIL) => sent.filter((m) => m.to === email && m.subject === ALERT_SUBJECT);
const saved = () => User.findOne({ email: EMAIL });
// Ends the current lock, as if its time had passed. Only lockUntil changes; the counter stays.
const expireLock = () => User.updateOne({ email: EMAIL }, { $set: { lockUntil: new Date(Date.now() - 1000) } });
const lockMinutes = async () => Math.round(((await saved()).lockUntil.getTime() - Date.now()) / MINUTE);
const signedIn = (response) => response.status === 200 && /accessToken=/.test(response.cookie);

// Captures the JSON log lines written while fn runs.
async function captureLogs(fn) {
  const lines = [], write = process.stdout.write;
  process.stdout.write = (chunk, ...rest) => { lines.push(String(chunk)); return write.call(process.stdout, chunk, ...rest); };
  try { await fn(); } finally { process.stdout.write = write; }
  return lines.join("");
}

test("each wrong password adds one to the account's count, without a lock before 5", async () => {
  await account();
  const results = await wrongPasswords(4);
  for (const result of results) assert.deepEqual([result.status, result.body], [401, GENERIC]);
  const user = await saved();
  assert.equal(user.failedLoginAttempts, 4);
  assert.equal(user.lockUntil, null);
  assert.equal(alerts().length, 0);
  assert.ok(signedIn(await login()), "4 wrong passwords don't lock");
});

test("the 5th consecutive wrong password locks password sign-in for 15 minutes and sends one alert", async () => {
  await account();
  let results;
  const logs = await captureLogs(async () => { results = await wrongPasswords(5); });
  assert.deepEqual([results[4].status, results[4].body], [401, GENERIC], "the lock isn't announced in the reply");
  const user = await saved();
  assert.equal(user.failedLoginAttempts, 5);
  assert.equal(await lockMinutes(), 15);

  assert.equal(alerts().length, 1);
  const [alert] = alerts();
  assert.match(alert.text, /paused/);
  assert.match(alert.text, /http:\/\/localhost:3000\/forgot-password/);
  for (const secret of [WRONG, PASSWORD, "5", "15"]) assert.ok(!alert.text.includes(secret) && !alert.subject.includes(secret), `the alert doesn't contain ${secret}`);
  assert.match(logs, /"password_signin_locked"/);
  assert.ok(!logs.includes(WRONG) && !logs.includes(PASSWORD), "no password in the logs");
  assert.ok(!/failedLoginAttempts|attempts":/.test(logs), "no attempt count in the logs");

  // During the lock the right password is refused with the same answer, and nothing is counted or reset.
  const right = await login();
  assert.deepEqual([right.status, right.body, right.cookie], [401, GENERIC, ""]);
  assert.equal((await saved()).failedLoginAttempts, 5);
});

test("locks escalate 15, 30, 60 minutes and stay capped at 60", async () => {
  await account();
  const minutes = [];
  for (let lock = 1; lock <= 5; lock++) {
    await wrongPasswords(5);
    minutes.push(await lockMinutes());
    await expireLock();
  }
  assert.deepEqual(minutes, [15, 30, 60, 60, 60]);
  assert.equal((await saved()).failedLoginAttempts, 25);
  assert.equal(alerts().length, 5, "one alert per lock");
  assert.deepEqual([5, 10, 15, 20, 25, 1000].map((n) => lockout.lockMsFor(n) / MINUTE), [15, 30, 60, 60, 60, 60]);
  assert.equal(lockout.lockMsFor(4), 0);
});

test("the count survives a lock expiring: the next lock comes after 5 more, not 1", async () => {
  await account();
  await wrongPasswords(5);
  await expireLock();
  assert.equal((await saved()).failedLoginAttempts, 5, "not cleared when the lock ends");

  await wrongPasswords(4);
  const user = await saved();
  assert.equal(user.failedLoginAttempts, 9);
  assert.ok(user.lockUntil.getTime() < Date.now(), "4 more don't lock");
  await wrongPasswords(1);
  assert.equal(await lockMinutes(), 30, "the 10th starts the second, longer lock");
});

test("a successful password sign-in sets the count and the lock level back to 0", async () => {
  await account();
  await wrongPasswords(5);
  await expireLock();
  await wrongPasswords(4);
  assert.ok(signedIn(await login()), "after the lock ends, the right password signs in");
  const user = await saved();
  assert.equal(user.failedLoginAttempts, 0);
  assert.equal(user.lockUntil, null);

  await wrongPasswords(5);
  assert.equal(await lockMinutes(), 15, "the next lock starts again at 15 minutes");
});

test("a completed password reset sets the count and the lock level back to 0, and ends the lock", async () => {
  await account();
  await wrongPasswords(5);
  await expireLock();
  await wrongPasswords(5);
  assert.equal(await lockMinutes(), 30);

  const token = crypto.randomBytes(32).toString("hex");
  await User.updateOne({ email: EMAIL }, { $set: { resetPasswordTokenHash: crypto.createHash("sha256").update(token).digest("hex"), resetPasswordExpires: new Date(Date.now() + MINUTE) } });
  const newPassword = "Brand new reset password 789!";
  assert.equal((await request("POST", "/auth/reset-password", { token, password: newPassword })).status, 200);
  const user = await saved();
  assert.equal(user.failedLoginAttempts, 0);
  assert.equal(user.lockUntil, null);
  assert.ok(signedIn(await login(newPassword)), "the reset ends the lock");

  await wrongPasswords(5);
  assert.equal(await lockMinutes(), 15, "back to the first level");
});

test("the count lives in the database: it persists when the module is loaded again", async () => {
  const user = await account();
  for (let i = 0; i < 4; i++) assert.equal(await lockout.recordFailedPassword(user._id), false);
  const path = require.resolve("../src/passwordLockout");
  delete require.cache[path];
  const reloaded = require("../src/passwordLockout");
  assert.notEqual(reloaded, lockout, "a fresh copy of the module, with no state carried over in memory");
  assert.equal(await reloaded.recordFailedPassword(user._id), true, "the 5th after a reload still starts the lock");
  assert.ok(reloaded.isPasswordLocked(await saved()));
});

test("a locked account, a wrong password and an unknown email get identical replies", async () => {
  await account();
  await User.create({ name: "Other", email: "other@example.test", passwordHash: await bcrypt.hash(PASSWORD, 4) });
  await wrongPasswords(5);
  assert.ok(lockout.isPasswordLocked(await saved()));

  const lockedWrong = await login(WRONG);
  const lockedRight = await login();
  const wrongPassword = await login(WRONG, "other@example.test");
  const unknownEmail = await login(WRONG, "nobody@example.test");
  const shape = (r) => ({ status: r.status, body: r.body, contentType: r.contentType, cookie: r.cookie });
  assert.deepEqual(shape(lockedWrong), shape(wrongPassword));
  assert.deepEqual(shape(lockedRight), shape(wrongPassword));
  assert.deepEqual(shape(unknownEmail), shape(wrongPassword));
  assert.deepEqual(shape(wrongPassword), { status: 401, body: GENERIC, contentType: "application/json; charset=utf-8", cookie: "" });
});

test("a locked account still goes through the full password-hash check before answering", async () => {
  await account();
  await wrongPasswords(5);
  const real = passwordHashing.verifyPassword;
  const checked = [];
  const spy = mock.method(passwordHashing, "verifyPassword", async (storedHash, password) => {
    checked.push({ storedHash, password });
    return real(storedHash, password);
  });
  try {
    assert.deepEqual((await login(WRONG)).body, GENERIC);
    assert.deepEqual((await login()).body, GENERIC);
    assert.equal(spy.mock.callCount(), 2);
    const { passwordHash } = await saved();
    assert.deepEqual(checked, [{ storedHash: passwordHash, password: WRONG }, { storedHash: passwordHash, password: PASSWORD }], "against the account's own hash");
    // The unknown-email path does the same (dummy-hash) work.
    assert.deepEqual((await login(WRONG, "nobody@example.test")).body, GENERIC);
    assert.equal(spy.mock.callCount(), 3);
  } finally {
    spy.mock.restore();
  }
});

test("one alert per lock: wrong passwords during a lock send nothing more and aren't counted", async () => {
  await account();
  await wrongPasswords(5);
  await wrongPasswords(7);
  assert.equal(alerts().length, 1);
  assert.equal((await saved()).failedLoginAttempts, 5);
  await expireLock();
  await wrongPasswords(5);
  assert.equal(alerts().length, 2, "the next lock sends its own alert");
});

test("wrong passwords at the same moment around the 5th are each counted once and start exactly one lock", async () => {
  const user = await account();

  // Through the route: from 3, eight at once. Two reach 4 and 5; the rest arrive after the lock started.
  await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 3 } });
  const results = await Promise.all(Array.from({ length: 8 }, () => login(WRONG)));
  for (const result of results) assert.deepEqual([result.status, result.body], [401, GENERIC]);
  assert.equal((await saved()).failedLoginAttempts, 5, "no double counting past the lock");
  assert.equal(await lockMinutes(), 15);
  assert.equal(alerts().length, 1);

  // Directly, many at once from 0 and then from 5 after the lock ends: each lock is started exactly once.
  await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockUntil: null } });
  const first = await Promise.all(Array.from({ length: 20 }, () => lockout.recordFailedPassword(user._id)));
  assert.equal(first.filter(Boolean).length, 1);
  assert.equal((await saved()).failedLoginAttempts, 5);
  await expireLock();
  const second = await Promise.all(Array.from({ length: 20 }, () => lockout.recordFailedPassword(user._id)));
  assert.equal(second.filter(Boolean).length, 1, "the 10th isn't skipped");
  assert.equal((await saved()).failedLoginAttempts, 10);
  assert.equal(await lockMinutes(), 30);
});

test("a correct password racing a wrong one that starts a lock is refused", async () => {
  const user = await account();
  await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 4 } });
  assert.equal(await lockout.recordFailedPassword(user._id), true);
  assert.equal(await lockout.clearFailedPasswords(user._id), false, "the reset doesn't undo a lock that started meanwhile");
  assert.equal((await saved()).failedLoginAttempts, 5);
});

test("the existing rate limits are unchanged: 20 per account and network per 15 minutes", async () => {
  await account();
  const sameNetwork = { "Content-Type": "application/json", Origin: process.env.CLIENT_ORIGIN, ...asVisitor("192.0.2.77") };
  const statuses = [];
  for (let i = 0; i < 21; i++) {
    const response = await fetch(base + "/auth/login", { method: "POST", headers: sameNetwork, body: JSON.stringify({ email: "limits@example.test", password: WRONG }) });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(401));
  assert.equal(statuses[20], 429);
});
