"use client";
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, BarController, Tooltip, Legend } from "chart.js";
import { Bar } from "react-chartjs-2";

ChartJS.register(BarElement, CategoryScale, LinearScale, BarController, Tooltip, Legend);
const money = (cents: number) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(cents / 100);
const compact = (value: number | string) => new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", notation: "compact", maximumFractionDigits: 1 }).format(Number(value) / 100);
const tick = { color: "#a6adae", font: { size: 11 } };

/** Six-month income vs spending, oldest first. Values are centavos. The table
 * below the chart carries the same numbers for screen readers. */
export function TrendChart({ months, income, spending }: { months: string[]; income: number[]; spending: number[] }) {
  const labels = months.map(m => new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`)));
  return <figure className="surface trend-chart">
    <figcaption><h2>Six-month trend</h2><p className="muted">Earned income and spending by report month.</p></figcaption>
    <div className="trend-chart-canvas">
      <Bar role="img" aria-label={months.map((m, i) => `${m}: income ${money(income[i])}, spending ${money(spending[i])}`).join("; ")}
        data={{ labels, datasets: [
          { label: "Income", data: income, backgroundColor: "#74d3b4", borderRadius: 4, maxBarThickness: 28 },
          { label: "Spending", data: spending, backgroundColor: "#ffa3a8", borderRadius: 4, maxBarThickness: 28 },
        ] }}
        options={{ responsive: true, maintainAspectRatio: false, animation: false,
          plugins: { legend: { labels: { color: "#a6adae", boxWidth: 12 } }, tooltip: { callbacks: { label: item => `${item.dataset.label}: ${money(Number(item.raw))}` } } },
          scales: { x: { grid: { display: false }, ticks: tick }, y: { beginAtZero: true, ticks: { ...tick, callback: compact }, grid: { color: "#e8e9ea" } } } }} />
    </div>
  </figure>;
}
