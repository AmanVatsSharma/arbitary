import { exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import table from '../ui/table.module.css';

/** Venue name with its 8px colour marker. The name is always present, so colour is never the only cue. */
export function ExchangeLabel({ exchange }: { exchange: string }) {
  return (
    <span className={table.exCell}>
      <span className={table.exSwatch} style={{ background: exchangeColor(exchange) }} aria-hidden />
      {exchangeLabel(exchange)}
    </span>
  );
}
