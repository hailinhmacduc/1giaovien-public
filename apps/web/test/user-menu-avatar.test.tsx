/** @vitest-environment jsdom */
import React from "react";
import { cleanup, render as renderUi, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../lib/supabase/client.js", () => ({ createBrowserSupabase: () => ({ auth: { signOut: vi.fn() } }) }));

import { UserMenu } from "../components/user-menu.js";

const avatarUrl = "https://db.example.com/storage/v1/object/public/avatars/teachers/11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.webp";

function render(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderUi(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

afterEach(() => cleanup());

describe("header user cluster", () => {
  it("shows the teacher's photo once they have uploaded one", () => {
    const { container } = render(<UserMenu name="Nam Khánh" email="demo@example.test" avatarUrl={avatarUrl} />);

    expect(container.querySelector(`img[src="${avatarUrl}"]`)).toBeTruthy();
    expect(screen.queryByText("NK")).toBeNull();
  });

  it("keeps the initials when no photo has been uploaded", () => {
    const { container } = render(<UserMenu name="Nam Khánh" email="demo@example.test" avatarUrl={null} />);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("NK")).toBeTruthy();
  });
});
