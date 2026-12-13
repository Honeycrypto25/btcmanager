"use client";

import { useEffect, useRef } from "react";
import "./mining.css";
import { MINING_HTML } from "./mining-template";

type MiningWindow = Window & { mountMining?: (root: HTMLElement, opts?: { api?: string }) => () => void };

const API_BASE = "/api/mining";

const SCRIPT_SRC = "/mining/mining.js";

/** Loads the dashboard script once per page load. */
function loadScript(): Promise<void> {
    const w = window as MiningWindow;
    if (w.mountMining) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const el = document.createElement("script");
        el.src = SCRIPT_SRC;
        el.async = true;
        el.onload = () => resolve();
        el.onerror = () => reject(new Error("Could not load " + SCRIPT_SRC));
        document.head.appendChild(el);
    });
}

/**
 * Solo-miner dashboard (Bitaxe, Avalon Nano ... on ckpool / public-pool).
 * The UI and logic live in public/mining/mining.js and ./mining-template.ts,
 * generated from the standalone mineri-solo.html. Miner addresses and hashrate
 * history are saved in the database (/api/mining), with this browser's
 * localStorage as a cache; pool-test results stay in the browser.
 */
export default function MiningClient() {
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        let cleanup: (() => void) | undefined;
        let cancelled = false;
        loadScript()
            .then(() => {
                if (cancelled) return;
                // Fresh markup on every mount, so listeners from an earlier mount never stack up.
                root.innerHTML = MINING_HTML;
                cleanup = (window as MiningWindow).mountMining?.(root, { api: API_BASE });
            })
            .catch(() => {
                root.textContent = "Could not load the mining dashboard.";
            });
        return () => {
            cancelled = true;
            cleanup?.();
        };
    }, []);

    return <div ref={rootRef} className="mining" />;
}
