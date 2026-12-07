import { AppShell } from "../../components/app-shell.js";
import { DemoPreview } from "../../components/demo-preview.js";
import { AppQueryProvider } from "../../components/query-provider.js";

export default function DemoPage() {
  return (
    <AppQueryProvider userId="demo-preview">
      <AppShell userName="Bản demo" userEmail="teacher.demo@1giaovien.example" demoMode>
        <DemoPreview />
      </AppShell>
    </AppQueryProvider>
  );
}
