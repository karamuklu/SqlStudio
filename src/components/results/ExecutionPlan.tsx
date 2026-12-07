import { useMemo } from "react";
import { useStudioStore } from "../../store/studio-store";

const formatNumber = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 6 });

function estimate(value: string | null) {
  if (value === null) return "—";
  const number = Number(value);
  return Number.isFinite(number) ? formatNumber.format(number) : value;
}

function parsePlan(xml: string) {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  const operations = Array.from(document.getElementsByTagNameNS("*", "RelOp"));
  const depths = new Map<Element, number>();
  return operations.map((operation) => {
    const parent = operation.parentElement?.closest("RelOp");
    const depth = parent ? (depths.get(parent) ?? 0) + 1 : 0;
    depths.set(operation, depth);
    const object = Array.from(operation.getElementsByTagNameNS("*", "Object"))
      .find((node) => node.closest("RelOp") === operation);
    return {
      depth,
      name: operation.getAttribute("PhysicalOp") ?? "—",
      object: ["Schema", "Table", "Index"].map((key) => object?.getAttribute(key)).filter(Boolean).join("."),
      estimatedRows: estimate(operation.getAttribute("EstimateRows")),
      estimatedCost: estimate(operation.getAttribute("EstimatedTotalSubtreeCost")),
    };
  });
}

export function ExecutionPlan() {
  const plan = useStudioStore((state) => state.queryTabs.find((tab) => tab.id === state.activeQueryTab)?.plan);
  const plans = useMemo(() => plan?.xml.map((xml) => ({ xml, operations: parsePlan(xml) })) ?? [], [plan]);
  if (!plans.length) return <div role="status" className="min-h-0 flex-1 overflow-auto p-4 text-xs text-muted">
    {plan?.message ?? "Seçili sorgunun tahmini planı için üst çubuktaki Yürütme planı düğmesini kullanın."}
  </div>;
  return <div className="min-h-0 flex-1 overflow-auto p-3 text-xs">
    <h2 className="mb-3 font-semibold">Tahmini yürütme planı</h2>
    {plans.map(({ xml, operations }, i) => <section key={i} className="mb-4">
      {plans.length > 1 && <h3 className="mb-2 font-medium">Plan {i + 1}</h3>}
      {!!operations.length && <table className="w-full text-left">
        <thead className="bg-elevated"><tr>
          <th className="p-2">Operatör</th><th className="p-2">Nesne</th>
          <th className="p-2">Tahmini satır</th><th className="p-2">Alt ağaç maliyeti</th>
        </tr></thead>
        <tbody>{operations.map((operation, index) => <tr key={index} className="border-b border-border">
          <td className="p-2" style={{ paddingInlineStart: 8 + 12 * operation.depth }}>{operation.name}</td>
          <td className="p-2 font-mono">{operation.object}</td>
          <td className="p-2">{operation.estimatedRows}</td><td className="p-2">{operation.estimatedCost}</td>
        </tr>)}</tbody>
      </table>}
      <details className="mt-2"><summary className="cursor-pointer text-accent">Plan XML’i</summary>
        <pre className="mt-2 whitespace-pre-wrap break-all rounded bg-background p-2 font-mono">{xml}</pre>
      </details>
    </section>)}
  </div>;
}
