"use client";
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, BarController, Tooltip } from "chart.js";
import { Bar } from "react-chartjs-2";
import { useTheme } from "next-themes";

ChartJS.register(BarElement, CategoryScale, LinearScale, BarController, Tooltip);
const money = (cents: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const monthLong = (m: string) => new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
// Canvas can't read CSS variables, so these mirror the --app-* tokens in globals.css.
const palette = {
  light: { earned: "#1f7a5c", spent: "#d6d3c4", spentHere: "#131313", tick: "#6b6b63", tickHere: "#131313" },
  dark: { earned: "#79d6b3", spent: "#465155", spentHere: "#f0f2f2", tick: "#adb6b9", tickHere: "#f0f2f2" },
};

/** Earned vs spent for six months, oldest first, with `selected` highlighted.
 * Values are centavos. "See the numbers" below the chart has the same figures. */
export function TrendChart({ months, income, spending, selected }: { months: string[]; income: number[]; spending: number[]; selected: string }) {
  const { resolvedTheme } = useTheme();
  const colors = palette[resolvedTheme === "dark" ? "dark" : "light"];
  const here = months.indexOf(selected);
  const labels = months.map(m => new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`)));
  return <section className="app-card wrap-chart" aria-labelledby="wrap-chart-title">
    <div className="app-card-head">
      <h2 id="wrap-chart-title">Last six months</h2>
      <span className="wrap-legend" aria-hidden="true"><i className="wrap-key-earned" />earned <i className="wrap-key-spent" />spent</span>
    </div>
    <div className="wrap-chart-canvas">
      <Bar role="img" aria-label={`Earned and spent, last six months. ${months.map((m, i) => `${monthLong(m)}: earned ${money(income[i])}, spent ${money(spending[i])}`).join(". ")}.`}
        data={{ labels, datasets: [
          { label: "Earned", data: income, backgroundColor: colors.earned, borderRadius: 6, maxBarThickness: 22, categoryPercentage: .6, barPercentage: .9 },
          { label: "Spent", data: spending, backgroundColor: months.map((_, i) => i === here ? colors.spentHere : colors.spent), borderRadius: 6, maxBarThickness: 22, categoryPercentage: .6, barPercentage: .9 },
        ] }}
        options={{ responsive: true, maintainAspectRatio: false, animation: false,
          plugins: { legend: { display: false }, tooltip: { callbacks: { title: items => monthLong(months[items[0].dataIndex]), label: item => `${item.dataset.label}: ${money(Number(item.raw))}` } } },
          scales: {
            x: { grid: { display: false }, border: { display: false },
              ticks: { color: ctx => ctx.index === here ? colors.tickHere : colors.tick, font: ctx => ({ size: 12, weight: ctx.index === here ? 700 : 400 }) } },
            y: { display: false, beginAtZero: true },
          } }} />
    </div>
  </section>;
}
