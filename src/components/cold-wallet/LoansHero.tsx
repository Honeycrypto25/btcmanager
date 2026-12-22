import type { LendOverview } from "@/lib/solana/jupiter-lend";

const usd = (v: number, d = 2) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const amount = (v: number, symbol: string) => v.toLocaleString("en-US", { maximumFractionDigits: /btc/i.test(symbol) ? 8 : 2 });
const accent = (symbol: string) => (/btc/i.test(symbol) ? "#f7931a" : /sol/i.test(symbol) ? "#9b7bff" : "#d6a24c");

/** All open loans at a glance: what is locked, what is owed and how far each one is from liquidation. */
export function LoansHero({ lend }: { lend: LendOverview }) {
    const open = lend.positions.filter((p) => !p.isLiquidated);
    if (open.length === 0) return null;
    const col = open.reduce((s, p) => s + p.collateral.usd, 0);
    const debt = open.reduce((s, p) => s + p.debt.usd, 0);

    return (
        <section className="rounded-2xl border border-border bg-surface p-5 sm:p-7" style={{ backgroundImage: "radial-gradient(120% 140% at 100% 0%, rgba(214,162,76,0.16), transparent 55%)" }}>
            <div className="flex flex-wrap items-end justify-between gap-6">
                <div>
                    <p className="text-[11px] uppercase tracking-wider text-muted">Net (colateral minus datorie)</p>
                    <p className="font-mono text-4xl font-semibold text-foreground sm:text-5xl">{usd(col - debt)}</p>
                </div>
                <div className="flex gap-6">
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-muted">Colateral</p>
                        <p className="font-mono text-xl text-emerald-300">{usd(col)}</p>
                    </div>
                    <div>
                        <p className="text-[11px] uppercase tracking-wider text-muted">Datorie</p>
                        <p className="font-mono text-xl text-amber-300">{usd(debt)}</p>
                    </div>
                </div>
            </div>

            <div className="mt-6 grid gap-3 md:grid-cols-2">
                {open.map((p) => {
                    const lt = p.liqThreshold ?? 0;
                    const risk = lt > 0 ? p.ltv / lt : 0;
                    const [text, color] = risk < 0.6 ? ["Sigur", "#34d399"] : risk < 0.85 ? ["Atenție", "#fbbf24"] : ["Risc mare", "#f87171"];
                    return (
                        <a key={`${p.vaultId}-${p.id}`} href={p.url} target="_blank" rel="noreferrer" className="rounded-xl border border-border bg-background/50 p-3.5 transition-colors hover:border-primary/40">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-medium text-foreground">
                                    <span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: accent(p.collateral.symbol) }} />
                                    {p.collateral.symbol} / {p.debt.symbol} <span className="font-mono text-xs text-faint">#{p.id}</span>
                                </p>
                                <span className="text-xs" style={{ color }}>
                                    {text}
                                </span>
                            </div>
                            <p className="mt-1 font-mono text-xs text-muted">
                                {amount(p.collateral.amount, p.collateral.symbol)} {p.collateral.symbol} · datorie {usd(p.debt.usd)}
                            </p>
                            <div className="relative mt-2.5 h-2 rounded-full bg-white/[0.06]">
                                <div className="grow h-full rounded-full" style={{ width: `${Math.min(100, p.ltv * 100)}%`, background: color }} />
                                {lt > 0 && <div className="absolute -top-1 h-4 w-0.5 bg-red-400" style={{ left: `${Math.min(100, lt * 100)}%` }} />}
                            </div>
                            <div className="mt-1.5 flex justify-between text-[11px] text-muted">
                                <span>LTV {(p.ltv * 100).toFixed(1)}%</span>
                                <span>{p.liqPrice == null ? "—" : `lichidare la ${usd(p.liqPrice, /btc/i.test(p.collateral.symbol) ? 0 : 1)}`}</span>
                            </div>
                        </a>
                    );
                })}
            </div>
        </section>
    );
}
