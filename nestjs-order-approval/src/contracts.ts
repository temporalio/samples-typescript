import { defineQuery, defineSignal } from '@temporalio/workflow';

export interface Order {
  orderId: string;
  items: number;
}

export interface Decision {
  approved: boolean;
}

export type OrderResult = { status: 'approved'; boxes: number } | { status: 'rejected' | 'expired' };
export type OrderStatus = OrderResult | { status: 'pending' | 'packing' };

export const decide = defineSignal<[Decision]>('decide');
export const getStatus = defineQuery<OrderStatus>('getStatus');
