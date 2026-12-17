"use client";

import { useState } from "react";
import Header, { type TabId } from "@/components/Header";
import DeobfuscateTab from "@/components/DeobfuscateTab";
import ObfuscateTab from "@/components/ObfuscateTab";

const RIGHT_DEFAULT = 384;

export default function Home() {
  const [tab, setTab] = useState<TabId>("deobfuscate");

  const [rightW, setRightW] = useState(RIGHT_DEFAULT);

  return (
    <div className="lab">
      <Header tab={tab} onTab={setTab} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* Both tabs stay mounted (hidden) so in-flight streams and viewer
            state survive a tab switch. */}
        <div className={tab === "deobfuscate" ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
          <DeobfuscateTab active={tab === "deobfuscate"} panelWidth={rightW} onPanelWidth={setRightW} panelDefaultWidth={RIGHT_DEFAULT} />
        </div>
        <div className={tab === "obfuscate" ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
          <ObfuscateTab active={tab === "obfuscate"} panelWidth={rightW} onPanelWidth={setRightW} panelDefaultWidth={RIGHT_DEFAULT} />
        </div>
      </main>
    </div>
  );
}
