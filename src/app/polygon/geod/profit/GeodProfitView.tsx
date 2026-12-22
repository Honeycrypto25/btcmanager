import type { GeodBotOverview, GeodInvestment } from "@/lib/geod/summary";
import { GEOD_LEND_POSITION_ID, GEOD_LEND_URL, MIN_SOL_FOR_FEES } from "@/lib/geod/constants";

interface Position {
    supplyCbbtc: number;
    debtUsdc: number;
    liquidationThreshold: number;
    cbbtcPrice: number | null;
}

const usd = (n: number | null, digits = 2) => (n === null ? "—" : `$${n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
const num = (n: number, digits = 2) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
const when = (iso: string) => new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Bucharest" }).format(new Date(iso));

const panel = "rise rounded-2xl border border-border bg-surface";
const label = "text-[11px] uppercase tracking-wider text-muted";

function Stat({ title, value, sub, warn }: { title: string; value: string; sub?: string; warn?: boolean }) {
    return (
        <div className={`rounded-xl border px-3.5 py-3 ${warn ? "border-amber-400/40 bg-amber-400/10" : "border-border bg-background/50"}`}>
            <p className={label}>{title}</p>
            <p className="mt-1 font-mono text-lg font-semibold text-foreground">{value}</p>
            {sub ? <p className={`text-[11px] ${warn ? "text-amber-200" : "text-muted"}`}>{sub}</p> : null}
        </div>
    );
}

/** Price paid at each purchase (dots) and the running average (line). */
function PriceHistory({ points }: { points: { at: string; paid: number; avg: number }[] }) {
    const all = points.flatMap((p) => [p.paid, p.avg]);
    const pad = (Math.max(...all) - Math.min(...all)) * 0.1 || Math.max(...all) * 0.01;
    const lo = Math.min(...all) - pad;
    const hi = Math.max(...all) + pad;
    const x = (i: number) => 8 + (i / (points.length - 1)) * 584;
    const y = (v: number) => 150 - ((v - lo) / (hi - lo)) * 140;
    return (
        <section className={`${panel} p-5`}>
            <div className="mb-2 flex flex-wrap justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">Prețul de achiziție în timp</h2>
                <p className="text-[11px] text-muted">
                    <span className="text-[#f7931a]">— medie</span> · ● preț plătit
                </p>
            </div>
            <svg viewBox="0 0 600 160" className="w-full" role="img" aria-label="Prețul mediu de achiziție cbBTC în timp">
                <polyline points={points.map((p, i) => `${x(i)},${y(p.avg)}`).join(" ")} fill="none" stroke="#f7931a" strokeWidth="2.5" />
                {points.map((p, i) => (
                    <circle key={p.at} cx={x(i)} cy={y(p.paid)} r="3.5" fill="#8c8a80">
                        <title>{`${when(p.at)} · plătit ${usd(p.paid, 0)} · medie ${usd(p.avg, 0)}`}</title>
                    </circle>
                ))}
            </svg>
            <div className="flex justify-between font-mono text-[11px] text-muted">
                <span>{when(points[0].at)}</span>
                <span>
                    {usd(Math.min(...all), 0)} – {usd(Math.max(...all), 0)}
                </span>
                <span>{when(points[points.length - 1].at)}</span>
            </div>
        </section>
    );
}

export default function GeodProfitView({ inv, bot, position }: { inv: GeodInvestment; bot: GeodBotOverview | null; position: Position | null }) {
    const change = inv.valueNow === null ? null : inv.valueNow - inv.investedUsd;
    const changePct = change !== null && inv.investedUsd > 0 ? (change / inv.investedUsd) * 100 : null;
    const progress = Math.min(100, Math.max(0, (inv.waitingUsd / inv.minConvertUsd) * 100));

    const collateralUsd = position?.cbbtcPrice ? position.supplyCbbtc * position.cbbtcPrice : null;
    const ltv = position && collateralUsd ? position.debtUsdc / collateralUsd : null;
    const liqPrice = position && position.supplyCbbtc > 0 && position.liquidationThreshold > 0 ? position.debtUsdc / (position.supplyCbbtc * position.liquidationThreshold) : null;
    const room = liqPrice !== null && position?.cbbtcPrice ? (1 - liqPrice / position.cbbtcPrice) * 100 : null;

    const avgPrice = inv.cbbtc > 0 ? inv.investedUsd / inv.cbbtc : null;
    // oldest first, with the running average after each purchase
    const history = [...inv.deposits]
        .reverse()
        .filter((d) => d.cbbtc > 0)
        .map((d, i, all) => {
            const upTo = all.slice(0, i + 1);
            return { at: d.at, paid: d.usd / d.cbbtc, avg: upTo.reduce((s, r) => s + r.usd, 0) / upTo.reduce((s, r) => s + r.cbbtc, 0) };
        });
    const cov = inv.coverage;
    const covPct = cov.investedUsd > 0 ? (cov.coveredUsd / cov.investedUsd) * 100 : 0;
    const w = bot?.wallet ?? null;
    const sales = w && bot?.geodPrice ? Math.floor((w.geod * bot.geodPrice) / bot.sellUsd) : null;
    const lowSol = !!w && w.sol < MIN_SOL_FOR_FEES;
    const noGeod = sales !== null && sales < 1;

    return (
        <div className="mx-auto max-w-5xl space-y-4 px-4 py-6 sm:px-6">

            {/* what the profit is worth */}
            <section className={`${panel} overflow-hidden p-5 sm:p-7`} style={{ backgroundImage: "radial-gradient(120% 140% at 100% 0%, rgba(247,147,26,0.16), transparent 55%)" }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h1 className="font-display text-xl font-medium text-foreground">Profit GEOD → cbBTC</h1>
                    <span className="rounded-full border border-border px-3 py-1 text-[11px] text-muted">Solana · Jupiter Lend #{GEOD_LEND_POSITION_ID}</span>
                </div>
                <div className="mt-5 flex flex-wrap items-end justify-between gap-6">
                    <div>
                        <p className={label}>Valoare acum</p>
                        <p className="font-mono text-4xl font-semibold text-foreground sm:text-5xl">{inv.investedUsd === 0 ? "$0.00" : usd(inv.valueNow)}</p>
                        <p className="mt-1 font-mono text-sm text-[#f7931a]">{inv.cbbtc.toFixed(8)} cbBTC</p>
                    </div>
                    <div className="flex flex-wrap gap-6">
                        <div>
                            <p className={label}>Profit pus</p>
                            <p className="font-mono text-xl text-foreground">{usd(inv.investedUsd)}</p>
                        </div>
                        <div>
                            <p className={label}>Preț mediu cbBTC</p>
                            <p className="font-mono text-xl text-foreground">{usd(avgPrice, 0)}</p>
                            {inv.cbbtcPriceNow ? <p className="font-mono text-[11px] text-muted">acum {usd(inv.cbbtcPriceNow, 0)}</p> : null}
                        </div>
                        <div>
                            <p className={label}>Diferență</p>
                            <p className={`font-mono text-xl ${change === null ? "text-muted" : change >= 0 ? "text-emerald-400" : "text-red-400"}`}>
                                {change === null ? "—" : `${change >= 0 ? "▲" : "▼"} ${usd(Math.abs(change))}`}
                                {changePct !== null ? <span className="ml-1 text-xs">{changePct.toFixed(1)}%</span> : null}
                            </p>
                        </div>
                    </div>
                </div>
                <div className="mt-6">
                    <div className="flex justify-between text-xs text-muted">
                        <span>Următoarea cumpărare de cbBTC</span>
                        <span className="font-mono">
                            {usd(inv.waitingUsd)} / {usd(inv.minConvertUsd)}
                        </span>
                    </div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-background/70">
                        <div className="grow h-full rounded-full bg-[#f7931a]" style={{ width: `${progress}%` }} />
                    </div>
                </div>
            </section>

            {history.length > 1 && <PriceHistory points={history} />}

            {/* how much of the investment is backed by finished cycles */}
            <section className={`${panel} p-5`} style={{ animationDelay: ".04s" }}>
                <div className="flex flex-wrap items-end justify-between gap-2">
                    <h2 className="text-[15px] font-semibold text-foreground">Acoperit de ordine finalizate</h2>
                    <p className="font-mono text-2xl font-semibold text-emerald-400">{covPct.toFixed(0)}%</p>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-amber-400/25">
                    <div className="grow h-full rounded-full bg-emerald-400" style={{ width: `${covPct}%` }} />
                </div>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <Stat title="Investit" value={usd(cov.investedUsd)} sub={`din ${cov.cycles} cicluri`} />
                    <Stat title="Acoperit" value={usd(cov.coveredUsd)} sub={`${cov.filled} ordine finalizate`} />
                    <Stat title="Pending" value={usd(cov.investedUsd - cov.coveredUsd)} sub={`${cov.cycles - cov.filled} ordine nefinalizate`} />
                </div>
            </section>

            {/* the bot */}
            <section className={`${panel} p-5`} style={{ animationDelay: ".08s" }}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-semibold text-foreground">Botul GEOD</h2>
                    {w ? (
                        <a className="break-all font-mono text-[11px] text-muted underline" href={`https://solscan.io/account/${w.address}`} target="_blank" rel="noreferrer">
                            {w.address}
                        </a>
                    ) : null}
                </div>
                {bot && w ? (
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        <Stat title="GEOD de vândut" value={num(w.geod)} sub={noGeod ? `nu ajunge pentru o vânzare de ${usd(bot.sellUsd, 0)}` : sales !== null ? `${sales} vânzări de ${usd(bot.sellUsd, 0)}` : undefined} warn={noGeod} />
                        <Stat title="SOL comisioane" value={w.sol.toFixed(4)} sub={lowSol ? "prea puțin — alimentează" : "suficient"} warn={lowSol} />
                        <Stat title="Ordine deschise" value={String(bot.openOrders)} sub={`${usd(bot.openUsdc)} USDC în Jupiter`} />
                        <Stat title="Următoarea vânzare" value={bot.nextSellAt ? when(bot.nextSellAt) : "—"} sub={bot.nextSellAt ? "ora României, la prima rulare după" : undefined} />
                    </div>
                ) : (
                    <p className="text-sm text-red-400">Wallet-ul botului nu s-a putut citi acum.</p>
                )}
                {bot?.lastError ? <p className="mt-3 break-words text-xs text-red-300">Ultima eroare: {bot.lastError.slice(0, 160)}</p> : null}
            </section>

            {/* the loan */}
            <section className={`${panel} p-5`} style={{ animationDelay: ".16s" }}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[15px] font-semibold text-foreground">Împrumutul</h2>
                    <a className="text-sm text-primary underline" href={GEOD_LEND_URL} target="_blank" rel="noreferrer">
                        Deschide în Jupiter
                    </a>
                </div>
                {position ? (
                    <>
                        <div className="flex justify-between text-xs text-muted">
                            <span>
                                LTV <span className="font-mono text-foreground">{ltv === null ? "—" : `${(ltv * 100).toFixed(1)}%`}</span>
                            </span>
                            <span>lichidare la {(position.liquidationThreshold * 100).toFixed(0)}%</span>
                        </div>
                        <div className="relative mt-1.5 h-2.5 rounded-full bg-background/70">
                            <div className="grow h-full rounded-full bg-gradient-to-r from-emerald-400 to-amber-400" style={{ width: `${Math.min(100, (ltv ?? 0) * 100)}%` }} />
                            <div className="absolute -top-1 h-[18px] w-0.5 bg-red-400" style={{ left: `${Math.min(100, position.liquidationThreshold * 100)}%` }} />
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                            <Stat title="Garanție" value={usd(collateralUsd)} sub={`${position.supplyCbbtc.toFixed(8)} cbBTC`} />
                            <Stat title="Datorie" value={usd(position.debtUsdc)} sub="USDC" />
                            <Stat title="Preț de lichidare" value={usd(liqPrice, 0)} sub={position.cbbtcPrice ? `cbBTC acum ${usd(position.cbbtcPrice, 0)}` : undefined} />
                            <Stat title="Marjă" value={room === null ? "—" : `${room.toFixed(0)}%`} sub="cât poate scădea cbBTC" />
                        </div>
                    </>
                ) : (
                    <p className="text-sm text-red-400">Poziția nu s-a putut citi acum de la Jupiter.</p>
                )}
                <p className="mt-3 text-[11px] text-muted">
                    Garanția include tot ce e în poziție, nu doar cbBTC din GEOD.{" "}
                    <a className="underline" href="/cold-wallet/imprumuturi">
                        Toate împrumuturile
                    </a>
                </p>
            </section>

            {/* deposits */}
            <section className={`${panel} p-5`} style={{ animationDelay: ".24s" }}>
                <h2 className="mb-2 text-[15px] font-semibold text-foreground">Depuneri</h2>
                {inv.deposits.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
                        Prima depunere apare după prima vânzare nouă, când profitul ajunge la {usd(inv.minConvertUsd)}.
                    </p>
                ) : (
                    <ul className="divide-y divide-border">
                        {inv.deposits.map((d) => (
                            <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                                <span className="text-sm text-muted">{when(d.at)}</span>
                                <span className="font-mono text-sm text-foreground">
                                    {usd(d.usd)} → <span className="text-[#f7931a]">{d.cbbtc.toFixed(8)}</span>
                                </span>
                                <span className="text-xs text-muted">la {usd(d.priceUsd, 0)}</span>
                                {d.signature ? (
                                    <a className={`rounded-full border px-2.5 py-0.5 text-xs ${d.status === "DEPOSITED" ? "border-emerald-500/30 text-emerald-300" : "border-amber-400/40 text-amber-200"}`} href={`https://solscan.io/tx/${d.signature}`} target="_blank" rel="noreferrer">
                                        {d.status === "DEPOSITED" ? "depus" : "nedepus"}
                                    </a>
                                ) : null}
                                {d.status !== "DEPOSITED" && d.error ? <span className="w-full text-xs text-red-300">{d.error.slice(0, 120)}</span> : null}
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
}
