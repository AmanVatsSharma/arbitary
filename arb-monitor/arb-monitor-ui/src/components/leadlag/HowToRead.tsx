import { Panel } from '../ui';
import styles from './leadlag.module.css';

const ITEMS = [
  {
    title: 'What "moves first" means',
    body: 'Several exchanges quote the same coin. When the price changes, the update does not reach every exchange at the same instant. We record when each venue\'s new price arrives at this server. The venue whose changes arrive first is ahead; the rest follow after a delay.',
  },
  {
    title: 'How the delay is measured',
    body: 'We line the venues\' price changes up on one clock, shift one against the other, and find the shift where their moves match best. A tall, clear peak means a reliable delay. Every pair is measured, then one consistent ordering is fitted to all of them, so one noisy pair cannot flip the answer.',
  },
  {
    title: 'What following a move means',
    body: 'If a venue is reliably late, a move seen on the leader can be traded on the follower before it catches up. The Follow Lab replays that on recorded data, pays the bid-ask spread and your fees, and reports the honest result and the fee at which it would break even.',
  },
  {
    title: 'What this does not show',
    body: 'Delays are as seen from this server, so a trader elsewhere would see different numbers. A simulation cannot model queue position or partial fills, so live results would be worse. And orders can only be placed on Binance from this platform, so only Binance-as-follower can be acted on here.',
  },
];

export function HowToRead() {
  return (
    <Panel title="How to read this page">
      <div className={styles.howGrid}>
        {ITEMS.map((i) => (
          <div key={i.title}>
            <div className={styles.howTitle}>{i.title}</div>
            <p className={styles.howBody}>{i.body}</p>
          </div>
        ))}
      </div>
    </Panel>
  );
}
