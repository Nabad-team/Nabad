// Automated tests for the signed-in header: main navigation, the account menu, the phone menu,
// keyboard behavior and the current-page highlight.
import { act, render, screen, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppHeader, { resetTeamAccessCache } from "../components/AppHeader";
import { checkTeamAccess } from "../lib/usageApi";
import { ActiveProfileProvider } from "../context/ActiveProfileContext";
import * as fakeProfileApi from "../test-utils/fakeProfileApi";
import { PAGE_FLOW_TIMEOUT } from "../test-utils/timeouts";

// Full-page flows: slow under load for a good reason (see test-utils/timeouts.js).
jest.setTimeout(PAGE_FLOW_TIMEOUT);

jest.mock("../lib/profileApi", () => require("../test-utils/fakeProfileApi"));
let mockSignedIn = true;
jest.mock("../components/SessionTimeout", () => ({
  ...jest.requireActual("../components/SessionTimeout"),
  useSessionStatus: () => (mockSignedIn ? "signedIn" : "signedOut"),
  useSignedIn: () => mockSignedIn,
}));
const mockSignOut = jest.fn();
jest.mock("../lib/session", () => ({ signOut: (...args) => mockSignOut(...args) }));
// The team check (GET /api/usage/access). By default the API says no, as it does for everyone but the team.
jest.mock("../lib/usageApi", () => ({ checkTeamAccess: jest.fn(() => Promise.resolve(false)) }));

function renderHeader(path = "/dashboard") {
  window.history.pushState({}, "", path);
  return render(
    <ActiveProfileProvider>
      <AppHeader />
      <p><a href="/elsewhere">A link on the page</a></p>
    </ActiveProfileProvider>
  );
}
const accountButton = () => screen.getByRole("button", { name: "Account menu" });
// The phone menu opens from the Menu tab of the bottom tab bar ("Menu, current section" on pages inside the menu).
const menuButton = () => screen.getByRole("button", { name: /^Menu/ });

describe("Header navigation", () => {
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    mockSignedIn = true;
    jest.clearAllMocks();
  });

  test("shows the workspace in one row: four links and the My care and My records dropdowns", async () => {
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    const navigation = screen.getByRole("navigation", { name: "Workspace" });
    const items = within(navigation).getAllByRole("listitem").filter((item) => item.parentElement.classList.contains("workspace-nav__list"));
    expect(items.map((item) => item.firstElementChild.textContent)).toEqual(["Symptom check", "Dashboard", "My care", "My records", "Health assistant", "Find care"]);
    expect(within(navigation).getByRole("link", { name: "Symptom check" })).toHaveAttribute("href", "/symptoms");
    expect(within(navigation).getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    // Closed dropdowns show no links.
    expect(within(navigation).getAllByRole("link")).toHaveLength(4);
    expect(within(navigation).getByRole("button", { name: "My care" })).toHaveAttribute("aria-expanded", "false");
    expect(within(navigation).getByRole("button", { name: "My records" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: /Nabad/ })).toHaveAttribute("href", "/dashboard");
  });

  test("a dropdown opens with its links, in the same groups as the phone menu", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    const navigation = screen.getByRole("navigation", { name: "Workspace" });
    await user.click(within(navigation).getByRole("button", { name: "My care" }));
    const care = document.getElementById(within(navigation).getByRole("button", { name: "My care" }).getAttribute("aria-controls"));
    expect(within(care).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["My appointments", "/appointments"], ["My medications", "/medications"], ["Medication overview", "/medication-overview"], ["Water and sleep", "/water-and-sleep"],
      ["Wellbeing", "/wellbeing"],
    ]);
    expect(within(care).getByRole("link", { name: "My appointments" })).toHaveFocus();
    await user.click(within(navigation).getByRole("button", { name: "My records" }));
    expect(within(navigation).getByRole("button", { name: "My care" })).toHaveAttribute("aria-expanded", "false");
    const records = document.getElementById(within(navigation).getByRole("button", { name: "My records" }).getAttribute("aria-controls"));
    expect(within(records).getAllByRole("link").map((link) => link.textContent)).toEqual(["My health", "My history", "My vitals", "My documents", "Visit preparation"]);
  });

  test("dropdowns work from the keyboard: Enter, arrows, Home and End, Escape", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    const button = screen.getByRole("button", { name: "My records" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "My health" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "My history" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("link", { name: "Visit preparation" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "My health" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("link", { name: "Visit preparation" })).toHaveFocus();
    await user.keyboard("{Home}");
    expect(screen.getByRole("link", { name: "My health" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveFocus();
    // Down or Up on the closed button opens it at the first or last link.
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("link", { name: "Visit preparation" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: "My health" })).toHaveFocus();
  });

  test("closes on a click outside and when focus leaves it", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    const button = screen.getByRole("button", { name: "My care" });
    await user.click(button);
    fireEvent.mouseDown(document.body);
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    act(() => screen.getByRole("link", { name: "A link on the page" }).focus());
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  test("on Wellbeing, My care is the current section and Wellbeing the current page, also in the phone menu", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader("/wellbeing");
    await screen.findByRole("option", { name: "Demo User (you)" });
    const navigation = screen.getByRole("navigation", { name: "Workspace" });
    const care = await within(navigation).findByRole("button", { name: "My care, current section" });
    expect(within(navigation).getByRole("button", { name: "My records" })).not.toHaveClass("nav-group__button--current");
    await user.click(care);
    const group = document.getElementById(care.getAttribute("aria-controls"));
    expect(within(group).getByRole("link", { name: "Wellbeing" })).toHaveAttribute("href", "/wellbeing");
    expect(within(group).getByRole("link", { name: "Wellbeing" })).toHaveAttribute("aria-current", "page");
    expect(within(group).getByRole("link", { name: "Water and sleep" })).not.toHaveAttribute("aria-current");
    await user.keyboard("{Escape}");

    expect(menuButton()).toHaveAccessibleName("Menu, current section");
    await user.click(menuButton());
    const panel = document.getElementById(menuButton().getAttribute("aria-controls"));
    const [main] = within(panel).getAllByRole("navigation");
    const careGroup = within(main).getAllByRole("region").find((region) => region.querySelector(".workspace-group__label").textContent === "My care");
    expect(within(careGroup).getByRole("link", { name: "Wellbeing" })).toHaveAttribute("aria-current", "page");
  });

  test("marks the current page inside its group and on the group button", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader("/medications");
    await screen.findByRole("option", { name: "Demo User (you)" });
    const navigation = screen.getByRole("navigation", { name: "Workspace" });
    const care = await within(navigation).findByRole("button", { name: "My care, current section" });
    expect(care).toHaveClass("nav-group__button--current");
    expect(within(navigation).getByRole("button", { name: "My records" })).not.toHaveClass("nav-group__button--current");
    expect(within(navigation).getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
    await user.click(care);
    expect(screen.getByRole("link", { name: "My medications" })).toHaveAttribute("aria-current", "page");
  });

  test("on an account page, the account button and the link inside the menu show it", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader("/security");
    await screen.findByRole("option", { name: "Demo User (you)" });
    expect(accountButton()).toHaveClass("account-menu__button--current");
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    await user.click(accountButton());
    expect(screen.getByRole("link", { name: "Account security" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "My profile" })).not.toHaveAttribute("aria-current");
  });

  test("shows the logo and public care link while signed out", () => {
    mockSignedIn = false;
    renderHeader();
    expect(screen.queryByRole("navigation", { name: "Main" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Workspace" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Account menu" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Menu/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Quick links" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Nabad/ })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Find care" })).toHaveAttribute("href", "/providers");
  });
});

describe("Account menu", () => {
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    mockSignedIn = true;
    jest.clearAllMocks();
  });

  test("opens with the user's initials button, and moves focus into the menu", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });

    expect(accountButton()).toHaveAttribute("aria-expanded", "false");
    expect(accountButton()).toHaveTextContent("DU");
    expect(screen.queryByRole("link", { name: "My profile" })).not.toBeInTheDocument();

    await user.click(accountButton());
    expect(accountButton()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(accountButton().getAttribute("aria-controls"));
    expect(panel).toBeInTheDocument();
    expect(within(panel).getByText("Demo User")).toBeInTheDocument();
    expect(within(panel).getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["My profile", "/profile"],
      ["Account security", "/security"],
      ["Care circle", "/care-circle"],
      ["Emergency information card", "/emergency-card"],
      ["Privacy Policy", "/privacy"],
    ]);
    expect(within(panel).getByRole("link", { name: "My profile" })).toHaveFocus();
  });

  test("Sign out is in the menu", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(accountButton());
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  test("Escape closes it and puts focus back on the button", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(accountButton());
    await user.keyboard("{Escape}");
    expect(accountButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "My profile" })).not.toBeInTheDocument();
    expect(accountButton()).toHaveFocus();
  });

  test("works from the keyboard: Enter opens, Tab moves through, tabbing out closes", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    accountButton().focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("link", { name: "My profile" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Account security" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Care circle" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Emergency information card" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Sign out" })).toHaveFocus();
    await user.tab();
    expect(accountButton()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  });

  test("Space toggles it, and clicking the button again closes it", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    accountButton().focus();
    await user.keyboard(" ");
    expect(accountButton()).toHaveAttribute("aria-expanded", "true");
    await user.click(accountButton());
    expect(accountButton()).toHaveAttribute("aria-expanded", "false");
  });

  test("clicking outside closes it", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(accountButton());
    fireEvent.mouseDown(document.body);
    expect(accountButton()).toHaveAttribute("aria-expanded", "false");
  });
});

describe("Phone menu", () => {
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    mockSignedIn = true;
    jest.clearAllMocks();
  });

  test("opens a panel with the main links, the profile switcher, the account links and Sign out", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader("/water-and-sleep");
    await screen.findByRole("option", { name: "Demo User (you)" });
    expect(menuButton()).toHaveAttribute("aria-expanded", "false");

    await user.click(menuButton());
    expect(menuButton()).toHaveAttribute("aria-expanded", "true");
    const panel = document.getElementById(menuButton().getAttribute("aria-controls"));
    const [main, account] = within(panel).getAllByRole("navigation");
    expect(main).toHaveAccessibleName("Main");
    expect(within(main).getAllByRole("link").map((link) => link.textContent)).toEqual(["Symptom check", "Dashboard", "My appointments", "My medications", "Medication overview", "Water and sleep", "Wellbeing", "My health", "My history", "My vitals", "My documents", "Visit preparation", "Health assistant", "Find care"]);
    // The same groups as the desktop dropdowns.
    expect(within(main).getAllByRole("region").map((group) => group.querySelector(".workspace-group__label").textContent)).toEqual(["My care", "My records"]);
    expect(within(main).getByRole("link", { name: "Water and sleep" })).toHaveAttribute("aria-current", "page");
    expect(account).toHaveAccessibleName("Account");
    expect(within(account).getAllByRole("link").map((link) => link.textContent)).toEqual([
      "My profile",
      "Account security",
      "Care circle",
      "Emergency information card",
      "Privacy Policy",
    ]);
    expect(within(panel).getByLabelText("Acting for")).toHaveValue("self");
    expect(within(panel).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    // Focus moves to the first link.
    expect(within(main).getByRole("link", { name: "Symptom check" })).toHaveFocus();
  });

  test("Escape closes it and puts focus back on Menu", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(menuButton());
    await user.keyboard("{Escape}");
    expect(menuButton()).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("mobile-menu")).not.toBeInTheDocument();
    expect(menuButton()).toHaveFocus();
  });

  test("switches the active profile from inside the panel", async () => {
    const user = userEvent.setup({ delay: null });
    const child = await fakeProfileApi.addLinkedProfile({ fullName: "Sami Haddad", dateOfBirth: "2018-04-02", relationship: "child" });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(menuButton());
    await user.selectOptions(screen.getByLabelText("Acting for"), child.id);
    expect(screen.getByLabelText("Acting for")).toHaveValue(child.id);
    expect(screen.getByLabelText("Active profile")).toHaveValue(child.id);
    expect(localStorage.getItem("nabad-active-profile-id")).toBe(child.id);
  });

  test("Sign out from the panel", async () => {
    const user = userEvent.setup({ delay: null });
    renderHeader();
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(menuButton());
    await user.click(within(document.getElementById("mobile-menu")).getByRole("button", { name: "Sign out" }));
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });
});

// Phones and tablets (no sidebar, under 64rem): a compact red 140 next to the bell on every signed-in page.
// Desktop keeps the sidebar's Emergency · 140 button instead (Held refresh, phase 3.1).
describe("the phone emergency button", () => {
  const realMatchMedia = window.matchMedia;
  const realWidth = window.innerWidth;
  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    mockSignedIn = true;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
    window.innerWidth = realWidth;
  });

  test.each(["/dashboard", "/symptoms", "/medications", "/profile", "/wellbeing"])("on %s: tel:140 next to the bell, named for the Red Cross", async (path) => {
    renderHeader(path);
    const call = await screen.findByRole("link", { name: "Call 140, Lebanese Red Cross emergency" });
    expect(call).toHaveAttribute("href", "tel:140");
    expect(call).toHaveTextContent(/^140$/);
    expect(call).toHaveClass("header-call");
    // Right before the bell, in the header's end group.
    const bell = document.querySelector(".notification-bell__button, .notification-bell button");
    expect(call.closest(".app-header__end")).not.toBeNull();
    expect(call.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("not on desktop, where the sidebar has its own Emergency · 140 button", async () => {
    window.matchMedia = (query) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    window.innerWidth = 1440;
    renderHeader("/dashboard");
    expect(await screen.findByRole("link", { name: "Emergency: call 140" })).toHaveAttribute("href", "tel:140");
    expect(screen.queryByRole("link", { name: "Call 140, Lebanese Red Cross emergency" })).toBeNull();
  });

  test("not while signed out (the public pages have their own emergency strip)", async () => {
    mockSignedIn = false;
    renderHeader("/providers");
    await act(async () => {});
    expect(screen.queryByRole("link", { name: "Call 140, Lebanese Red Cross emergency" })).toBeNull();
  });
});

describe("Team dashboard link", () => {
  const openAccountMenu = async (user) => {
    await screen.findByRole("option", { name: "Demo User (you)" });
    await user.click(screen.getByRole("button", { name: "Account menu" }));
    return screen.getByRole("navigation", { name: "Account" });
  };

  beforeEach(() => {
    localStorage.clear();
    fakeProfileApi.resetFakeProfiles();
    mockSignedIn = true;
    resetTeamAccessCache();
    checkTeamAccess.mockReset();
  });
  afterEach(() => {
    resetTeamAccessCache();
    checkTeamAccess.mockImplementation(() => Promise.resolve(false));
  });

  test("is hidden by default: the API answers 404 for anyone who is not on the team", async () => {
    checkTeamAccess.mockResolvedValue(false);
    const user = userEvent.setup({ delay: null });
    renderHeader();
    const menu = await openAccountMenu(user);
    expect(checkTeamAccess).toHaveBeenCalledTimes(1);
    expect(within(menu).queryByRole("link", { name: "Team dashboard" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Team dashboard" })).not.toBeInTheDocument();
  });

  test("stays hidden while the check is still running, and when it fails", async () => {
    let finish;
    checkTeamAccess.mockReturnValue(new Promise((resolve, reject) => { finish = reject; }));
    const user = userEvent.setup({ delay: null });
    renderHeader();
    const menu = await openAccountMenu(user);
    expect(within(menu).queryByRole("link", { name: "Team dashboard" })).not.toBeInTheDocument();
    await act(async () => { finish(new Error("offline")); });
    expect(within(menu).queryByRole("link", { name: "Team dashboard" })).not.toBeInTheDocument();
  });

  test("is shown at the end of the account menu when the API answers 204", async () => {
    checkTeamAccess.mockResolvedValue(true);
    const user = userEvent.setup({ delay: null });
    renderHeader();
    const menu = await openAccountMenu(user);
    const link = await within(menu).findByRole("link", { name: "Team dashboard" });
    expect(link).toHaveAttribute("href", "/team-dashboard");
    expect(within(menu).getAllByRole("link").at(-1)).toBe(link);
  });

  test("is not checked for when signed out", async () => {
    mockSignedIn = false;
    renderHeader("/providers");
    await act(async () => {});
    expect(checkTeamAccess).not.toHaveBeenCalled();
    expect(screen.queryByRole("link", { name: "Team dashboard" })).not.toBeInTheDocument();
  });
});
