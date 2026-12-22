// What the rebalancer should do, decided from the coins alone. Pure: no SDK, no network.
//
// The router pays gateways from the PAYER wallet and the KAS lands in the PAYEE wallet. Every payment
// leaves a change coin in the payer, so the payer's balance breaks into many small coins. The plan
// is to sweep ALL of the payer's coins into one whenever its largest coin is too small or it holds
// too many, so no change coin is ever left behind; the payee's coins join only when the payer's own
// balance cannot make the minimum.

// opts: { payer: bigint[], payee: bigint[], minUtxo, maxPayerCoins, dust, buffer } (amounts in sompi)
// → { action: "healthy" | "starved" | "sweep", reason, usePayer: bool, usePayee: bool, total }
export function planRebalance({ payer, payee, minUtxo, maxPayerCoins = 20, dust = 100_000n, buffer = 50_000_000n }) {
  const big = (xs) => xs.filter((a) => a >= dust); // a coin below `dust` costs more to spend than it holds
  const sum = (xs) => xs.reduce((s, a) => s + a, 0n);
  const payerCoins = big(payer), payeeCoins = big(payee);
  const largest = payerCoins.reduce((m, a) => (a > m ? a : m), 0n);
  const payerTotal = sum(payerCoins), loopTotal = payerTotal + sum(payeeCoins);

  const tooSmall = largest < minUtxo;
  const tooMany = payerCoins.length > maxPayerCoins;
  if (!tooSmall && !tooMany) return { action: "healthy", reason: "largest payer coin covers the minimum", usePayer: false, usePayee: false, total: payerTotal };
  if (tooSmall && loopTotal < minUtxo) return { action: "starved", reason: "payer and payee together hold less than the minimum", usePayer: false, usePayee: false, total: loopTotal };

  const usePayee = payerTotal < minUtxo + buffer && payeeCoins.length > 0;
  return {
    action: "sweep",
    reason: tooSmall ? "largest payer coin is below the minimum" : `payer holds ${payerCoins.length} coins (more than ${maxPayerCoins})`,
    usePayer: true,
    usePayee,
    total: usePayee ? loopTotal : payerTotal,
  };
}
