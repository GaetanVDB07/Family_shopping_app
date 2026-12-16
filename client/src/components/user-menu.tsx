import { useRef, useState } from "react";
import { useLocation } from "wouter";
import { Download, Home, Menu, Settings, Lightbulb, Store, Wallet } from "lucide-react";
import { useAppInstall } from "@/hooks/use-app-install";
import { trackUsage } from "@/lib/usage";
import { InstallHelp } from "@/components/install-help";
import type { UserFamilyMembership } from "@shared/schema";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface UserMenuProps {
  currentFamily: UserFamilyMembership | undefined;
  isOfflineMembership: boolean;
  beforeNavigate: () => void;
  openTool?: (tool: "Tips" | "Prijzen" | "Budget") => void;
}

export function UserMenu({ currentFamily, isOfflineMembership, beforeNavigate, openTool }: UserMenuProps) {
  const [, setLocation] = useLocation();
  const menuButton = useRef<HTMLButtonElement>(null);
  const requestInstall = useAppInstall();
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const currentFamilyId = currentFamily?.familyId;
  const navigate = (path: string) => {
    beforeNavigate();
    setLocation(path);
  };

  return <>
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={menuButton}
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink-0 text-white hover:bg-white/20"
          aria-label="Menu openen"
        >
          <Menu className="h-5 w-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <div className="px-2 py-1.5">
          <div className="truncate text-sm font-medium">
            {currentFamily?.familyName || "Boodschappen"}
          </div>
          <div className="text-xs text-muted-foreground">
            {isOfflineMembership ? "Offline" : currentFamily?.role === "admin" ? "Admin" : "Lid"}
          </div>
        </div>
        <DropdownMenuSeparator />
        {openTool && <>
          {([["Prijzen", Store], ["Budget", Wallet], ["Tips", Lightbulb]] as const).map(([name, Icon]) =>
            <DropdownMenuItem key={name} className="min-h-11" onSelect={() => openTool(name)}>
              <Icon className="mr-2 size-4" />{name}
            </DropdownMenuItem>)}
          <DropdownMenuSeparator />
        </>}
        <DropdownMenuItem onSelect={() => navigate("/families")}>
          <Home className="mr-2 h-4 w-4" />
          Alle families
        </DropdownMenuItem>
        {currentFamilyId ? (
          <DropdownMenuItem onSelect={() => navigate(`/settings/${currentFamilyId}`)}>
            <Settings className="mr-2 h-4 w-4" />
            Instellingen
          </DropdownMenuItem>
        ) : null}
        {requestInstall && (
          <DropdownMenuItem className="min-h-11" onSelect={async () => {
            if (await requestInstall() === "manual") {
              trackUsage("install_help");
              setShowInstallHelp(true);
            }
          }}>
            <Download className="mr-2 size-4" aria-hidden />
            Installeer Shopy
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
    {requestInstall && showInstallHelp && <InstallHelp
      onClose={() => setShowInstallHelp(false)}
      restoreFocus={() => menuButton.current?.focus()}
    />}
  </>;
}
