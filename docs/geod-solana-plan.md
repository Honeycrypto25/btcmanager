# Mutarea botului GEOD de pe Polygon pe Solana — plan și listă de verificare

Decizii (Sergiu, 22 dec 2026):
- MYST rămâne pe Polygon, fără modificări.
- Wallet Solana separat pentru GEOD: `SOLANA_GEOD_PRIVATE_KEY` în Vercel (adăugată, fără deploy încă).
- Profitul ciclurilor închise pe Solana (≥ $1) → cbBTC → depus ca garanție în Jupiter Lend vault 11, poziția #1327.
  **Tot** profitul, inclusiv partea lui Bogdan; pagina lui arată cât s-a pus în dolari și cât valorează acum.
- Cele 25 de ordine se refac pe Solana la aceleași ținte; USDC-ul (~$309) îl mută pagina (Circle CCTP + Forwarding Service).
- Profitul loturilor mutate a fost deja realizat în USDC pe Polygon: nu se convertește a doua oară.

## Construit
- [x] Schema: `chain` pe setări și loturi, `GeodProfitDeposit`, `GeodMigration`
- [x] `src/lib/geod/bot.ts`: vânzare, ordin de răscumpărare, reconciliere, profit → cbBTC → depunere
- [x] `src/lib/geod/migrate.ts` + acțiuni + pagina `/polygon/geod/migrate` (5 pași)
- [x] Botul Polygon trimite GEOD spre codul Solana; retragerea lunară Polygon ignoră loturile Solana
- [x] Pagina `/polygon/geod/profit`: profit investit, cbBTC, valoare acum, depuneri, împrumutul #1327
- [x] Pagina „Împrumuturi” arată și poziția #1327
- [x] „Profit scos” (`/cold-wallet`): depunerile cbBTC + eticheta de rețea corectă
- [x] Statistici GEOD: link Solscan, fără „Cumpără acum” pentru Solana, preț de pe Solana
- [x] Pagina Reverse-DCA GEOD: wallet/solduri Solana, link spre mutare și profit
- [x] Dashboard profit / raport email: eticheta de rețea
- [x] Pagina de share (Bogdan, 50/50): preț Solana + investiția în cbBTC
- [x] Meniu: „Profit cbBTC” și „Mutare pe Solana” (doar admin)
- [x] Verificare (22 dec): tsc curat, build reușit, 19/19 teste cu Jupiter/1inch/Circle/Jupiter Lend simulate; eslint fără erori noi

## Ce face Sergiu (în ordine)
1. Commit + push (deploy). Variabila nouă intră în vigoare acum.
2. SOL (~0,05) în wallet-ul GEOD; adresa lui setată în consola GEODNET; POL în wallet-ul Polygon.
3. Pagina „Mutare pe Solana”: pașii 1–5.
4. GEOD rămas pe Polygon: mutat manual prin sol.geodnet.com până la 28 feb 2027.
5. După primul ciclu: verifică vânzarea, ordinul în Jupiter și prima depunere în #1327.

## Riscuri cunoscute
- Nimic din codul care mișcă bani nu a rulat pe lanț: s-a testat doar cu servicii simulate.
- Forma hook-ului CCTP pentru Solana e luată din documentația Circle; prima rulare e prima dovadă reală.
- Între anularea ordinelor și refacerea lor nu există ordine active.

## Actualizare (22 dec, seara)
Mutarea e făcută (25 de ordine pe Solana). Pagina `/polygon/geod/migrate`, acțiunile ei și `src/lib/geod/migrate.ts` au fost scoase (rămân în istoricul git, commit b91ccdf).
Profitul se convertește în cbBTC imediat după vânzare (nu mai așteaptă executarea ordinului). Paginile arată cât din investiție e acoperit de ordine finalizate.
