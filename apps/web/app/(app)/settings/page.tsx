import { SettingsPage } from "../../../components/settings/settings-page.js";

export default async function SettingsRoute({ searchParams }: { searchParams: Promise<{ onboarding?: string }> }) {
  const params = await searchParams;
  return <SettingsPage persisted onboarding={params.onboarding === "1"} />;
}
