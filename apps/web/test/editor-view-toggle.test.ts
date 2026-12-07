import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorViewToggle } from "../components/editor/editor-view-toggle.js";

describe("EditorViewToggle", () => {
  it("marks read mode active and exposes both Vietnamese mode labels", () => {
    const markup = renderToStaticMarkup(
      React.createElement(EditorViewToggle, { value: "read", onChange: () => undefined }),
    );

    expect(markup).toContain("Đọc giáo án");
    expect(markup).toContain("Chỉnh sửa");
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toContain('aria-pressed="false"');
  });
});
