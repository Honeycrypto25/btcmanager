"use client";

import React, { useState, useEffect } from 'react';
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Card, Button, cn } from "@/components/ui/core";
import {
    Plus,
    Trash2,
    Search,
    Bitcoin,
    ExternalLink,
    RefreshCcw,
    Loader2,
    CheckCircle2,
    AlertCircle,
    Box
} from "lucide-react";
import axios from 'axios';
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useRouter } from "next/navigation";

export interface WalletStats {
    invested: number;
    btc: number;
    valueNow: number;
    valueAtAth: number;
}

export interface Movement {
    id: string;
    wallet: string;
    txid: string;
    direction: string; // IN | OUT | INTERNAL_IN | INTERNAL_OUT
    amountBtc: number;
    priceAtTime: number | null;
    confirmed: boolean;
    timestamp: string;
}

const DIRECTION_LABEL: Record<string, string> = { IN: "Intrare", OUT: "Ieșire", INTERNAL_IN: "Transfer intern (primit)", INTERNAL_OUT: "Transfer intern (trimis)" };

const usd = (v: number) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v);

interface Wallet {
    id: string;
    name: string;
    address: string;
    kind?: string; // "ADDRESS" | "XPUB"
    scriptType?: string | null;
    balanceBtc?: number | null;
    usedAddresses?: number | null;
    lastSyncedAt?: string | null;
    lastSyncNote?: string | null;
    _count?: { transactions: number };
    createdAt: string;
}

export default function WalletsPageClient({ stats, athPrice, currentPrice, movements }: { stats: Record<string, WalletStats>; athPrice: number; currentPrice: number; movements: Movement[] }) {
    const isAdmin = useIsAdmin();
    const router = useRouter();
    const [wallets, setWallets] = useState<Wallet[]>([]);
    const [loading, setLoading] = useState(true);
    const [query, setQuery] = useState('');

    // Create Wallet State
    const [showAddForm, setShowAddForm] = useState(false);
    const [newName, setNewName] = useState('');
    const [newAddress, setNewAddress] = useState('');
    const [adding, setAdding] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [syncing, setSyncing] = useState<string | null>(null);
    const [syncingAll, setSyncingAll] = useState(false);

    const fetchWallets = async () => {
        try {
            const { data } = await axios.get('/api/wallets');
            setWallets(data);
        } catch (err) {
            console.error('Failed to fetch wallets');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchWallets();
    }, []);

    const handleAddWallet = async (e: React.FormEvent) => {
        e.preventDefault();
        setAdding(true);
        setError(null);
        try {
            await axios.post('/api/wallets', { name: newName, address: newAddress });
            setNewName('');
            setNewAddress('');
            setShowAddForm(false);
            fetchWallets();
        } catch (err: any) {
            setError(err.response?.data?.error || 'Failed to add wallet');
        } finally {
            setAdding(false);
        }
    };

    const handleDeleteWallet = async (id: string) => {
        if (!confirm('Are you sure you want to delete this address? All history will be removed.')) return;
        try {
            await axios.delete(`/api/wallets?id=${id}`);
            fetchWallets();
        } catch (err) {
            alert('Failed to delete wallet');
        }
    };

    const handleSyncWallet = async (id: string) => {
        setSyncing(id);
        try {
            await axios.put(`/api/wallets?id=${id}`);
            await fetchWallets();
            router.refresh();
        } catch (err) {
            console.error("Sync failed", err);
            alert("Failed to sync wallet. Please try again.");
        } finally {
            setSyncing(null);
        }
    };

    const handleRefreshAll = async () => {
        setSyncingAll(true);
        try {
            await axios.put('/api/wallets'); // No ID means sync all
            await fetchWallets();
            router.refresh();
        } catch (err) {
            console.error("Sync all failed", err);
            alert("Failed to sync all wallets.");
        } finally {
            setSyncingAll(false);
        }
    };

    const totalBalance = wallets.reduce((s, w) => s + (w.balanceBtc ?? 0), 0);
    const hasBalances = wallets.some((w) => w.balanceBtc != null);

    const filteredWallets = wallets.filter(w =>
        w.name.toLowerCase().includes(query.toLowerCase()) ||
        w.address.toLowerCase().includes(query.toLowerCase())
    );

    return (
        <DashboardLayout>
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                <div>
                    <h1 className="font-display text-3xl font-medium tracking-tight text-foreground mb-1">
                        Wallet <span className="gradient-text">Management</span>
                    </h1>
                    <p className="text-muted text-sm">
                        Urmărește adrese Bitcoin și conturi Ledger (xpub/zpub) pentru analiza DCA.{athPrice > 0 && <> Valori în USD · ATH BTC: {usd(athPrice)}</>}
                    </p>
                </div>
                {isAdmin && (
                    <div className="flex gap-3">
                        <Button
                            variant="ghost"
                            onClick={handleRefreshAll}
                            disabled={syncingAll || loading}
                            className="rounded-lg border border-border text-foreground font-medium hover:bg-white/5 py-2.5 px-6 transition-colors"
                        >
                            <RefreshCcw className={cn("w-5 h-5 mr-2", syncingAll ? "animate-spin" : "")} />
                            Refresh All
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => setShowAddForm(true)}
                            className="rounded-lg py-2.5 px-6"
                        >
                            <Plus className="w-5 h-5 mr-2" />
                            Adaugă portofel
                        </Button>
                    </div>
                )}
            </div>

            {/* Search & Stats */}
            <div className="flex gap-4">
                <div className="flex-1 relative group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-faint group-focus-within:text-primary transition-colors" />
                    <input
                        placeholder="Search by name or address..."
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        className="w-full bg-glass border border-border rounded-2xl py-4 pl-12 pr-4 text-foreground placeholder:text-faint focus:outline-none focus:border-white/20 transition-all"
                    />
                </div>
            </div>

            {hasBalances && (
                <Card className="flex flex-wrap items-center justify-between gap-4 py-5">
                    <div>
                        <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">Sold total (toate portofelele)</p>
                        <p className="text-2xl font-medium text-foreground">{totalBalance.toFixed(8)} BTC</p>
                    </div>
                    <div className="text-right">
                        <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">Valoare acum</p>
                        <p className="text-2xl font-medium text-foreground">{usd(totalBalance * currentPrice)}</p>
                    </div>
                </Card>
            )}

            {/* Wallet List */}
            <div className="grid grid-cols-1 gap-4">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-20 gap-4">
                        <Loader2 className="w-10 h-10 text-primary animate-spin" />
                        <p className="text-muted font-bold uppercase tracking-widest text-xs">Loading addresses...</p>
                    </div>
                ) : filteredWallets.length === 0 ? (
                    <Card className="py-20 text-center space-y-4">
                        <div className="inline-flex items-center justify-center w-20 h-20 bg-glass border border-border rounded-2xl mb-4">
                            <Bitcoin className="text-faint w-10 h-10" />
                        </div>
                        <p className="text-muted font-medium">No Bitcoin addresses found.</p>
                        {isAdmin && <Button variant="outline" onClick={() => setShowAddForm(true)}>Add your first address</Button>}
                    </Card>
                ) : (
                    filteredWallets.map(wallet => (
                        <Card key={wallet.id} hover className="flex flex-col md:flex-row items-center justify-between gap-6 py-8">
                            <div className="flex items-center gap-6 w-full md:w-auto">
                                <div className="w-14 h-14 bg-primary/10 rounded-2xl flex items-center justify-center text-primary border border-primary/20">
                                    <Bitcoin className="w-8 h-8" />
                                </div>
                                <div>
                                    <h3 className="text-xl font-medium text-foreground flex items-center gap-2">
                                        {wallet.name}
                                        {wallet.kind === "XPUB" && <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full border border-primary/30 text-primary">Ledger · cont</span>}
                                    </h3>
                                    <div className="flex items-center gap-2 text-muted font-mono text-sm">
                                        <span className="break-all">{wallet.kind === "XPUB" ? `${wallet.address.slice(0, 10)}…${wallet.address.slice(-6)}` : wallet.address}</span>
                                        {wallet.kind !== "XPUB" && <div className="flex gap-2 ml-2">
                                            <a href={`https://mempool.space/address/${wallet.address}`} target="_blank" className="p-1 hover:text-primary transition-colors" title="View on Mempool.space">
                                                <ExternalLink className="w-3 h-3" />
                                            </a>
                                            <a href={`https://www.blockchain.com/explorer/addresses/btc/${wallet.address}`} target="_blank" className="p-1 hover:text-blue-500 transition-colors" title="View on Blockchain.com">
                                                <Box className="w-3 h-3" />
                                            </a>
                                        </div>}
                                    </div>
                                    {wallet.lastSyncNote && (
                                        <p className={cn("text-xs mt-1", wallet.lastSyncNote.startsWith("Eroare") ? "text-red-400" : "text-faint")}>
                                            {wallet.lastSyncNote}{wallet.lastSyncedAt ? ` · sincronizat ${new Date(wallet.lastSyncedAt).toLocaleString("ro-RO", { dateStyle: "short", timeStyle: "short" })}` : ""}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 w-full md:w-auto justify-between md:justify-end">
                                {wallet.balanceBtc != null && (
                                    <div className="text-right">
                                        <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">Sold</p>
                                        <p className="text-xl font-medium text-foreground">{wallet.balanceBtc.toFixed(6)} BTC</p>
                                        <p className="text-xs text-faint">{usd(wallet.balanceBtc * currentPrice)}</p>
                                    </div>
                                )}
                                {(() => {
                                    const st = stats[wallet.id];
                                    if (!st) return null;
                                    const roi = st.invested > 0 ? ((st.valueNow - st.invested) / st.invested) * 100 : 0;
                                    const roiAth = st.invested > 0 ? ((st.valueAtAth - st.invested) / st.invested) * 100 : 0;
                                    return (
                                        <>
                                            <div className="text-right">
                                                <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">Investit</p>
                                                <p className="text-xl font-medium text-foreground">{usd(st.invested)}</p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">Valoare curentă</p>
                                                <p className="text-xl font-medium text-foreground">{usd(st.valueNow)}</p>
                                                <p className={cn("text-xs font-medium", roi >= 0 ? "text-emerald-500" : "text-red-500")}>
                                                    {roi >= 0 ? "+" : ""}{roi.toFixed(1)}%
                                                </p>
                                            </div>
                                            <div className="text-right">
                                                <p className="text-xs text-muted uppercase font-medium tracking-wider mb-1">La ultimul ATH</p>
                                                <p className="text-xl font-medium text-foreground">{usd(st.valueAtAth)}</p>
                                                <p className={cn("text-xs font-medium", roiAth >= 0 ? "text-emerald-500" : "text-red-500")}>
                                                    {roiAth >= 0 ? "+" : ""}{roiAth.toFixed(1)}%
                                                </p>
                                            </div>
                                        </>
                                    );
                                })()}
                                <div className="text-right">
                                    <p className="text-[10px] text-muted uppercase text-xs font-medium tracking-wider mb-1">Total Tx Count</p>
                                    <p className="text-xl font-medium text-foreground">{wallet._count?.transactions || 0}</p>
                                </div>

                                {isAdmin && (
                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="w-12 h-12 rounded-2xl bg-glass border border-border hover:bg-primary/10 hover:text-primary transition-colors disabled:opacity-50"
                                            onClick={() => handleSyncWallet(wallet.id)}
                                            disabled={syncing === wallet.id}
                                        >
                                            <RefreshCcw className={cn("w-4 h-4", syncing === wallet.id ? "animate-spin" : "")} />
                                        </Button>
                                        <Button
                                            variant="danger"
                                            size="icon"
                                            className="w-12 h-12 rounded-2xl"
                                            onClick={() => handleDeleteWallet(wallet.id)}
                                        >
                                            <Trash2 className="w-4 h-4" />
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </Card>
                    ))
                )}
            </div>

            {movements.length > 0 && (
                <Card className="space-y-3">
                    <h2 className="text-lg font-medium text-foreground">Mișcări recente</h2>
                    <p className="text-xs text-faint">Transferurile între portofelele tale (interne) nu contează ca achiziție sau vânzare și nu influențează prețul mediu.</p>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="text-faint text-left text-xs uppercase tracking-wider">
                                <tr><th className="py-2 pr-4">Data</th><th className="pr-4">Portofel</th><th className="pr-4">Tip</th><th className="pr-4 text-right">BTC</th><th className="pr-4 text-right">Preț BTC</th><th className="pr-4 text-right">Valoare</th><th /></tr>
                            </thead>
                            <tbody>
                                {movements.map((m) => {
                                    const incoming = m.direction === "IN" || m.direction === "INTERNAL_IN";
                                    const internal = m.direction.startsWith("INTERNAL");
                                    return (
                                        <tr key={m.id} className="border-t border-white/[0.05]">
                                            <td className="py-2 pr-4 text-muted whitespace-nowrap">{new Date(m.timestamp).toLocaleString("ro-RO", { dateStyle: "short", timeStyle: "short" })}</td>
                                            <td className="pr-4 text-foreground">{m.wallet}</td>
                                            <td className={cn("pr-4", internal ? "text-faint" : incoming ? "text-emerald-400" : "text-red-400")}>{DIRECTION_LABEL[m.direction] ?? m.direction}{m.confirmed ? "" : " (neconfirmat)"}</td>
                                            <td className="pr-4 text-right font-mono">{incoming ? "+" : "−"}{m.amountBtc.toFixed(8)}</td>
                                            <td className="pr-4 text-right text-muted">{m.priceAtTime ? usd(m.priceAtTime) : "—"}</td>
                                            <td className="pr-4 text-right text-muted">{m.priceAtTime ? usd(m.amountBtc * m.priceAtTime) : "—"}</td>
                                            <td><a href={`https://mempool.space/tx/${m.txid}`} target="_blank" rel="noopener noreferrer" className="text-faint hover:text-primary"><ExternalLink className="w-3 h-3" /></a></td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </Card>
            )}

            {/* Add Wallet Modal Modal */}
            {showAddForm && isAdmin && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-[100] p-6">
                    <Card className="max-w-xl w-full p-10 space-y-8 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-between items-center">
                            <h2 className="text-2xl font-medium text-foreground">Adaugă <span className="text-primary tracking-tighter">portofel</span></h2>
                            <Button variant="ghost" size="sm" onClick={() => setShowAddForm(false)}>Cancel</Button>
                        </div>

                        <form onSubmit={handleAddWallet} className="space-y-6">
                            <div className="space-y-2">
                                <label className="text-xs font-bold uppercase tracking-widest text-muted ml-1">Wallet Label</label>
                                <input
                                    required
                                    placeholder="e.g. My Ledger Wallet"
                                    value={newName}
                                    onChange={(e) => setNewName(e.target.value)}
                                    className="w-full bg-white/[0.03] border border-border rounded-2xl p-4 text-foreground focus:outline-none focus:border-primary transition-all"
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="text-xs font-bold uppercase tracking-widest text-muted ml-1">Adresă Bitcoin sau cheie publică Ledger (xpub / ypub / zpub)</label>
                                <input
                                    required
                                    placeholder="bc1q...  sau  zpub6..."
                                    value={newAddress}
                                    onChange={(e) => setNewAddress(e.target.value)}
                                    className="w-full bg-white/[0.03] border border-border rounded-2xl p-4 text-foreground font-mono text-sm focus:outline-none focus:border-primary transition-all"
                                />
                            </div>

                            <p className="text-xs text-faint leading-relaxed">
                                Pentru un cont Ledger: Ledger Live, alegi contul, Setări cont, Avansat, Extended public key. Cheia publică permite doar vizualizarea, nu poate cheltui fonduri.
                                Adaugă fiecare cont Ledger separat. Nu introduce niciodată cele 24 de cuvinte sau o cheie privată.
                            </p>

                            {error && (
                                <div className="bg-red-500/10 border border-red-500/20 text-red-500 text-sm p-4 rounded-xl flex items-center gap-3">
                                    <AlertCircle className="w-5 h-5 flex-shrink-0" />
                                    {error}
                                </div>
                            )}

                            <Button
                                variant="primary"
                                size="lg"
                                className="w-full py-6 rounded-2xl"
                                disabled={adding}
                            >
                                {adding ? (
                                    <>
                                        <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                                        Syncing Transactions...
                                    </>
                                ) : (
                                    <>
                                        <CheckCircle2 className="w-5 h-5 mr-2" />
                                        Confirm & Start Tracking
                                    </>
                                )}
                            </Button>
                        </form>
                    </Card>
                </div>
            )}
        </DashboardLayout>
    );
}
