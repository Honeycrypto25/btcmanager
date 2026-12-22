"use client";

import React, { useState } from "react";
import { cn } from "@/components/ui/core";

export interface LoanTab {
    key: string;
    label: string;
    color: string;
    content: React.ReactNode;
}

/** One tab per loan. Only the open tab is rendered, so its charts get their real width. */
export function LoanTabs({ tabs, initial }: { tabs: LoanTab[]; initial?: string }) {
    const [active, setActive] = useState(initial && tabs.some((t) => t.key === initial) ? initial : tabs[0]?.key);
    const tab = tabs.find((t) => t.key === active) ?? tabs[0];
    if (!tab) return null;
    return (
        <div className="space-y-6">
            {tabs.length > 1 && (
                <div role="tablist" aria-label="Împrumut" className="flex flex-wrap gap-2 border-b border-border">
                    {tabs.map((t) => (
                        <button
                            key={t.key}
                            type="button"
                            role="tab"
                            aria-selected={t.key === tab.key}
                            onClick={() => {
                                setActive(t.key);
                                window.history.replaceState(null, "", `?tab=${t.key}`);
                            }}
                            className={cn("-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors", t.key === tab.key ? "text-foreground" : "border-transparent text-muted hover:text-foreground")}
                            style={t.key === tab.key ? { borderColor: t.color } : undefined}
                        >
                            <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
                            {t.label}
                        </button>
                    ))}
                </div>
            )}
            <div key={tab.key} role="tabpanel" className="stagger space-y-6">
                {tab.content}
            </div>
        </div>
    );
}
