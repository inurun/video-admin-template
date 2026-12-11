import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SidebarProvider, SidebarRail } from "@/app/components/ui/sidebar";

const renderRail = (open: boolean) =>
  renderToStaticMarkup(
    createElement(SidebarProvider, { open }, createElement(SidebarRail, { width: 256 })),
  );

describe("SidebarRail", () => {
  it("renders while expanded", () => {
    expect(renderRail(true)).toContain('data-slot="sidebar-rail"');
  });

  it("does not render while collapsed", () => {
    expect(renderRail(false)).not.toContain('data-slot="sidebar-rail"');
  });
});
