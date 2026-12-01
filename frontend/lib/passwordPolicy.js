// The same password rules as backend/src/passwordPolicy.js, so the form can explain problems before submitting.
// The backend has the final say and also checks breached passwords, which the browser cannot.
// __tests__/passwordPolicy.test.js runs the backend list through both versions to keep them in step.
import { LONG_COMMON_PASSWORDS } from "./commonPasswords";

// NIST SP 800-63B-4 (July 2025): at least 15 characters. Checked only when a password is chosen (signup, reset).
export const PASSWORD_MIN_LENGTH = 15;
// Up to 128 characters (counted like the minimum), and a hard cap on the raw size, as in the backend.
// Not mentioned in the help text; the message only shows if someone reaches it.
export const PASSWORD_MAX_LENGTH = 128;
const PASSWORD_MAX_BYTES = 1024;
const MIN_PERSONAL_WORD = 3;
export const PASSWORD_HELP = `Use at least ${PASSWORD_MIN_LENGTH} characters. A short sentence works great.`;

export const PASSWORD_MESSAGES = {
  tooShort: `Your password needs at least ${PASSWORD_MIN_LENGTH} characters. A short sentence works great.`,
  tooLong: "Your password can be up to 128 characters. Please use a shorter one.",
  common: "This password is too common and easy to guess. Please choose a different one.",
  hasName: "Your password can't include your name. Please choose a different one.",
  hasEmail: "Your password can't include your email address. Please choose a different one.",
  hasSiteName: "Your password can't include the word \"Nabad\". Please choose a different one.",
};

const COMMON_PASSWORDS = new Set(LONG_COMMON_PASSWORDS);
const normalize = (value) => value.normalize("NFKC");
const comparable = (value) => normalize(value).toLowerCase();
export const characterCount = (value) => Array.from(normalize(value)).length;

// Same count as Node's Buffer.byteLength(value, "utf8"), including a lone surrogate as 3 bytes.
function utf8ByteLength(value) {
  return Array.from(value).reduce((length, character) => {
    const codePoint = character.codePointAt(0);
    return length + (codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4);
  }, 0);
}

function personalWords(value) {
  const whole = comparable(String(value || "").trim());
  return [whole, ...whole.split(/[^\p{L}\p{N}]+/u)].filter((word) => Array.from(word).length >= MIN_PERSONAL_WORD);
}

const isTooLong = (password) => typeof password === "string" && (utf8ByteLength(password) > PASSWORD_MAX_BYTES || characterCount(password) > PASSWORD_MAX_LENGTH);
const isCommon = (password) => COMMON_PASSWORDS.has(comparable(password));
const hasName = (password, name) => personalWords(name).some((word) => comparable(password).includes(word));
const hasEmail = (password, email) => personalWords(String(email || "").split("@")[0]).some((word) => comparable(password).includes(word));
const hasSiteName = (password) => comparable(password).includes("nabad");

// null, or { code, message } for the first rule the password breaks. Same order as the backend.
export function findPasswordProblem(password, { name, email } = {}) {
  const problem = (code) => ({ code, message: PASSWORD_MESSAGES[code] });
  if (isTooLong(password)) return problem("tooLong");
  if (typeof password !== "string" || characterCount(password) < PASSWORD_MIN_LENGTH) return problem("tooShort");
  if (isCommon(password)) return problem("common");
  if (hasName(password, name)) return problem("hasName");
  if (hasEmail(password, email)) return problem("hasEmail");
  if (hasSiteName(password)) return problem("hasSiteName");
  return null;
}

// The live checklist. The personal item is shown only when the page knows the name and email (signup).
export function passwordChecklist(password, context) {
  const items = [
    { id: "length", label: `At least ${PASSWORD_MIN_LENGTH} characters`, met: characterCount(password) >= PASSWORD_MIN_LENGTH },
    { id: "common", label: "Not a commonly used password", met: !isCommon(password) },
  ];
  // Only once the password is over the limit, so the list never talks about a maximum before it matters.
  if (isTooLong(password)) items.push({ id: "maxLength", label: `No more than ${PASSWORD_MAX_LENGTH} characters`, met: false });
  if (context) {
    items.push({ id: "personal", label: "Doesn't include your name, your email, or \"Nabad\"", met: !hasName(password, context.name) && !hasEmail(password, context.email) && !hasSiteName(password) });
  }
  return items;
}

export function passwordIsTooLong(password) { return isTooLong(password); }

// Weak until every rule is met (which already means 15 or more characters, NIST's minimum when the password is
// the only sign-in step); after that, length is what makes a password stronger, so 20+ characters is Strong.
export function getPasswordStrength(password, context) {
  if (!password) return null;
  if (findPasswordProblem(password, context)) return { label: "Weak", score: 1, color: "#b42318", detail: "It doesn't meet the rules yet." };
  if (characterCount(password) < 20) return { label: "Good", score: 3, color: "#4d7c0f", detail: "A few more words make it even stronger." };
  return { label: "Strong", score: 5, color: "#067647", detail: "Great choice." };
}
