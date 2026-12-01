import DashboardConsole from "@/components/DashboardConsole";

// The console lives in the layout so it keeps running (and logging visits) while history is open
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <DashboardConsole>{children}</DashboardConsole>;
}
