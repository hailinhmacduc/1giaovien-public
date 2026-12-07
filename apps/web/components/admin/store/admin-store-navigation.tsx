import { IntentNavigationLink as Link } from "../../intent-navigation-link.js";
import React from "react";

const sections = [
  { id: "catalog", label: "Sản phẩm & dịch vụ", href: "/admin/store" },
  { id: "categories", label: "Danh mục", href: "/admin/store/categories" },
  { id: "presentation", label: "Giao diện Store", href: "/admin/store/presentation" },
] as const;

export function AdminStoreNavigation({ active }: { active: (typeof sections)[number]["id"] }): JSX.Element {
  return (
    <nav aria-label="Quản lý Store" className="overflow-x-auto border-b border-canvas-200 pb-1">
      <ul className="flex min-w-max gap-2">
        {sections.map((section) => {
          const isActive = section.id === active;
          return <li key={section.id}><Link href={section.href} prefetch={false} aria-current={isActive ? "page" : undefined} className={`inline-flex rounded-lg px-3 py-2 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-brand-500 ${isActive ? "bg-brand-600 text-white" : "text-ink-600 hover:bg-canvas-100 hover:text-ink-900"}`}>{section.label}</Link></li>;
        })}
      </ul>
    </nav>
  );
}
