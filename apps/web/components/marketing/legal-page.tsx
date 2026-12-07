import React, { type ReactNode } from "react";
import { Motif } from "../ui/culture.js";
import { Check } from "../ui/icons.js";
import { dancingScript, SiteFooter, SiteHeader } from "./site-chrome.js";
import "./legal.css";

/**
 * Khung dùng chung cho các trang pháp lý công khai (`/privacy`, `/terms`).
 *
 * Trang pháp lý phải đọc được, trích dẫn được và neo được tới từng mục — vì
 * người dùng, phụ huynh hoặc cơ quan chức năng sẽ dẫn link tới một điều khoản
 * cụ thể. Nên mỗi mục là một `<section id>` và mục lục bên trái sinh tự động từ
 * chính danh sách `sections` đó: không thể có mục lục lệch với nội dung.
 */

export interface LegalSection {
  /** Neo URL, ví dụ `quyen-cua-ban` → `/privacy#quyen-cua-ban`. */
  id: string;
  title: string;
  body: ReactNode;
}

export interface LegalPageProps {
  title: string;
  lede: string;
  /** Ngày hiệu lực, dạng người đọc được: "01/01/2026". */
  effectiveDate: string;
  /** Ngày cập nhật gần nhất. */
  updatedDate: string;
  version: string;
  sections: LegalSection[];
}

export function LegalPage({ title, lede, effectiveDate, updatedDate, version, sections }: LegalPageProps) {
  return (
    <div className={`lp ${dancingScript.variable}`}>
      <SiteHeader />
      <main>
        <section className="legal-hero">
          <Motif name="drum" className="deco h-legal-drum" />
          <Motif name="chim-lac" className="deco h-legal-lac" />
          <div className="wrap inner">
            <h1>{title}</h1>
            <p className="lede">{lede}</p>
            <p className="stamp">
              <span>Phiên bản {version}</span>
              <span>Hiệu lực từ {effectiveDate}</span>
              <span>Cập nhật {updatedDate}</span>
            </p>
          </div>
        </section>

        <div className="wrap legal-body">
          <nav className="legal-toc" aria-label="Mục lục">
            <h2>Nội dung</h2>
            <ol>
              {sections.map((section) => (
                <li key={section.id}>
                  <a href={`#${section.id}`}>{section.title}</a>
                </li>
              ))}
            </ol>
          </nav>

          <div className="legal-main">
            {sections.map((section) => (
              <section key={section.id} id={section.id}>
                <h2>{section.title}</h2>
                {section.body}
              </section>
            ))}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

/**
 * Khối "Căn cứ pháp lý" đặt cuối một mục. Mỗi mục nêu cam kết đều phải chỉ ra
 * điều luật tương ứng, để người đọc tự kiểm chứng thay vì tin lời hứa suông.
 */
export function LegalCite({ items }: { items: string[] }) {
  return (
    <div className="legal-cite">
      <b>Căn cứ pháp lý</b>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** Danh sách cam kết có dấu tích, dùng ở mục cam kết đầu trang chính sách. */
export function LegalPledge({ items }: { items: ReactNode[] }) {
  return (
    <ul className="legal-pledge">
      {items.map((item, index) => (
        <li key={index}>
          <Check aria-hidden="true" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Bảng dữ liệu — mục đích — căn cứ, cuộn ngang được trên điện thoại. */
export function LegalTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="legal-table-scroll">
      <table className="legal-table">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
