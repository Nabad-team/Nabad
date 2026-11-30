import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ProvidersPage from "../pages/providers";
import { getProviders, getProviderFavorites, setProviderFavorite, getProviderDrivingMinutes } from "../lib/providerApi";
let mockSignedIn = true;
let mockRouter = { isReady: true, query: {}, asPath: "/providers", push: jest.fn() };
jest.mock("next/router", () => ({ useRouter: () => mockRouter }));
jest.mock("../components/SessionTimeout", () => ({ useSignedIn: () => mockSignedIn }));
jest.mock("../lib/providerApi", () => ({ getProviders: jest.fn(), getProviderFavorites: jest.fn(), setProviderFavorite: jest.fn(), getProviderDrivingMinutes: jest.fn() }));
jest.mock("../components/ProfileHeader", () => () => <header>Profile</header>);
const provider = { id: "clinic", name: "Test Clinic", type: "clinic", city: "Beirut", address: "Clinic Street",
  latitude: 33.9, longitude: 35.5, services: ["mri"], specialties: ["pediatrics"], phone: "+9611000000", sources: ["https://example.org"], verifiedAt: "2026-10-15T00:00:00Z" };
const result = { providers: [provider], total: 1, specialties: ["pediatrics"], cities: ["Beirut"] };
beforeEach(() => { jest.resetAllMocks(); mockSignedIn = true; mockRouter = { isReady: true, query: {}, asPath: "/providers", push: jest.fn() }; getProviders.mockResolvedValue(result); getProviderFavorites.mockResolvedValue([]); setProviderFavorite.mockResolvedValue({}); });

test("coverage uses the full category count even when filters return no results", async () => {
  mockRouter = { ...mockRouter, query: { type: "laboratory", city: "saida" }, asPath: "/providers?type=laboratory&city=saida" };
  getProviders.mockResolvedValue({ ...result, total: 0, providers: [], typeCounts: { laboratory: 2 } });
  render(<ProvidersPage />);
  expect(await screen.findByText(/coverage is limited to 2 listings across Lebanon/)).toHaveTextContent(
    "We add facilities after checking a published source."
  );
});

test("a narrow hospital search does not claim national coverage is limited", async () => {
  mockRouter = { ...mockRouter, query: { type: "hospital" }, asPath: "/providers?type=hospital" };
  getProviders.mockResolvedValue({ ...result, typeCounts: { hospital: 173 } });
  render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  expect(screen.queryByText(/coverage is limited/)).not.toBeInTheDocument();
});

test("public comparison keeps at most three facilities and lets users replace or clear them", async () => {
  mockSignedIn = false;
  const facilities = ["One", "Two", "Three", "Four"].map((name, index) => ({ ...provider, id: `clinic-${index}`, name }));
  getProviders.mockResolvedValue({ ...result, providers: facilities, total: facilities.length });
  const user = userEvent.setup();
  render(<ProvidersPage />);
  // Compare is a checkbox labelled "Compare" on each card.
  await user.click(await screen.findByRole("checkbox", { name: "Compare One" }));
  await user.click(screen.getByRole("checkbox", { name: "Compare Two" }));
  await user.click(screen.getByRole("checkbox", { name: "Compare Three" }));
  const comparison = screen.getByRole("region", { name: "Compare facilities" });
  expect(within(comparison).getByText("3 of 3 facilities selected")).toBeInTheDocument();
  expect(screen.getByRole("checkbox", { name: "Compare Four" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Compare One" })).toBeChecked();
  await user.click(within(comparison).getByRole("button", { name: "Remove Two from comparison" }));
  await user.click(screen.getByRole("checkbox", { name: "Compare Four" }));
  expect(within(comparison).getByRole("heading", { name: "Four" })).toBeInTheDocument();
  expect(within(comparison).queryByRole("heading", { name: "Two" })).not.toBeInTheDocument();
  await user.click(within(comparison).getByRole("button", { name: "Clear comparison" }));
  expect(screen.queryByRole("region", { name: "Compare facilities" })).not.toBeInTheDocument();
});

test("driving estimates require an explicit request and never put the origin in the page URL", async () => {
  const approximate = { ...provider, id: "approximate", name: "Approximate Clinic", locationApproximate: true };
  getProviders.mockResolvedValue({ ...result, providers: [provider, approximate] });
  getProviderDrivingMinutes.mockResolvedValue({ clinic: 12 });
  const locate = jest.fn(success => success({ coords: { latitude: 33.9, longitude: 35.5 } }));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: locate } });
  const user = userEvent.setup();
  render(<ProvidersPage />);
  const estimate = await screen.findByRole("button", { name: "Estimate driving times" });
  expect(locate).not.toHaveBeenCalled();
  expect(getProviderDrivingMinutes).not.toHaveBeenCalled();
  await user.click(estimate);
  expect(await screen.findByText("About 12 min by car")).toBeInTheDocument();
  expect(getProviderDrivingMinutes).toHaveBeenCalledWith({ lat: 33.9, lng: 35.5 }, ["clinic"], expect.any(AbortSignal));
  expect(mockRouter.push).not.toHaveBeenCalled();
});

test("emergency routing asks for location, applies it immediately and identifies the closest capability match", async () => {
  mockRouter = { ...mockRouter, query: { emergencyNeeds: "cardiac" }, asPath: "/providers?emergencyNeeds=cardiac" };
  const locate = jest.fn(success => success({ coords: { latitude: 33.9, longitude: 35.5 } }));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: locate } });
  getProviders.mockResolvedValue({ ...result, page: 1, providers: [{ ...provider, type: "hospital", distanceKm: 2.1 }] });
  const user = userEvent.setup(); render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  expect(locate).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: /Call 140/ })).toHaveAttribute("href", "tel:140");
  expect(screen.getByText(/Only hospital ERs with all published requirements/)).toHaveTextContent("cardiology and catheterization lab");
  expect(screen.queryByText(/Closest listed match/)).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Find nearest matching hospital" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ emergencyNeeds: "cardiac", emergency24h: true, lat: 33.9, lng: 35.5, page: 1 }), expect.any(AbortSignal)));
  expect(await screen.findByText(/Closest listed match by straight-line distance/)).toBeInTheDocument();
  expect(mockRouter.push.mock.calls.at(-1)[0]).not.toMatch(/33\.9|35\.5|lat|lng/);
});

test("emergency location denial stays unranked and no match keeps emergency help visible", async () => {
  mockRouter = { ...mockRouter, query: { emergencyNeeds: "burns" }, asPath: "/providers?emergencyNeeds=burns" };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: (success, failure) => failure({ code: 1 }) } });
  getProviders.mockResolvedValue({ ...result, providers: [], total: 0 });
  const user = userEvent.setup(); render(<ProvidersPage />);
  expect(await screen.findByText(/No hospital with all required published capabilities/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Find nearest matching hospital" }));
  expect(screen.getByRole("alert")).toHaveTextContent("choose a city");
  expect(screen.getByText(/Without it, results are alphabetical/)).toBeInTheDocument();
  expect(screen.queryByText(/Closest listed match/)).not.toBeInTheDocument();
  expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ emergencyNeeds: "burns" }), expect.any(AbortSignal));
});

test("a late location callback cannot restore a previous condition after navigation", async () => {
  let success;
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: callback => { success = callback; } } });
  mockRouter = { ...mockRouter, query: { emergencyNeeds: "cardiac" }, asPath: "/providers?emergencyNeeds=cardiac" };
  const user = userEvent.setup(); const view = render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  await user.click(screen.getByRole("button", { name: "Find nearest matching hospital" }));
  mockRouter = { ...mockRouter, query: { emergencyNeeds: "stroke" }, asPath: "/providers?emergencyNeeds=stroke" };
  view.rerender(<ProvidersPage />);
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ emergencyNeeds: "stroke" }), expect.any(AbortSignal)));
  success({ coords: { latitude: 33.9, longitude: 35.5 } });
  expect(mockRouter.push).not.toHaveBeenCalled();
});
test("lists providers and submits a specialty search", async () => {
  const user = userEvent.setup(); render(<ProvidersPage />);
  expect(await screen.findByRole("heading", { name: "Test Clinic" })).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("Specialty"), "pediatrics");
  await user.type(screen.getByLabelText("Search by facility name"), "Test");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ q: "Test", specialty: "pediatrics" }), expect.any(AbortSignal)));
  expect(ProvidersPage.requireSignIn).not.toBe(true);
});
test("location is opt-in, permission denial leaves city search usable", async () => {
  const locate = jest.fn((success, failure) => failure({ code: 1 }));
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: locate } });
  const user = userEvent.setup(); render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  expect(locate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Use my location" }));
  expect(screen.getByRole("alert")).toHaveTextContent("choose a city");
  await user.selectOptions(screen.getByLabelText("City"), "beirut");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ city: "beirut" }), expect.any(AbortSignal)));
});
test("location and radius are submitted and can be cleared", async () => {
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: success => success({ coords: { latitude: 33.9, longitude: 35.5 } }) } });
  const user = userEvent.setup(); render(<ProvidersPage />); await screen.findByText("Test Clinic");
  await user.click(screen.getByRole("button", { name: "Use my location" }));
  await user.selectOptions(screen.getByLabelText("Maximum distance"), "10");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ lat: 33.9, lng: 35.5, radiusKm: "10" }), expect.any(AbortSignal)));
  await user.click(screen.getByRole("button", { name: "Clear my location" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ lat: undefined, lng: undefined, radiusKm: "" }), expect.any(AbortSignal)));
});
test("failed requests can be retried and empty results are explained", async () => {
  getProviders.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ ...result, providers: [], total: 0 });
  const user = userEvent.setup(); render(<ProvidersPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't load providers");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No providers match these filters.")).toBeInTheDocument();
});
test("save and remove favorites persist through the API and update the controls", async () => {
  const user = userEvent.setup(); render(<ProvidersPage />);
  await user.click(await screen.findByRole("button", { name: "Save Test Clinic" }));
  expect(setProviderFavorite).toHaveBeenCalledWith("clinic", true);
  expect(await screen.findByText("Test Clinic saved.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Remove Test Clinic from saved providers" }));
  expect(setProviderFavorite).toHaveBeenLastCalledWith("clinic", false);
  expect(await screen.findByText("Test Clinic removed from saved providers.")).toBeInTheDocument();
});
test("failed favorite writes never pretend a provider was saved", async () => {
  setProviderFavorite.mockRejectedValueOnce(new Error("offline"));
  const user = userEvent.setup(); render(<ProvidersPage />);
  await user.click(await screen.findByRole("button", { name: "Save Test Clinic" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("couldn't update");
  expect(screen.getByRole("button", { name: "Save Test Clinic" })).toHaveAttribute("aria-pressed", "false");
});
test("favorite filter uses the same server-side filtering as other searches", async () => {
  const user = userEvent.setup(); render(<ProvidersPage />); await screen.findByText("Test Clinic");
  await user.click(screen.getByLabelText("My saved providers"));
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ favorites: true }), expect.any(AbortSignal)));
});

test("public visitors can browse and get a sign-in link without a favorites request", async () => {
  mockSignedIn = false;
  render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  expect(getProviderFavorites).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Sign in to save Test Clinic" })).toHaveAttribute("href", "/login");
  expect(screen.queryByLabelText("My saved providers")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Directions to Test Clinic in Google Maps" })).toHaveAttribute("href", "https://www.google.com/maps/dir/?api=1&destination=33.9%2C35.5");
});
test("URL filters hydrate on load and browser navigation restores them", async () => {
  mockRouter = { ...mockRouter, query: { specialty: "pediatrics", emergency24h: "true", service: "mri" }, asPath: "/providers?specialty=pediatrics&emergency24h=true&service=mri" };
  const view = render(<ProvidersPage />);
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ specialty: "pediatrics", emergency24h: true, service: "mri" }), expect.any(AbortSignal)));
  mockRouter = { ...mockRouter, query: { city: "beirut" }, asPath: "/providers?city=beirut" };
  view.rerender(<ProvidersPage />);
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ city: "beirut", specialty: "", emergency24h: false }), expect.any(AbortSignal)));
});
test("submitted filters update the URL without exposing coordinates", async () => {
  const user = userEvent.setup(); render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  await user.selectOptions(screen.getByLabelText("Specialty"), "pediatrics");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  expect(mockRouter.push).toHaveBeenCalledWith("/providers?specialty=pediatrics", undefined, { shallow: true, scroll: false });
});

test("district search is shareable and unlocated facilities do not offer fake directions", async () => {
  getProviders.mockResolvedValue({ ...result, districts: ["Saida"], providers: [{ ...provider, district: "Saida", city: "", address: "", latitude: null, longitude: null }] });
  const user = userEvent.setup(); render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  expect(screen.queryByRole("link", { name: /Directions/ })).not.toBeInTheDocument();
  expect(screen.getByText(/Map location not yet verified/)).toBeInTheDocument();
  expect(screen.getByText("Street address not yet verified")).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText("District"), "saida");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  expect(mockRouter.push).toHaveBeenCalledWith("/providers?district=saida", undefined, { shallow: true, scroll: false });
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ district: "saida", city: "" }), expect.any(AbortSignal)));
});

test("insurance filters are submitted and retained in shareable URLs", async () => {
  getProviders.mockResolvedValue({ ...result, insurances: ["nssf", "coop"] });
  const user = userEvent.setup(); render(<ProvidersPage />); await screen.findByText("Test Clinic");
  await user.selectOptions(screen.getByLabelText("Insurance and third-party payers"), "nssf");
  await user.click(screen.getByRole("button", { name: "Search providers" }));
  expect(mockRouter.push).toHaveBeenCalledWith("/providers?insurance=nssf", undefined, { shallow: true, scroll: false });
  await waitFor(() => expect(getProviders).toHaveBeenLastCalledWith(expect.objectContaining({ insurance: "nssf" }), expect.any(AbortSignal)));
  expect(screen.getByRole("link", { name: "Test Clinic" })).toHaveAttribute("href", "/providers/clinic");
});

test("result cards: the name is the link to every detail, then type, city and distance, status chips and ONE primary action", async () => {
  getProviders.mockResolvedValue({ ...result, providers: [{ ...provider, distanceKm: 2.4, openingStatus: "open", emergency24h: true, insurances: ["nssf"], feedback: { count: 0 } }] });
  render(<ProvidersPage />);
  const card = (await screen.findByRole("heading", { name: "Test Clinic" })).closest("li");
  // The header is the link to the facility's page (every fact is there: ProviderFacts, tested in providerDetails.test.js).
  expect(within(card).getByRole("link", { name: "Test Clinic" })).toHaveAttribute("href", "/providers/clinic");
  expect(card.querySelector(".provider-card__meta")).toHaveTextContent("Clinic · Beirut · About 2.4 km away (straight line)");
  const badges = within(card).getByRole("list", { name: "Key facts about Test Clinic" });
  expect(within(badges).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Open per published hours", "24/7 emergency department (published)"]);
  // ONE primary action. Without your location it is Call; Directions is an icon button with its own name.
  expect(card.querySelectorAll(".button--primary")).toHaveLength(1);
  expect(within(card).getByRole("link", { name: "Call Test Clinic" })).toHaveClass("button--primary");
  expect(within(card).getByRole("link", { name: "Call Test Clinic" })).toHaveAttribute("href", "tel:+9611000000");
  const directions = within(card).getByRole("link", { name: "Directions to Test Clinic in Google Maps" });
  expect(directions).toHaveClass("icon-button");
  expect(directions).toHaveTextContent("");
  expect(within(card).getByRole("button", { name: "Save Test Clinic" })).toHaveClass("icon-button");
  expect(within(card).getByRole("checkbox", { name: "Compare Test Clinic" })).not.toBeChecked();
  // No "More details" and no "Open..." links: the name is the way in.
  expect(card.querySelector("details")).toBeNull();
  expect(within(card).queryByText(/More details/)).toBeNull();
  // The directory note appears once, under "About this data", not on every card.
  expect(screen.getAllByText(/Facility information comes from published sources/)).toHaveLength(1);
  expect(screen.getByText(/Facility information comes from published sources/).closest("details")).toHaveTextContent("About this data");
  expect(card).not.toHaveTextContent(/Facility information comes from published sources/);
});

test("once your location is known, Directions becomes the primary action and Call an icon button", async () => {
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: success => success({ coords: { latitude: 33.9, longitude: 35.5 } }) } });
  const user = userEvent.setup(); render(<ProvidersPage />);
  const card = (await screen.findByRole("heading", { name: "Test Clinic" })).closest("li");
  await user.click(screen.getByRole("button", { name: "Use my location" }));
  expect(card.querySelectorAll(".button--primary")).toHaveLength(1);
  expect(within(card).getByRole("link", { name: "Directions to Test Clinic in Google Maps" })).toHaveClass("button--primary");
  expect(within(card).getByRole("link", { name: "Directions to Test Clinic in Google Maps" })).toHaveTextContent("Directions");
  expect(within(card).getByRole("link", { name: "Call Test Clinic" })).toHaveClass("icon-button");
});

test("cards show only known facts as badges; unverified ones get no badge and one note explains it", async () => {
  getProviders.mockResolvedValue({ ...result, total: 2, providers: [
    { ...provider, id: "known", name: "Known Hospital", openingStatus: "closed", emergency24h: false },
    { ...provider, id: "unknown", name: "Unknown Clinic", openingStatus: "unknown", emergency24h: null, verifiedAt: null },
  ] });
  render(<ProvidersPage />);
  const known = (await screen.findByRole("heading", { name: "Known Hospital" })).closest("li");
  expect(within(within(known).getByRole("list", { name: "Key facts about Known Hospital" })).getAllByRole("listitem").map((item) => item.textContent))
    .toEqual(["Closed per published hours", "No 24/7 emergency department"]);
  const unknown = screen.getByRole("heading", { name: "Unknown Clinic" }).closest("li");
  expect(within(unknown).queryByRole("list", { name: "Key facts about Unknown Clinic" })).not.toBeInTheDocument();
  expect(unknown).not.toHaveTextContent(/not verified/);
  // "Possibly outdated" stays visible on the card (it must never be hidden behind a click).
  expect(within(unknown).getByText("Information may be outdated")).toBeVisible();
  expect(within(known).queryByText("Information may be outdated")).toBeNull();
  expect(screen.getAllByText(/Cards show opening hours and 24\/7 ER status only when they are published/)).toHaveLength(1);
});

test("phones: a Filters button with the number of active filters opens the rest; the name search stays", async () => {
  mockRouter = { ...mockRouter, query: { specialty: "pediatrics", city: "beirut", openNow: "true" }, asPath: "/providers?specialty=pediatrics&city=beirut&openNow=true" };
  const user = userEvent.setup(); render(<ProvidersPage />);
  await screen.findByText("Test Clinic");
  const toggle = screen.getByRole("button", { name: "Filters 3 active" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveAttribute("aria-controls", "provider-filters");
  const form = document.getElementById("provider-filters");
  expect(form).not.toHaveClass("provider-filters--open");
  // The name search and Search are outside what the button folds (CSS under 48rem).
  expect(screen.getByLabelText("Search by facility name")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Search providers" })).toBeInTheDocument();
  await user.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(form).toHaveClass("provider-filters--open");
  const submit = screen.getByRole("button", { name: "Search providers" });
  await user.click(submit);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(form).not.toHaveClass("provider-filters--open");
  expect(submit).toHaveFocus();
  // Use my location and Show map stay at the top, outside the form.
  expect(form.contains(screen.getByRole("button", { name: "Use my location" }))).toBe(false);
  expect(form.contains(screen.getByRole("button", { name: "Show map" }))).toBe(false);
});

test("the phone rule hides only type, specialty, city, the checkboxes and more filters while closed", () => {
  const css = require("fs").readFileSync(require("path").join(__dirname, "../styles/components.css"), "utf8").replace(/\r\n/g, "\n");
  const block = css.slice(css.indexOf("@media (max-width: 47.99rem) {\n  .provider-filters {"));
  expect(block).toMatch(/\.provider-filters__toggle \{ display: inline-flex; \}/);
  expect(block).toMatch(/\.provider-filters:not\(\.provider-filters--open\) \.provider-filters__row > \.field:not\(:first-child\),\n {2}\.provider-filters:not\(\.provider-filters--open\) \.provider-filters__toggles > \.check,\n {2}\.provider-filters:not\(\.provider-filters--open\) \.provider-filters__advanced \{ display: none; \}/);
  expect(css).toMatch(/\.provider-filters__toggle \{ display: none; \}/);
});
