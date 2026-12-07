import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminStandaloneShell } from "../../components/admin/admin-standalone-shell.js";

export const metadata: Metadata = {
  title: "Admin Console | 1giaovien",
};

export default function AdminLayout({ children }: { children: ReactNode }): JSX.Element {
  return <AdminStandaloneShell>{children}</AdminStandaloneShell>;
}
