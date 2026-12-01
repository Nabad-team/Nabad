// Automated tests for the page frame: the browser tab title, the link preview tags and the site footer.
import { render, screen, within } from "@testing-library/react";
import PageLayout, { pageTitle, STATUS_PAGE_URL } from "../components/ui/PageLayout";

// next/head only fills <head> inside a running Next.js app; here it renders its tags in place.
jest.mock("next/head", () => ({ __esModule: true, default: ({ children }) => <>{children}</> }));

const meta = (attribute, name) => document.querySelector(`meta[${attribute}="${name}"]`)?.getAttribute("content");

describe("PageLayout", () => {
  test("titles a page as '<page> · Nabad'", () => {
    expect(pageTitle("Log in")).toBe("Log in · Nabad");
    expect(pageTitle("My profile")).toBe("My profile · Nabad");
  });

  test("uses the site title when no page title is given (the landing page)", () => {
    expect(pageTitle()).toBe("Nabad: know where to go when it matters");
  });

  test("skip link targets a programmatically focusable main landmark without adding a tab stop", () => {
    render(<PageLayout title="Test">Main content</PageLayout>);
    expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
    expect(screen.getByRole("main")).toHaveAttribute("tabindex", "-1");
  });

  test("sets the tab title, description and Open Graph preview", () => {
    render(<PageLayout title="Dashboard">content</PageLayout>);

    expect(document.querySelector("title")).toHaveTextContent("Dashboard · Nabad");
    expect(meta("name", "description")).toMatch(/hospital/);
    expect(meta("property", "og:title")).toBe("Dashboard · Nabad");
    expect(meta("property", "og:description")).toBe(meta("name", "description"));
    expect(meta("property", "og:image")).toBe("https://nabad-psi.vercel.app/og-image.png");
  });

  test("every page gets a footer with the legal links, help, the status page, the disclaimer and the team credit", () => {
    render(<PageLayout title="Dashboard">content</PageLayout>);

    const footer = screen.getByRole("contentinfo");
    const links = within(within(footer).getByRole("navigation", { name: "Footer" })).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Privacy", "/privacy"],
      ["Terms of Use", "/terms"],
      ["Help", "/help"],
      ["Contact", "/contact"],
      ["Status", STATUS_PAGE_URL],
    ]);
    expect(STATUS_PAGE_URL).toBe("https://stats.uptimerobot.com/GFwdUOKlhv");
    const status = within(footer).getByRole("link", { name: "Status" });
    expect(status).toHaveAttribute("target", "_blank");
    expect(status).toHaveAttribute("rel", "noopener noreferrer");
    expect(footer).toHaveTextContent("Nabad gives guidance, not a diagnosis. In an emergency, call 140.");
    expect(within(footer).getByRole("link", { name: "140" })).toHaveAttribute("href", "tel:140");
    expect(footer).toHaveTextContent("© 2026 Nabad");
    expect(footer).toHaveTextContent("Built by Team 3 for CMPS 271 at the American University of Beirut.");
  });

  test("a page's own note goes above the site footer, outside it", () => {
    render(<PageLayout title="Privacy Policy" footer={<p>A page note</p>}>content</PageLayout>);

    expect(screen.getByText("A page note")).toBeInTheDocument();
    expect(within(screen.getByRole("contentinfo")).queryByText("A page note")).not.toBeInTheDocument();
  });
});

describe("Signed-in page template", () => {
  test("pages with a header use the header's wide column; pages without one keep the content column", () => {
    const { unmount } = render(<PageLayout title="My vitals" header={<header>bar</header>}>content</PageLayout>);
    expect(screen.getByRole("main")).toHaveClass("container", "container--wide");
    unmount();
    render(<PageLayout title="Log in">content</PageLayout>);
    expect(screen.getByRole("main")).not.toHaveClass("container--wide");
  });

  test("an explicit width still wins", () => {
    render(<PageLayout title="Test" width="content" header={<header>bar</header>}>content</PageLayout>);
    expect(screen.getByRole("main")).not.toHaveClass("container--wide");
  });
});
