const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const validator = require("validator");
const rateLimit = require("../rateLimit");
const crypto = require("crypto");
const User = require("../models/User");
const { checkNewPassword, findPasswordProblem, MAX_BYTES: MAX_PASSWORD_BYTES } = require("../passwordPolicy");
const passwordHashing = require("../passwordHashing");
const { hashPassword, checkUserPassword } = passwordHashing;
const { requireAuth } = require("../middleware/authMiddleware");
const { signAccessToken, setAuthCookie } = require("../session");
const { sessionConfig } = require("../sessionConfig");
const { cookieOptions, twoFactorOnSignup, TRUSTED_DEVICE_COOKIE, trustedDeviceCookieOptions } = require("../config");
const { logEvent, logError } = require("../logger");
const { UserError, sendError } = require("../userError");
const { mailer, logEmailFailure, sendInBackground, sendEmail } = require("../email");
const { hashCode, codeMatches, isLocked, lockedError, recordWrongCode, reserveCodeSend, lockoutAlert } = require("../twoFactorProtection");
const { isPasswordLocked, recordFailedPassword, clearFailedPasswords, passwordLockAlert } = require("../passwordLockout");
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

const router = express.Router();
const TWO_FACTOR_CODE_TTL_MS = 10 * 60 * 1000;
const TWO_FACTOR_RESEND_MS = 60 * 1000;
const TWO_FACTOR_MAX_ATTEMPTS = 5;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const VERIFY_RESEND_MS = 60 * 1000;
const GOOGLE_2FA_MESSAGE = "Google accounts are protected by Google sign-in and do not use email codes.";
const TRUSTED_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_TRUSTED_DEVICES = 10;

// Sign-in, 2FA codes and email verification count per account AND network (client IP): many people share one
// public IP on a campus or mobile network, and one person's typos must not lock everyone else out. A higher cap per
// IP still stops one network trying many accounts. On top of these, each account's password sign-in locks itself
// after 5 consecutive wrong passwords, from any network (passwordLockout.js).
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_PER_IP_CAP = 200;
function accountKey(req) {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (email) return `email:${email.slice(0, 254)}`;
  // A 2FA challenge or a session cookie names its account. Only used as a counter key, so not verified here;
  // the route verifies it. A forged one only gets its own counter, still under the per-IP cap.
  for (const token of [req.body?.challenge, req.cookies?.accessToken]) {
    const sub = typeof token === "string" ? jwt.decode(token)?.sub : null;
    if (typeof sub === "string" && /^[a-f0-9]{24}$/i.test(sub)) return `user:${sub.toLowerCase()}`;
  }
  return "none";
}
const byAccountAndIp = (req) => `${req.clientIp || "unknown"}|${accountKey(req)}`;
const authIpCap = rateLimit({ windowMs: AUTH_WINDOW_MS, max: AUTH_PER_IP_CAP, message: { error: "Too many attempts from this network. Try again later." } });
const loginLimiter = [authIpCap, rateLimit({ windowMs: AUTH_WINDOW_MS, max: 20, keyGenerator: byAccountAndIp, message: { error: "Too many login attempts. Try again later." } })];
const codeLimiter = [authIpCap, rateLimit({ windowMs: AUTH_WINDOW_MS, max: 20, keyGenerator: byAccountAndIp, message: { error: "Too many verification attempts. Try again later." } })];
// Sign-up and password reset send email, so they are strict per email address (whatever the network, so nobody can
// flood one inbox) and have a higher cap per network, so a whole class on one campus IP can sign up at the demo.
// The network caps also bound how much of the shared Brevo budget (300 emails a day) one network can use.
const HOUR_MS = 60 * 60 * 1000;
const SIGNUP_PER_EMAIL = 3;
const SIGNUP_PER_NETWORK = 60;
const RESET_PER_EMAIL = 3;
const RESET_PER_NETWORK = 30;
const byEmail = (req) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
  return email ? `email:${email}` : `none:${req.clientIp || "unknown"}`;
};
const signupLimiter = [
  rateLimit({ windowMs: HOUR_MS, max: SIGNUP_PER_NETWORK, message: { error: "Too many sign-ups from this network. Try again later." } }),
  rateLimit({ windowMs: HOUR_MS, max: SIGNUP_PER_EMAIL, keyGenerator: byEmail, message: { error: "Too many signup attempts. Try again later." } }),
];
const resetNetworkCap = rateLimit({ windowMs: HOUR_MS, max: RESET_PER_NETWORK, message: { error: "Too many reset attempts from this network. Try again later." } });
const forgotLimiter = [resetNetworkCap,
  rateLimit({ windowMs: HOUR_MS, max: RESET_PER_EMAIL, keyGenerator: byEmail, message: { error: "Too many reset attempts. Try again later." } })];
// Setting the new password carries a reset token, not an email: the network cap only (the token itself can't be guessed).
const resetLimiter = [resetNetworkCap];
const verifyLimiter = [authIpCap, rateLimit({ windowMs: AUTH_WINDOW_MS, max: 20, keyGenerator: byAccountAndIp, message: { error: "Too many verification attempts. Try again later." } })];
const googleLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: { error: "Too many Google sign-in attempts. Try again later." } });

function hash(value) { return crypto.createHash("sha256").update(String(value)).digest("hex"); }
function generateTwoFactorCode() { return crypto.randomInt(0, 1000000).toString().padStart(6, "0"); }
async function issueTwoFactorCode(req, user) {
  const now = Date.now();
  if (user.twoFactorCodeLastSent && now - user.twoFactorCodeLastSent.getTime() < TWO_FACTOR_RESEND_MS) {
    const retryAfter = Math.ceil((TWO_FACTOR_RESEND_MS - (now - user.twoFactorCodeLastSent.getTime())) / 1000);
    throw new UserError("Please wait before requesting another verification code.", 429, { retryAfter });
  }
  const transport = mailer();
  // At most 5 codes per account per hour, resends included (throws a 429 saying when the next is possible).
  await reserveCodeSend(user._id);
  const code = generateTwoFactorCode();
  // A keyed hash (HMAC) of the code: never the code itself, and never logged.
  const fields = { twoFactorCodeHash: hashCode(code), twoFactorCodeExpires: new Date(now + TWO_FACTOR_CODE_TTL_MS), twoFactorCodeAttempts: 0, twoFactorCodeLastSent: new Date(now) };
  await User.updateOne({ _id: user._id }, { $set: fields });
  Object.assign(user, fields);
  sendInBackground(req, transport, {
    from: process.env.MAIL_FROM || process.env.EMAIL_FROM,
    to: user.email,
    subject: "Your Nabad verification code",
    text: "Your Nabad verification code is " + code + ". It expires in 10 minutes and can be used only once."
  });
}
// ---- Email verification (story #2) ----
// A random 32-byte token goes in the emailed link; the database keeps only its hash and an expiry.
// Creating a new token overwrites the old hash, so only the most recent link works.
function newEmailVerifyToken() {
  const token = crypto.randomBytes(32).toString("hex");
  return { token, fields: { emailVerifyTokenHash: hash(token), emailVerifyExpires: new Date(Date.now() + VERIFY_TOKEN_TTL_MS), emailVerifyLastSent: new Date() } };
}
function verificationMessage(email, token) {
  const origin = process.env.CLIENT_ORIGIN || "http://localhost:3000";
  return {
    from: process.env.MAIL_FROM || process.env.EMAIL_FROM, to: email, subject: "Verify your Nabad email",
    text: "Welcome to Nabad. Confirm that this is your email address by opening this link within 24 hours: " + origin + "/verify-email?token=" + token + "\n\nIf you did not create a Nabad account, you can ignore this email.",
  };
}
// Never blocks or fails the request: if email is not configured the user can resend later.
function sendVerificationEmail(req, email, token) {
  let transport;
  try { transport = mailer(); } catch (err) { logEvent("verification_email_not_sent", { requestId: req.requestId, reason: "email_not_configured" }); return; }
  sendInBackground(req, transport, verificationMessage(email, token));
}

function twoFactorChallenge(user) {
  return jwt.sign({ sub: user._id, purpose: "2fa", ver: user.authVersion || 0 }, process.env.JWT_SECRET, { expiresIn: "10m" });
}
// True when the request carries a remembered-device token for this user that has not expired.
function isTrustedDevice(user, token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const candidate = Buffer.from(hash(token));
  return (user.trustedDevices || []).some((device) => device.expiresAt > new Date() && crypto.timingSafeEqual(Buffer.from(device.tokenHash), candidate));
}
// Stores a hash of a new random token (keeping the newest MAX_TRUSTED_DEVICES) and gives the browser the token.
async function rememberDevice(user, res) {
  const token = crypto.randomBytes(32).toString("hex");
  await User.updateOne({ _id: user._id }, { $pull: { trustedDevices: { expiresAt: { $lte: new Date() } } } });
  await User.updateOne({ _id: user._id }, { $push: { trustedDevices: { $each: [{ tokenHash: hash(token), expiresAt: new Date(Date.now() + TRUSTED_DEVICE_TTL_MS) }], $sort: { expiresAt: 1 }, $slice: -MAX_TRUSTED_DEVICES } } });
  res.cookie(TRUSTED_DEVICE_COOKIE, token, { ...trustedDeviceCookieOptions(), maxAge: TRUSTED_DEVICE_TTL_MS });
}
// The security alert when a password sign-in lock begins (recordFailedPassword returns true once per lock).
function alertPasswordLock(req, user) {
  logEvent("password_signin_locked", { requestId: req.requestId, userId: String(user._id) });
  sendEmail(req, passwordLockAlert(user), "password_lock_alert_not_sent");
}
// Starts the security alert when a lockout begins (recordWrongCode returns true once per lockout).
function alertLockout(req, user) {
  logEvent("two_factor_locked", { requestId: req.requestId, userId: String(user._id) });
  let transport;
  try { transport = mailer(); } catch (err) { logEvent("lockout_alert_not_sent", { requestId: req.requestId, reason: "email_not_configured" }); return; }
  sendInBackground(req, transport, lockoutAlert(user));
}
const INVALID_CHALLENGE = "Invalid verification challenge.";
// The account a 2FA challenge (from login) is for, or a UserError in plain words: never the JWT library's own
// message ("jwt malformed", "jwt expired"), which is logged instead.
async function readChallenge(req, challenge) {
  if (typeof challenge !== "string" || !challenge) throw new UserError(INVALID_CHALLENGE, 401);
  let payload;
  try {
    payload = jwt.verify(challenge, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (error) {
    logError(req, error);
    if (error.name === "TokenExpiredError") throw new UserError("This sign-in has expired. Please sign in again.", 401);
    throw new UserError(INVALID_CHALLENGE, 401);
  }
  if (payload.purpose !== "2fa" || typeof payload.sub !== "string" || !mongoose.isValidObjectId(payload.sub)) throw new UserError(INVALID_CHALLENGE, 401);
  const user = await User.findById(payload.sub);
  if (!user || (payload.ver || 0) !== (user.authVersion || 0) || !user.twoFactorEnabled) throw new UserError(INVALID_CHALLENGE, 401);
  return user;
}
async function completeTwoFactor(req, challenge, code, res, remember) {
  const user = await readChallenge(req, challenge);
  // While locked, no code is checked at all, not even a correct one.
  if (isLocked(user)) throw lockedError();
  if (!user.twoFactorCodeHash || !user.twoFactorCodeExpires) throw new UserError("Invalid or expired verification code.", 401);
  if (user.twoFactorCodeExpires.getTime() <= Date.now()) {
    user.twoFactorCodeHash = null; user.twoFactorCodeExpires = null; user.twoFactorCodeAttempts = 0; await user.save();
    throw new UserError("This verification code has expired. Request a new code.", 401);
  }
  if (!codeMatches(code, user.twoFactorCodeHash)) {
    // Each code is cancelled after 5 wrong tries; across all codes, 10 wrong in an hour lock the account's 2FA step.
    const attempts = (user.twoFactorCodeAttempts || 0) + 1;
    const cancelled = attempts >= TWO_FACTOR_MAX_ATTEMPTS;
    await User.updateOne({ _id: user._id }, { $set: cancelled ? { twoFactorCodeHash: null, twoFactorCodeExpires: null, twoFactorCodeAttempts: 0 } : { twoFactorCodeAttempts: attempts } });
    if (await recordWrongCode(user._id)) {
      alertLockout(req, user);
      throw lockedError();
    }
    if (cancelled) throw new UserError("Too many incorrect attempts. This verification code has been cancelled. Request a new code.", 401);
    throw new UserError("Invalid verification code.", 401);
  }
  const candidate = hashCode(code);
  const verifiedUser = await User.findOneAndUpdate(
    // Not locked in the meantime by another request (checked in the same atomic update).
    { _id: user._id, authVersion: user.authVersion || 0, twoFactorEnabled: true, twoFactorCodeHash: candidate, twoFactorCodeExpires: { $gt: new Date() }, $or: [{ twoFactorLockedUntil: null }, { twoFactorLockedUntil: { $lte: new Date() } }] },
    // The code was emailed to this address, so entering it also proves the user owns the email.
    // Signing in successfully also starts the wrong-code count again.
    { $set: { twoFactorCodeHash: null, twoFactorCodeExpires: null, twoFactorCodeAttempts: 0, twoFactorCodeLastSent: null, emailVerified: true, twoFactorFailedAttempts: [] } },
    { new: true }
  );
  if (!verifiedUser) throw new UserError("Invalid or expired verification code.", 401);
  if (remember === true) await rememberDevice(verifiedUser, res);
  setAuthCookie(res, signAccessToken(verifiedUser));
  return { id: verifiedUser._id, name: verifiedUser.name, email: verifiedUser.email };
}

async function exchangeGoogleCode(code) {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) throw new Error("Google sign-in is not configured.");
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, redirect_uri: process.env.GOOGLE_REDIRECT_URI, grant_type: "authorization_code" })
  });
  if (!tokenResponse.ok) throw new Error("Google authorization failed.");
  const tokens = await tokenResponse.json();
  const infoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: "Bearer " + tokens.access_token } });
  if (!infoResponse.ok) throw new Error("Unable to verify Google account.");
  const profile = await infoResponse.json();
  if (!profile.sub || !profile.email || profile.email_verified !== true) throw new Error("Google account email could not be verified.");
  if (!tokens.id_token) throw new Error("Google identity verification failed.");
  const tokenInfo = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(tokens.id_token));
  if (!tokenInfo.ok) throw new Error("Google identity verification failed.");
  const verified = await tokenInfo.json();
  if (verified.aud !== process.env.GOOGLE_CLIENT_ID || verified.sub !== profile.sub) throw new Error("Google identity verification failed.");
  return { googleId: profile.sub, email: profile.email.trim().toLowerCase(), name: String(profile.name || profile.email.split("@")[0]).trim() };
}

router.post("/signup", signupLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100 || typeof email !== "string" || typeof password !== "string") return res.status(400).json({ error: "Name, email, and password are required." });
    if (!validator.isEmail(email)) return res.status(400).json({ error: "Please provide a valid email." });
    const normalizedEmail = String(email).trim().toLowerCase();
    const weakPassword = findPasswordProblem(password, { name, email: normalizedEmail });
    if (weakPassword) return res.status(400).json({ error: weakPassword.message });
    if (await User.findOne({ email: normalizedEmail })) return res.status(409).json({ error: "An account with this email already exists." });
    // The breach check calls an outside service, so it runs only once the request could otherwise succeed.
    const breached = await checkNewPassword(password, { name, email: normalizedEmail }, { requestId: req.requestId });
    if (breached) return res.status(400).json({ error: breached.message });
    const verify = newEmailVerifyToken();
    const user = await User.create({ name: String(name).trim(), email: normalizedEmail, passwordHash: await hashPassword(password), twoFactorEnabled: twoFactorOnSignup(), ...verify.fields });
    setAuthCookie(res, signAccessToken(user));
    res.status(201).json({ user: { id: user._id, name: user.name, email: user.email, emailVerified: false } });
    // Sent after the response so a slow mail server never delays signup.
    return sendVerificationEmail(req, user.email, verify.token);
  } catch (err) { logError(req, err); if (err.code === 11000) return res.status(409).json({ error: "An account with this email already exists." }); return res.status(500).json({ error: "Something went wrong. Please try again." }); }
});

router.get("/google", googleLimiter, (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_REDIRECT_URI) return res.status(503).json({ error: "Google sign-in is not configured." });
  const state = crypto.randomBytes(24).toString("hex");
  res.cookie("googleOAuthState", state, { ...cookieOptions(), maxAge: 10 * 60 * 1000 });
  const params = new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: process.env.GOOGLE_REDIRECT_URI, response_type: "code", scope: "openid email profile", state, access_type: "online", prompt: "select_account" });
  return res.redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params.toString());
});

router.get("/google/callback", googleLimiter, async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!code || !state || state !== req.cookies?.googleOAuthState) return res.status(400).send("Google sign-in could not be verified.");
    res.clearCookie("googleOAuthState", cookieOptions());
    const profile = await exchangeGoogleCode(code);
    let user = await User.findOne({ googleId: profile.googleId });
    if (!user) {
      // Never link by email: signup does not prove email ownership, so a matching account may not belong to this Google user.
      const existing = await User.findOne({ email: profile.email }).select("googleId");
      if (existing) {
        logEvent("google_signin_refused", { requestId: req.requestId, reason: existing.googleId ? "google_id_conflict" : "email_exists", userId: String(existing._id) });
        return res.redirect(process.env.CLIENT_ORIGIN + "/login?error=" + (existing.googleId ? "google_signin_failed" : "google_account_exists"));
      }
      user = await User.create({ name: profile.name, email: profile.email, googleId: profile.googleId, authProvider: "google", emailVerified: true, passwordHash: await hashPassword(crypto.randomBytes(32).toString("hex")) });
    }
    // No email code here: Google has already verified the person, with its own 2-step verification.
    setAuthCookie(res, signAccessToken(user));
    return res.redirect(process.env.CLIENT_ORIGIN + "/dashboard");
  } catch (err) {
    logError(req, err);
    return res.redirect((process.env.CLIENT_ORIGIN || "http://localhost:3000") + "/login?error=google_signin_failed");
  }
});

router.post("/login", loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== "string" || !email || typeof password !== "string" || !password) return res.status(400).json({ error: "Email and password are required." });
    const genericError = { error: "Invalid email or password." };
    // Longer than any password can be: refused before any lookup or hashing, the same for every account.
    if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) return res.status(401).json(genericError);
    const user = await User.findOne({ email: String(email).trim().toLowerCase() });
    if (!user || isPasswordLocked(user)) {
      // An unknown email, or an account whose password sign-in is locked (passwordLockout.js): the same password
      // work as for a real account (passwordHashing.js) and the same answer as a wrong password, so neither the
      // reply nor its timing shows that the account exists or is locked. Nothing is counted or saved, and a
      // correct password is refused too.
      await passwordHashing.verifyPassword(user?.passwordHash, password);
      return res.status(401).json(genericError);
    }
    // An old bcrypt hash is replaced with Argon2id here, after a successful check. A failed one changes nothing.
    if (!(await checkUserPassword(user, password))) {
      if (await recordFailedPassword(user._id)) alertPasswordLock(req, user);
      return res.status(401).json(genericError);
    }
    // A correct password sets the count back to 0, unless a lock started meanwhile: then it's refused like the rest.
    if (!(await clearFailedPasswords(user._id))) return res.status(401).json(genericError);
    if (user.twoFactorEnabled && !isTrustedDevice(user, req.cookies?.[TRUSTED_DEVICE_COOKIE])) {
      // Told only after the right password, like the code request itself, so it reveals nothing more.
      if (isLocked(user)) throw lockedError();
      await issueTwoFactorCode(req, user);
      return res.json({ twoFactorRequired: true, challenge: twoFactorChallenge(user), codeDelivery: "email", expiresInSeconds: 600 });
    }
    setAuthCookie(res, signAccessToken(user));
    return res.json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (err) { return sendError(req, res, err); }
});

router.post("/2fa/verify", codeLimiter, async (req, res) => {
  try { return res.json({ user: await completeTwoFactor(req, req.body.challenge, req.body.code, res, req.body.rememberDevice) }); }
  catch (err) { return sendError(req, res, err); }
});

router.post("/2fa/resend", codeLimiter, async (req, res) => {
  try {
    const user = await readChallenge(req, req.body.challenge);
    if (isLocked(user)) throw lockedError();
    await issueTwoFactorCode(req, user);
    return res.json({ message: "A new verification code was sent.", expiresInSeconds: 600 });
  } catch (err) { return sendError(req, res, err); }
});

router.post("/2fa/setup", requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: "User not found." });
    if (user.authProvider === "google") return res.status(400).json({ error: GOOGLE_2FA_MESSAGE });
    await issueTwoFactorCode(req, user);
    return res.json({ message: "A verification code was sent to your email.", expiresInSeconds: 600 });
  } catch (err) { return sendError(req, res, err); }
});

router.post("/2fa/enable", codeLimiter, requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.userId);
    if (user?.authProvider === "google") return res.status(400).json({ error: GOOGLE_2FA_MESSAGE });
    if (!user || !user.twoFactorCodeHash || !user.twoFactorCodeExpires) return res.status(400).json({ error: "Start two-factor setup first." });
    if (user.twoFactorCodeExpires.getTime() <= Date.now()) return res.status(400).json({ error: "The verification code has expired. Start setup again." });
    if (!codeMatches(req.body.code, user.twoFactorCodeHash)) {
      user.twoFactorCodeAttempts = (user.twoFactorCodeAttempts || 0) + 1;
      if (user.twoFactorCodeAttempts >= TWO_FACTOR_MAX_ATTEMPTS) { user.twoFactorCodeHash = null; user.twoFactorCodeExpires = null; user.twoFactorCodeAttempts = 0; }
      await user.save();
      return res.status(400).json({ error: user.twoFactorCodeHash ? "Invalid verification code." : "Too many incorrect attempts. The verification code has been cancelled." });
    }
    user.twoFactorEnabled = true; user.emailVerified = true; user.twoFactorCodeHash = null; user.twoFactorCodeExpires = null; user.twoFactorCodeAttempts = 0; user.twoFactorCodeLastSent = null;
    await user.save();
    return res.json({ twoFactorEnabled: true });
  } catch (err) { return sendError(req, res, err); }
});

router.post("/2fa/disable", codeLimiter, requireAuth, asyncRoute(async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user || !user.twoFactorEnabled) return res.status(400).json({ error: "Two-factor authentication is not enabled." });
  const password = req.body.password;
  if (typeof password !== "string" || Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES || !(await checkUserPassword(user, password))) {
    return res.status(400).json({ error: "Password is incorrect." });
  }
  user.twoFactorEnabled = false; user.twoFactorCodeHash = null; user.twoFactorCodeExpires = null; user.twoFactorCodeAttempts = 0; user.twoFactorCodeLastSent = null;
  user.trustedDevices = [];
  await user.save();
  res.clearCookie(TRUSTED_DEVICE_COOKIE, trustedDeviceCookieOptions());
  return res.json({ twoFactorEnabled: false });
}));

// A new token overwrites the previous hash, so only the latest link works.
async function sendPasswordReset(email, transport) {
  const user = await User.findOne({ email });
  if (!user) return;
  const token = crypto.randomBytes(32).toString("hex");
  user.resetPasswordTokenHash = hash(token); user.resetPasswordExpires = new Date(Date.now() + RESET_TOKEN_TTL_MS); await user.save();
  const origin = process.env.CLIENT_ORIGIN || "http://localhost:3000";
  await transport.sendMail({ from: process.env.MAIL_FROM || process.env.EMAIL_FROM, to: user.email, subject: "Reset your Nabad password", text: "Use this link within one hour to reset your password: " + origin + "/reset-password?token=" + token });
}

router.post("/forgot-password", forgotLimiter, (req, res) => {
  const generic = { message: "If an account matches that email, reset instructions will be sent." };
  const email = String(req.body.email || "").trim().toLowerCase();
  if (!validator.isEmail(email)) return res.json(generic);
  let transport;
  try { transport = mailer(); } catch (err) { logError(req, err); return res.status(503).json({ error: "Password reset email is temporarily unavailable. Please try again later." }); }
  // Respond before the account lookup so the reply and its timing are the same whether or not the email exists.
  res.json(generic);
  sendPasswordReset(email, transport).catch((error) => logEmailFailure(req, error));
});

router.post("/reset-password", resetLimiter, asyncRoute(async (req, res) => {
  const { token, password } = req.body;
  if (typeof token !== "string" || !token) return res.status(400).json({ error: "A reset link is required." });
  const invalidLink = { error: "This reset link is invalid or expired. Request a new one." };
  // Looked up first so the password can be checked against the account's own name and email.
  const owner = await User.findOne({ resetPasswordTokenHash: hash(token), resetPasswordExpires: { $gt: new Date() } }).select("name email");
  if (!owner) return res.status(400).json(invalidLink);
  const weakPassword = await checkNewPassword(password, { name: owner.name, email: owner.email }, { requestId: req.requestId });
  if (weakPassword) return res.status(400).json({ error: weakPassword.message });
  const passwordHash = await hashPassword(password);
  const user = await User.findOneAndUpdate(
    { resetPasswordTokenHash: hash(token), resetPasswordExpires: { $gt: new Date() } },
    { $set: { passwordHash, emailVerified: true, resetPasswordTokenHash: null, resetPasswordExpires: null, failedLoginAttempts: 0, lockUntil: null, twoFactorCodeHash: null, twoFactorCodeExpires: null, trustedDevices: [], twoFactorFailedAttempts: [], twoFactorLockedUntil: null }, $inc: { authVersion: 1 } }
  );
  if (!user) return res.status(400).json(invalidLink);
  return res.json({ message: "Password updated. You can now log in." });
}));

router.post("/logout", asyncRoute(async (req, res) => {
  const token = req.cookies?.accessToken;
  if (token) {
    let payload;
    try { payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); } catch {}
    if (payload && !payload.purpose && typeof payload.sub === "string" && /^[a-f0-9]{24}$/i.test(payload.sub)) {
      // A stale cookie must not repeatedly revoke newer sessions. Preserve the team's all-device logout.
      await User.updateOne({ _id: payload.sub, $or: [{ authVersion: payload.ver || 0 }, ...((payload.ver || 0) === 0 ? [{ authVersion: { $exists: false } }] : [])] }, { $inc: { authVersion: 1 } });
    }
  }
  res.clearCookie("accessToken", cookieOptions());
  return res.json({ message: "Logged out." });
}));

router.get("/me", requireAuth, asyncRoute(async (req, res) => {
  const user = await User.findById(req.userId).select("name email twoFactorEnabled authProvider onboardingCompleted emailVerified gettingStartedHidden");
  if (!user) return res.status(404).json({ error: "User not found." });
  // Google accounts created before verification existed are still verified: Google checked the email.
  const view = user.toObject();
  view.emailVerified = user.emailVerified === true || user.authProvider === "google";
  return res.json({ user: view });
}));

// Called by the browser's inactivity timer: confirms the user is signed in, renews the
// session (requireAuth re-issues the cookie) and tells the browser the timeout settings.
router.get("/session", requireAuth, (req, res) => {
  const { idleTimeoutMs, warningBeforeMs, absoluteTimeoutMs } = sessionConfig();
  return res.json({ idleTimeoutMs, warningBeforeMs, absoluteExpiresAt: req.sessionStart + absoluteTimeoutMs });
});

router.post("/onboarding/complete", requireAuth, asyncRoute(async (req, res) => {
  await User.findByIdAndUpdate(req.userId, { onboardingCompleted: true });
  return res.json({ onboardingCompleted: true });
}));

// The dashboard's Getting started card: "Hide", or all four steps done. Only ever turns it off: nothing about
// which steps were done is stored (the card works them out from data the account already has).
router.post("/getting-started/hide", requireAuth, asyncRoute(async (req, res) => {
  await User.findByIdAndUpdate(req.userId, { gettingStartedHidden: true });
  return res.json({ gettingStartedHidden: true });
}));

// "Show getting started again" on My profile: clears the flag. Steps already done still show as done.
router.post("/getting-started/show", requireAuth, asyncRoute(async (req, res) => {
  await User.findByIdAndUpdate(req.userId, { gettingStartedHidden: false });
  return res.json({ gettingStartedHidden: false });
}));

// Opened from the emailed link. No sign-in needed: the user may open the link on another device.
// The lookup and the update happen in one atomic step, so a token can only be used once.
router.post("/verify-email", verifyLimiter, asyncRoute(async (req, res) => {
  const { token } = req.body || {};
  const invalid = { error: "This verification link is invalid or has expired. Sign in and request a new one." };
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json(invalid);
  const user = await User.findOneAndUpdate(
    { emailVerifyTokenHash: hash(token), emailVerifyExpires: { $gt: new Date() } },
    { $set: { emailVerified: true, emailVerifyTokenHash: null, emailVerifyExpires: null, emailVerifyLastSent: null } },
    { new: true }
  );
  if (!user) return res.status(400).json(invalid);
  logEvent("email_verified", { requestId: req.requestId, userId: String(user._id) });
  return res.json({ emailVerified: true, message: "Your email is verified." });
}));

// Sends a fresh link to the signed-in user's own address (never to an address from the request body).
router.post("/verify-email/resend", verifyLimiter, requireAuth, asyncRoute(async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return res.status(401).json({ error: "Not authenticated." });
  if (user.emailVerified || user.authProvider === "google") return res.status(400).json({ error: "Your email is already verified." });
  const now = Date.now();
  if (user.emailVerifyLastSent && now - user.emailVerifyLastSent.getTime() < VERIFY_RESEND_MS) {
    const retryAfter = Math.ceil((VERIFY_RESEND_MS - (now - user.emailVerifyLastSent.getTime())) / 1000);
    return res.status(429).json({ error: "Please wait before requesting another verification email.", retryAfter });
  }
  let transport;
  try { transport = mailer(); } catch (err) { logError(req, err); return res.status(503).json({ error: "Verification email is temporarily unavailable. Please try again later." }); }
  const verify = newEmailVerifyToken();
  await User.updateOne({ _id: user._id }, { $set: verify.fields });
  sendInBackground(req, transport, verificationMessage(user.email, verify.token));
  return res.json({ message: "A new verification link was sent to " + user.email + "." });
}));

module.exports = router;
