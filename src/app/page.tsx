"use client";

import { useState } from "react";
import Sidebar, { type TabId } from "@/components/Sidebar";
import DeobfuscateTab from "@/components/DeobfuscateTab";
import ObfuscateTab from "@/components/ObfuscateTab";
import VSplitter from "@/components/VSplitter";

const LEFT_DEFAULT = 230;
const RIGHT_DEFAULT = 440;

export default function Home() {
  const [tab, setTab] = useState<TabId>("deobfuscate");
  const [leftW, setLeftW] = useState(LEFT_DEFAULT);
  const [rightW, setRightW] = useState(RIGHT_DEFAULT);

  return (
    <div className="flex h-screen overflow-hidden">
      <div className="shrink-0" style={{ width: leftW }}>
        <Sidebar tab={tab} onTab={setTab} />
      </div>
      <VSplitter width={leftW} defaultWidth={LEFT_DEFAULT} onWidth={setLeftW} side="left" min={170} max={420} />
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Both tabs stay mounted (hidden) so in-flight streams and viewer
            state survive a tab switch. */}
        <div className={tab === "deobfuscate" ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
          <DeobfuscateTab panelWidth={rightW} onPanelWidth={setRightW} panelDefaultWidth={RIGHT_DEFAULT} />
        </div>
        <div className={tab === "obfuscate" ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
          <ObfuscateTab panelWidth={rightW} onPanelWidth={setRightW} panelDefaultWidth={RIGHT_DEFAULT} />
        </div>
      </main>
    </div>
  );
}
