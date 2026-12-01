import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/compat/router";
import Logo from "./Logo";
import Avatar from "./Avatar";
import Button from "./ui/Button";
import { useActiveProfile } from "../context/ActiveProfileContext";
import { useSignedIn } from "./SessionTimeout";
import { signOut } from "../lib/session";
import { useAccessibility } from "../context/AccessibilityContext";
import { providerText } from "../lib/providerText";
import useDisclosure from "./useDisclosure";
import NotificationBell from "./NotificationBell";
import HeldIcon from "./ui/HeldIcon";
import HeaderSearch from "./HeaderSearch";
import NavIcon from "./NavIcon";
import BottomTabBar from "./BottomTabBar";
import useDesktopLayout from "./useDesktopLayout";
import { checkTeamAccess } from "../lib/usageApi";

// The main sections, in the order they appear. A new top-level page goes here.
// Each label is exactly the page's title, so people see the same name in the menu, the tab and the heading.
// (shortLabel is kept equal to label: the simplified mode used to show different words, which didn't match the titles.)
const link = (href, label, icon) => ({ href, label, shortLabel: label, icon });
export const MAIN_LINKS = [
  link("/symptoms", "Symptom check", "symptom"),
  link("/dashboard", "Dashboard", "dashboard"),
  link("/my-health", "My health", "health"),
  link("/my-history", "My history", "history"),
  link("/vitals", "My vitals", "vitals"),
  link("/visit-prep", "Visit preparation", "summary"),
  link("/health-assistant", "Health assistant", "results"),
  link("/medications", "My medications", "medications"),
  link("/medication-overview", "Medication overview", "overview"),
  link("/appointments", "My appointments", "calendar"),
  link("/water-and-sleep", "Water and sleep", "wellbeing"),
  link("/wellbeing", "Wellbeing", "calm"),
  link("/providers", providerText("title"), "care"),
];
// Pages about the account itself, in the account menu.
export const ACCOUNT_LINKS = [
  { href: "/profile", label: "My profile", shortLabel: "My profile" },
  { href: "/security", label: "Account security", shortLabel: "Account security" },
  { href: "/care-circle", label: "Care circle", shortLabel: "Care circle" },
  { href: "/emergency-card", label: "Emergency information card", shortLabel: "Emergency information card" },
  { href: "/privacy", label: "Privacy Policy", shortLabel: "Privacy Policy" },
];
// Shown at the end of the account menu, only when the API says this account is on the team (GET /api/usage/access
// answers 204). The team list stays on the server; everyone else never sees the link.
export const TEAM_DASHBOARD_LINK = { href: "/team-dashboard", label: "Team dashboard", shortLabel: "Team dashboard" };

// One check per signed-in account and page load (the answer is kept until the page reloads, which sign-out does).
const teamAccessByAccount = new Map();
export function resetTeamAccessCache() { teamAccessByAccount.clear(); }
function useTeamAccess(signedIn, accountId) {
  const [isTeam, setIsTeam] = useState(false);
  useEffect(() => {
    if (!signedIn || !accountId) { setIsTeam(false); return undefined; }
    let current = true;
    if (!teamAccessByAccount.has(accountId)) teamAccessByAccount.set(accountId, checkTeamAccess().catch(() => false));
    teamAccessByAccount.get(accountId).then((allowed) => { if (current) setIsTeam(allowed === true); });
    return () => { current = false; };
  }, [signedIn, accountId]);
  return isTeam;
}

const DOCUMENT_LINK = link("/medical-documents", "My documents", "documents");
const WORKSPACE_LINKS = [...MAIN_LINKS.slice(0, -1), DOCUMENT_LINK, MAIN_LINKS[MAIN_LINKS.length - 1]];
const WORKSPACE_BY_HREF = new Map(WORKSPACE_LINKS.map((item) => [item.href, item]));
// The phone bottom tab bar: these three links, then Menu.
const TAB_LINKS = ["/symptoms", "/dashboard", "/providers"].map((href) => WORKSPACE_BY_HREF.get(href));
// The workspace navigation, in order: single links, and two groups that open as dropdowns on desktop.
// The phone menu shows the same items in the same order, with the groups as labelled card lists.
export const NAV_ITEMS = [
  { href: "/symptoms" },
  { href: "/dashboard" },
  { id: "my-care", label: "My care", icon: "medications", links: ["/appointments", "/medications", "/medication-overview", "/water-and-sleep", "/wellbeing"] },
  { id: "my-records", label: "My records", icon: "documents", links: ["/my-health", "/my-history", "/vitals", "/medical-documents", "/visit-prep"] },
  { href: "/health-assistant" },
  { href: "/providers" },
].map((item) => item.href ? WORKSPACE_BY_HREF.get(item.href) : { ...item, links: item.links.map((href) => WORKSPACE_BY_HREF.get(href)) });
export const WORKSPACE_GROUPS = NAV_ITEMS.filter((item) => item.links);

// Keep the current-page indicator in sync with client-side navigation.
function useCurrentPath() {
  const router = useRouter();
  const [path, setPath] = useState("");
  useEffect(() => { setPath(window.location.pathname); }, [router?.asPath]);
  return path;
}

function NavLinks({ links, path, className, simplified = false, cards = false, compact = false }) {
  return (
    <ul className={className}>
      {links.map(({ href, label, shortLabel, icon }) => (
        <li key={href}>
          <Link
            href={href}
            className={cards ? "app-nav__card" : undefined}
            aria-current={path === href ? "page" : undefined}
            aria-label={simplified || compact ? label : undefined}
          >
            {cards && <NavIcon name={icon} />}
            <span>{simplified || compact ? shortLabel : label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// A desktop dropdown ("My care", "My records"): a disclosure button, not an ARIA menu, so links stay links.
// Enter or Space opens it and focus moves to the first link; Down and Up move between links (Down/Up on the closed
// button opens it at the first/last link), Home and End jump; Escape closes it and returns to the button;
// clicking outside or tabbing out closes it. The group shows as current when one of its pages is open.
function NavGroup({ group, path, icon = false }) {
  const disclosure = useDisclosure();
  const focusLast = useRef(false);
  const current = group.links.some((item) => item.href === path);
  const panelId = `nav-group-${group.id}`;

  useEffect(() => {
    if (disclosure.open && focusLast.current) {
      const links = disclosure.panelRef.current?.querySelectorAll("a");
      links?.[links.length - 1]?.focus();
    }
    focusLast.current = false;
  }, [disclosure.open, disclosure.panelRef]);

  function onButtonKeyDown(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (disclosure.open) {
      const links = [...(disclosure.panelRef.current?.querySelectorAll("a") || [])];
      (event.key === "ArrowDown" ? links[0] : links[links.length - 1])?.focus();
      return;
    }
    focusLast.current = event.key === "ArrowUp";
    disclosure.toggle();
  }

  function onPanelKeyDown(event) {
    const links = [...disclosure.panelRef.current.querySelectorAll("a")];
    const index = links.indexOf(document.activeElement);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: links.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    links[(next + links.length) % links.length].focus();
  }

  return (
    <li className="nav-group">
      <button
        ref={disclosure.buttonRef}
        type="button"
        className={`nav-group__button${current ? " nav-group__button--current" : ""}`}
        aria-expanded={disclosure.open}
        aria-controls={panelId}
        aria-label={current ? `${group.label}, current section` : undefined}
        onClick={disclosure.toggle}
        onKeyDown={onButtonKeyDown}
      >
        {icon && <NavIcon name={group.icon} />}
        <span>{group.label}</span>
        <svg className="nav-group__chevron" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      {disclosure.open && (
        <ul id={panelId} ref={disclosure.panelRef} className="nav-group__panel" onKeyDown={onPanelKeyDown}>
          {group.links.map(({ href, label, icon }) => (
            <li key={href}>
              <Link href={href} aria-current={path === href ? "page" : undefined} onClick={disclosure.close}>
                <NavIcon name={icon} />
                <span>{label}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// Desktop header (40 to 64rem): one row. Sidebar (64rem and up): the same items in a column, with icons.
// Phones: the same items as cards, the groups under their labels.
function WorkspaceLinks({ path, mobile = false, sidebar = false }) {
  if (!mobile) {
    return <ul className={sidebar ? "workspace-nav__list workspace-nav__list--sidebar" : "workspace-nav__list"}>
      {NAV_ITEMS.map((item) => item.links ? <NavGroup key={item.id} group={item} path={path} icon={sidebar} /> : (
        <li key={item.href}>
          <Link href={item.href} aria-current={path === item.href ? "page" : undefined}>
            {sidebar && <NavIcon name={item.icon} />}
            <span>{item.label}</span>
          </Link>
        </li>
      ))}
    </ul>;
  }
  // Consecutive single links share one unlabelled card list; each group gets its label.
  const sections = [];
  for (const item of NAV_ITEMS) {
    if (item.links) sections.push(item);
    else if (sections.length && !sections[sections.length - 1].id) sections[sections.length - 1].links.push(item);
    else sections.push({ links: [item] });
  }
  return <div className="workspace-groups workspace-groups--mobile">
    {sections.map((section, index) => section.id ? (
      <section key={section.id} className="workspace-group" aria-labelledby={`workspace-mobile-${section.id}`}>
        <p id={`workspace-mobile-${section.id}`} className="workspace-group__label">{section.label}</p>
        <NavLinks links={section.links} path={path} className="mobile-menu__list mobile-menu__cards" cards />
      </section>
    ) : (
      <NavLinks key={`links-${index}`} links={section.links} path={path} className="mobile-menu__list mobile-menu__cards" cards />
    ))}
  </div>;
}

function ProfileSwitcher({ id, showLabel }) {
  const { selfProfile, linkedProfiles = [], activeProfile, switchProfile } = useActiveProfile() || {};
  if (!selfProfile || !activeProfile) return null;
  return (
    <div className="profile-switcher">
      {showLabel && <label htmlFor={id} className="field__label">Acting for</label>}
      <select
        id={id}
        aria-label={showLabel ? undefined : "Active profile"}
        className="input profile-select"
        value={activeProfile.id}
        onChange={(e) => switchProfile(e.target.value)}
      >
        <option value={selfProfile.id}>{selfProfile.fullName} (you)</option>
        {linkedProfiles.map((profile) => (
          <option key={profile.id} value={profile.id}>{profile.fullName} ({profile.relationship})</option>
        ))}
      </select>
    </div>
  );
}

// The desktop sidebar (64rem and up): the logo, the workspace navigation (the same "Workspace" landmark, links and
// dropdowns as the header row it replaces), then the emergency call and the signed-in person, which links to
// My profile. The account menu, search, notifications and "Acting for" stay in the header's top row.
function Sidebar({ path, selfProfile }) {
  return (
    <div className="app-sidebar">
      <Logo href="/dashboard" />
      <nav aria-label="Workspace" className="workspace-nav workspace-nav--sidebar">
        <WorkspaceLinks path={path} sidebar />
      </nav>
      <div className="app-sidebar__end">
        <a href="tel:140" className="button button--danger button--block app-sidebar__emergency" aria-label="Emergency: call 140">
          Emergency · <span className="num">140</span>
        </a>
        {selfProfile && (
          <Link href="/profile" className="app-sidebar__person" aria-current={path === "/profile" ? "page" : undefined}>
            <Avatar name={selfProfile.fullName} size={36} />
            <span>{selfProfile.fullName}</span>
          </Link>
        )}
      </div>
    </div>
  );
}

// The signed-in header.
//   Desktop: logo and account controls, with the workspace navigation in one row below
//            (single links plus the "My care" and "My records" dropdowns).
//   From 64rem (1024px): the navigation moves into the left sidebar (Sidebar above); the header keeps search,
//            notifications, "Acting for" and the account menu.
//   Phones (under 40rem / 640px): logo, search and the notifications bell at the top, and the bottom tab bar
//            (components/BottomTabBar.js) whose Menu tab opens a panel with everything else, just above the bar.
// The current page is marked with aria-current="page" (and highlighted) wherever its link appears.
export default function AppHeader() {
  const { selfProfile, activeProfile } = useActiveProfile() || {};
  const { preferences } = useAccessibility();
  const signedIn = useSignedIn();
  const path = useCurrentPath();
  const account = useDisclosure();
  const mobile = useDisclosure();
  const isTeam = useTeamAccess(signedIn, selfProfile?.id);
  const accountLinks = isTeam ? [...ACCOUNT_LINKS, TEAM_DASHBOARD_LINK] : ACCOUNT_LINKS;
  const accountPage = accountLinks.some((link) => link.href === path);
  const desktop = useDesktopLayout();
  const sidebar = signedIn && desktop;

  return (
    <>
      {sidebar && <Sidebar path={path} selfProfile={selfProfile} />}
      <header className={sidebar ? "site-header app-header app-header--with-sidebar" : "site-header app-header"}>
        <div className="container container--wide app-header__bar">
          {!sidebar && <Logo href={signedIn ? "/dashboard" : "/"} />}
          {!signedIn && <nav aria-label="Public"><Link href="/providers">{providerText("title")}</Link></nav>}
          {signedIn && <HeaderSearch key={activeProfile?.id || "pending"} profileId={activeProfile?.id} profileName={activeProfile?.fullName} />}

          {signedIn && (
            <div className="app-header__end">
              {/* Phones and tablets (no sidebar): the emergency call is always one tap away, next to the bell. The
                  desktop sidebar has its own "Emergency · 140" button instead. */}
              {!sidebar && (
                <a href="tel:140" className="header-call" aria-label="Call 140, Lebanese Red Cross emergency">
                  <HeldIcon name="phone" size="1rem" />140
                </a>
              )}
              <NotificationBell />
              <div className="app-header__account app-header__desktop">
                <ProfileSwitcher id="profile-switcher-desktop" />
                <div className="account-menu">
                  <button
                    ref={account.buttonRef}
                    type="button"
                    className={`account-menu__button${accountPage ? " account-menu__button--current" : ""}`}
                    aria-expanded={account.open}
                    aria-controls="account-menu"
                    aria-label="Account menu"
                    onClick={account.toggle}
                  >
                    <span aria-hidden="true" className="account-menu__avatar">
                      <Avatar name={selfProfile?.fullName} size={36} />
                    </span>
                    <svg className="account-menu__chevron" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
                      <path d="M2.5 4.5 6 8l3.5-3.5" />
                    </svg>
                  </button>
                  {account.open && (
                    <div id="account-menu" ref={account.panelRef} className="account-menu__panel">
                      {selfProfile && (
                        <p className="account-menu__who">
                          <strong>{selfProfile.fullName}</strong>
                          {selfProfile.email && <span className="text-muted">{selfProfile.email}</span>}
                        </p>
                      )}
                      <nav aria-label="Account">
                        <NavLinks links={accountLinks} path={path} className="account-menu__list" simplified={preferences.simplifiedMode} />
                      </nav>
                      <Button variant="secondary" size="small" block onClick={() => signOut()}>Sign out</Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {signedIn && !sidebar && (
          <nav aria-label="Workspace" className="workspace-nav container container--wide">
            <WorkspaceLinks path={path} />
          </nav>
        )}

        {signedIn && mobile.open && (
          <div id="mobile-menu" ref={mobile.panelRef} className="mobile-menu">
            <div className="container container--wide">
              <nav aria-label="Main">
                <WorkspaceLinks path={path} mobile />
              </nav>
              <ProfileSwitcher id="profile-switcher-mobile" showLabel />
              <nav aria-label="Account">
                <NavLinks links={accountLinks} path={path} className="mobile-menu__list" simplified={preferences.simplifiedMode} />
              </nav>
              <Button variant="secondary" block onClick={() => signOut()}>Sign out</Button>
            </div>
          </div>
        )}
      </header>
      {signedIn && !sidebar && <BottomTabBar tabs={TAB_LINKS} path={path} menu={mobile} />}
    </>
  );
}
