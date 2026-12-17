"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowLeftRight,
  CalendarClock,
  CreditCard,
  LayoutDashboard,
  LogOut,
  PiggyBank,
  Settings,
  Wallet,
} from "lucide-react";
import { signOutAction } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/", label: "Visão Geral", shortLabel: "Início", icon: LayoutDashboard },
  {
    href: "/transactions",
    label: "Extrato",
    shortLabel: "Extrato",
    icon: ArrowLeftRight,
  },
  { href: "/cards", label: "Cartões", shortLabel: "Cartões", icon: CreditCard },
  {
    href: "/recurring",
    label: "Recorrentes",
    shortLabel: "Fixas",
    icon: CalendarClock,
  },
  {
    href: "/investments",
    label: "Caixinhas",
    shortLabel: "Metas",
    icon: PiggyBank,
  },
  {
    href: "/settings",
    label: "Configurações",
    shortLabel: "Ajustes",
    icon: Settings,
  },
] as const;

interface DashboardNavProps {
  userEmail: string;
}

export function DashboardNav({ userEmail }: DashboardNavProps) {
  const pathname = usePathname();

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col md:border-r md:bg-card">
        <div className="flex h-16 items-center gap-2 border-b px-6">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wallet className="h-4 w-4" />
          </div>
          <span className="font-semibold tracking-tight">Finanças</span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Menu principal">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                )}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t p-4">
          <p className="mb-3 truncate text-xs text-muted-foreground" title={userEmail}>
            {userEmail}
          </p>
          <form action={signOutAction}>
            <Button variant="outline" size="sm" className="w-full" type="submit">
              <LogOut className="h-4 w-4" />
              Sair
            </Button>
          </form>
        </div>
      </aside>

      {/* Mobile Top Header */}
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-card px-4 md:hidden">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wallet className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold">Finanças</span>
        </div>
        <form action={signOutAction}>
          <Button variant="ghost" size="sm" type="submit" aria-label="Sair">
            <LogOut className="h-4 w-4" />
            Sair
          </Button>
        </form>
      </header>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navegação inferior"
        className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-6 border-t bg-card md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex flex-col items-center justify-center gap-1 py-2 text-[11px] font-medium transition-colors",
                active
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{item.shortLabel}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
