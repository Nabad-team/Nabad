const mongoose = require("mongoose");
const validator = require("validator");
const { contactSchema, normalizePhone, validPhone } = require("./contactSchema");
const { MUTABLE_TYPES: MUTABLE_NOTIFICATION_TYPES } = require("./Notification");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: { validator: (value) => validator.isEmail(value), message: "Please provide a valid email." },
    },
    passwordHash: { type: String, required: true },
    authProvider: { type: String, enum: ["password", "google"], default: "password" },
    // Sparse unique indexes skip absent fields, but not explicit null values.
    googleId: { type: String, unique: true, sparse: true, default: undefined },
    emergencyContact: { type: contactSchema, default: undefined },
    // Editable on the profile page. An empty phone or null date means "not set".
    phone: { type: String, default: "", set: normalizePhone, validate: { validator: (value) => value === "" || validPhone(value), message: "Invalid phone." } },
    dateOfBirth: { type: Date, default: null, validate: { validator: (date) => date === null || date <= new Date(), message: "Date of birth cannot be in the future." } },
    profilePicture: { type: String, default: "" },
    authVersion: { type: Number, default: 0 },
    onboardingCompleted: { type: Boolean, default: false },
    // The dashboard's "Getting started" card: hidden for good once the user pressed "Hide" or finished all four
    // steps for their own profile. One flag for the account (all its profiles), never per device.
    gettingStartedHidden: { type: Boolean, default: false },
    // Account-level directory bookmarks; atomic set operations prevent duplicate saves.
    favoriteProviders: { type: [String], default: [] },
    // Notification types the user turned off in the app (notifications.js). Safety-critical types can't be listed.
    mutedNotificationTypes: { type: [{ type: String, enum: MUTABLE_NOTIFICATION_TYPES }], default: [] },
    // Organizational firsts already acknowledged for this account/profile. Unlike notifications (90-day
    // retention), these keys remain so a milestone can never reappear later. They never encode health results.
    organizationalMilestones: { type: [String], default: [], select: false },

    // Password sign-in lock (passwordLockout.js): consecutive wrong passwords, not cleared when a lock ends (the
    // lock level is this count / 5), and when password sign-in is locked until.
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },

    // Email verification (story #2). Only a SHA-256 hash of the emailed token is stored, like the reset token,
    // so a database leak cannot be used to verify someone else's address.
    emailVerified: { type: Boolean, default: false },
    emailVerifyTokenHash: { type: String, default: null },
    emailVerifyExpires: { type: Date, default: null },
    emailVerifyLastSent: { type: Date, default: null },

    resetPasswordTokenHash: { type: String, default: null },
    resetPasswordExpires: { type: Date, default: null },

    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorCodeHash: { type: String, default: null },
    twoFactorCodeExpires: { type: Date, default: null },
    twoFactorCodeAttempts: { type: Number, default: 0 },
    twoFactorCodeLastSent: { type: Date, default: null },
    // Brute-force protection (twoFactorProtection.js), per account across every code:
    // when each wrong sign-in code in the last hour was entered, when the 2FA step is locked until,
    // and when each code in the last hour was sent.
    twoFactorFailedAttempts: { type: [Date], default: [] },
    twoFactorLockedUntil: { type: Date, default: null },
    twoFactorCodeSends: { type: [Date], default: [] },
    // Browsers that passed 2FA with "remember this device". Only a hash of each random token is stored.
    trustedDevices: { type: [{ _id: false, tokenHash: { type: String, required: true }, expiresAt: { type: Date, required: true } }], default: [] },
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);
