import { redirect } from "next/navigation";
import { DashboardNav } from "@/components/dashboard-nav";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const ownerUserId = process.env.SUPABASE_OWNER_USER_ID?.trim();
  if (!user || (ownerUserId && user.id !== ownerUserId)) {
    redirect("/login");
  }

  return (
    <div className="flex min-h-screen flex-col bg-muted/30 md:flex-row">
      <DashboardNav userEmail={user.email ?? "Usuário autenticado"} />
      <main className="flex-1 p-4 pb-20 md:p-8 md:pb-8">{children}</main>
    </div>
  );
}
