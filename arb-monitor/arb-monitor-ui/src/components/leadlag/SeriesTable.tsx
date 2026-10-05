import table from '../ui/table.module.css';
import styles from './charts.module.css';
import type { LineSeries } from './LineChart';

/**
 * The table twin of a line chart: the same numbers, readable without a pointer or colour.
 * Evenly spaced rows (newest first) so it stays short; every value is also in the tooltip.
 */
export function SeriesTable({
  xLabels,
  series,
  valueFormat,
  firstColumn,
  maxRows = 30,
}: {
  xLabels: string[];
  series: LineSeries[];
  valueFormat: (v: number) => string;
  firstColumn: string;
  maxRows?: number;
}) {
  const n = xLabels.length;
  const step = Math.max(1, Math.ceil(n / maxRows));
  const rows: number[] = [];
  for (let i = n - 1; i >= 0; i -= step) rows.push(i);

  return (
    <div className={`${table.wrap} ${styles.twin}`}>
      <table className={table.table}>
        <thead>
          <tr>
            <th scope="col">{firstColumn}</th>
            {series.map((s) => (
              <th key={s.key} scope="col" className={table.n}>
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={series.length + 1} className={table.empty}>
                No data yet
              </td>
            </tr>
          ) : (
            rows.map((i) => (
              <tr key={i}>
                <td className={table.dim}>{xLabels[i]}</td>
                {series.map((s) => (
                  <td key={s.key} className={table.n}>
                    {s.values[i] === null || s.values[i] === undefined ? '-' : valueFormat(s.values[i] as number)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
