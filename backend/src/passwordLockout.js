const User = require("./models/User");

// Brute-force protection for password sign-in, per account and stored in the database (like twoFactorProtection.js),
// so it holds across restarts, deploys, several server instances and any number of IP addresses:
//   - failedLoginAttempts counts consecutive wrong passwords; every 5th one starts a lock of password sign-in
//   - the locks escalate: 15, then 30, then 60 minutes, and never longer. A lock ends on its own; there is no
//     permanent disable and no forced reset, so an attacker can't keep the owner out for more than an hour at a time
//   - the counter is NOT cleared when a lock ends: only a successful password sign-in or a completed password reset
//     sets it back to 0, and with it the lock level (the level is the count divided by 5)
//   - attempts during a lock are answered like any wrong password and not counted
//   - Google sign-in doesn't use any of this and works during a lock
// A locked account gets the same answer as a wrong password or an unknown email, after the same password-hash work
// (routes/auth.js), so the lock never reveals that an account exists. Only the alert email mentions it.
// Passwords and attempt counts are never logged or emailed.

const MINUTE_MS = 60 * 1000;
const FAILURES_PER_LOCK = 5;
const FIRST_LOCK_MS = 15 * MINUTE_MS;
const MAX_LOCK_MS = 60 * MINUTE_MS;

// The length of the lock that starts at the given consecutive failure count (5 → 15 min, 10 → 30, 15 and more → 60).
function lockMsFor(failures) {
  const level = Math.floor(failures / FAILURES_PER_LOCK);
  if (level < 1) return 0;
  return Math.min(MAX_LOCK_MS, FIRST_LOCK_MS * 2 ** Math.min(level - 1, 30));
}

const isPasswordLocked = (user, now = Date.now()) => Boolean(user?.lockUntil && user.lockUntil.getTime() > now);
const notLocked = (now) => ({ $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] });

// Records one wrong password. Returns true only for the request that started a lock (so the alert email is sent once
// per lock), false otherwise. One atomic update does the check, the count and the lock: wrong passwords arriving at
// the same moment are each counted once, exactly one of them reaches each multiple of 5 and starts that lock, and
// none is counted once a lock has started.
async function recordFailedPassword(userId) {
  const now = new Date();
  const count = "$failedLoginAttempts";
  const level = { $floor: { $divide: [count, FAILURES_PER_LOCK] } };
  const lockMs = { $min: [MAX_LOCK_MS, { $multiply: [FIRST_LOCK_MS, { $pow: [2, { $min: [{ $subtract: [level, 1] }, 30] }] }] }] };
  const updated = await User.findOneAndUpdate(
    { _id: userId, ...notLocked(now) },
    [
      { $set: { failedLoginAttempts: { $add: [{ $ifNull: [count, 0] }, 1] } } },
      { $set: { lockUntil: { $cond: [{ $eq: [{ $mod: [count, FAILURES_PER_LOCK] }, 0] }, { $add: [now, lockMs] }, "$lockUntil"] } } },
    ],
    { new: true, projection: { failedLoginAttempts: 1 } },
  );
  return Boolean(updated) && updated.failedLoginAttempts % FAILURES_PER_LOCK === 0;
}

// After a correct password: sets the counter and the lock level back to 0. Returns false, changing nothing, if a lock
// started in the meantime (a wrong password from someone else at the same moment): the sign-in is then refused.
async function clearFailedPasswords(userId) {
  const result = await User.updateOne({ _id: userId, ...notLocked(new Date()) }, { $set: { failedLoginAttempts: 0, lockUntil: null } });
  return result.matchedCount === 1;
}

// The security alert sent once when a lock starts. No attempt count, time, address or password.
function passwordLockAlert(user) {
  const origin = process.env.CLIENT_ORIGIN || "http://localhost:3000";
  return {
    to: user.email,
    subject: "Password sign-in paused on your Nabad account",
    text: "Password sign-in to your Nabad account is paused for a while because of repeated incorrect passwords. "
      + "If this was you, try again later.\n\n"
      + "If it wasn't you, reset your password. That also ends the pause: " + origin + "/forgot-password",
  };
}

module.exports = {
  FAILURES_PER_LOCK, FIRST_LOCK_MS, MAX_LOCK_MS,
  lockMsFor, isPasswordLocked, recordFailedPassword, clearFailedPasswords, passwordLockAlert,
};
