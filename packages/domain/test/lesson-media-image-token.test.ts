import { describe, expect, it } from "vitest";
import { listDocxDrawingTokens, parseDocxImageRels, splitImageTokens } from "../src/lesson-media/image-token.js";

const RELS = `<Relationships><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpeg"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://x"/></Relationships>`;
const picture = `<w:drawing><wp:inline><wp:extent cx="1499190" cy="1454864"/><a:blip r:embed="rId7"/></wp:inline></w:drawing>`;

describe("dấu hình trong giáo án", () => {
  it("chỉ lấy quan hệ loại ảnh", () => {
    expect([...parseDocxImageRels(RELS)]).toEqual([["rId7", "image1.jpeg"]]);
  });

  it("liệt kê hình theo thứ tự, bỏ bản sao trong mc:Fallback và nét trang trí", () => {
    const xml = `<w:body><w:p><mc:AlternateContent><mc:Choice>${picture}</mc:Choice><mc:Fallback>${picture}</mc:Fallback></mc:AlternateContent></w:p>`
      + `<w:p><w:drawing><wp:anchor><wp:extent cx="635" cy="635"/></wp:anchor></w:drawing></w:p>`
      + `<w:p>${picture}</w:p></w:body>`;
    expect(listDocxDrawingTokens(xml, RELS)).toEqual(["[hình:image1.jpeg:157x153]", "", "[hình:image1.jpeg:157x153]"]);
  });

  it("tách chữ và hình, nhận cả dấu cũ", () => {
    expect(splitImageTokens("Bài [hình:a.png:10x20] và [hình].")).toEqual([
      { kind: "text", text: "Bài " },
      { kind: "image", raw: "[hình:a.png:10x20]", token: { name: "a.png", width: 10, height: 20 } },
      { kind: "text", text: " và " },
      { kind: "image", raw: "[hình]", token: { name: null, width: null, height: null } },
      { kind: "text", text: "." },
    ]);
  });
});
