"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { settingsTabForHash, type SettingsTab } from "@/lib/finance/settings-tabs";

/** Old links pointed at sections of one long page (#connections, #transaction-api, …).
 * Send them to the tab that holds the section now, then bring the section into view. */
export function SettingsHashTab({ tab }: { tab: SettingsTab }) {
  const router = useRouter();
  useEffect(() => {
    const reveal = () => {
      const hash = window.location.hash;
      if (!hash) return;
      const target = settingsTabForHash(hash);
      if (target && target !== tab) {
        router.replace(`/dashboard/settings?tab=${target}${hash}`, { scroll: false });
        return;
      }
      const element = document.getElementById(hash.slice(1));
      // A section inside "Older keys" opens it so the link lands on something visible.
      element?.closest("details")?.setAttribute("open", "");
      element?.scrollIntoView({ block: "start" });
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, [tab, router]);
  return null;
}
