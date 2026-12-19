import { useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function InstallHelp({ onClose, restoreFocus }: { onClose: () => void; restoreFocus: () => void }) {
  const [message, setMessage] = useState("");
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgent);
  const host = window.location.hostname;
  // Deployment-specific Vercel URLs can require sign-in for the manifest.
  // Share only the public root, never a family path or an invitation code.
  const address = new URL("/", host.endsWith(".vercel.app")
    ? "https://family-shopping-app-eta.vercel.app" : window.location.origin);
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(address.href);
      setMessage("Link gekopieerd.");
    } catch {
      setMessage("Kopiëren lukt niet. Selecteer de link hierboven en kopieer hem zelf.");
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-sm gap-3 text-sm leading-relaxed" onCloseAutoFocus={event => {
      // The menu item has unmounted. Return to its trigger after the focus trap closes.
      event.preventDefault();
      restoreFocus();
    }}>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle>Installeer Shopy</DialogTitle>
        <DialogDescription>Je browser biedt hier geen directe installatie aan.</DialogDescription>
      </DialogHeader>
      <ol className="list-decimal space-y-2 pl-5">
        <li>Open deze link in <strong>{ios ? "Safari" : android ? "Chrome op Android" : "Chrome of Edge"}</strong>.
          <a className="block select-text py-2 font-medium underline underline-offset-4 [overflow-wrap:anywhere]"
            href={address.href} target="_blank" rel="noreferrer">{address.hostname}</a>
          <Button type="button" variant="outline" onClick={copyLink}><Copy aria-hidden />Link kopiëren</Button>
          <span role="status" className="block text-sm">{message}</span>
        </li>
        {ios ? <>
          <li>Tik op <strong>Deel</strong> en kies <strong>Zet op beginscherm</strong>.</li>
          <li>Schakel <strong>Open als webapp</strong> in als je die optie ziet en tik op <strong>Voeg toe</strong>.</li>
        </> : android ? <>
          <li>Tik op <strong>⋮</strong> en kies <strong>Installeren en snelkoppeling maken</strong> of <strong>Toevoegen aan startscherm</strong>.</li>
          <li>Kies <strong>Installeren</strong> en bevestig.</li>
        </> : <li>Klik op het installatiepictogram in de adresbalk en kies <strong>Installeren</strong>.</li>}
      </ol>
    </DialogContent>
  </Dialog>;
}
