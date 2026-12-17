import { DeliveryRule } from '../types';

export function formatUgx(amount: number): string {
  const rounded = Math.round(amount);
  return `UGX ${rounded.toLocaleString('en-US')}`;
}

export function formatDeliveryRuleLabel(rule: DeliveryRule): string {
  switch (rule) {
    case 'free_over_100k':
      return 'Free delivery over UGX 100,000';
    case 'seller_absorbs':
      return 'Free delivery (seller covered)';
    case 'buyer_pays':
    default:
      return 'Standard boda delivery applies';
  }
}

export function formatTimeShort(iso: string): string {
  try {
    const date = new Date(iso);
    return date.toLocaleString('en-UG', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
