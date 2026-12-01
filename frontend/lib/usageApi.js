import { request } from "./api";

// SCRUM-311: the team's usage dashboard (backend: routes/usage.js). Anonymous daily totals only.
// Anyone who is not on the team gets a 404, the same as a page that doesn't exist.
// True only for a team member (the API answers 204). Anyone else gets a 404, and any failure (offline, timeout,
// rate limit) also counts as "no", so the link stays hidden unless the API says yes.
export const checkTeamAccess = (signal) =>
  Promise.resolve().then(() => request("/usage/access", { signal, cache: "no-store" })).then(() => true, (error) => {
    if (error?.name === "AbortError") throw error;
    return false;
  });
export const getUsageSummary = (days, signal) => request(`/usage/summary?days=${encodeURIComponent(days)}`, { signal, cache: "no-store" });
