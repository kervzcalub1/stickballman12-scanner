// Orders to Ship (docs/context/order-ledger.md) — Home → Sell & Ship. Warehouse + admin.
// The list of orders waiting for a pair, and where the floor says "this order was cancelled".
// Scanning pairs out stays on Scan Out; this page changes no pair.
import React from 'react';
import { TopBar } from '../components/common.jsx';
import { OrdersToShipList } from '../components/OrdersToShipList.jsx';

export function OrdersToShip({ onHome, onSignOut }) {
  return (
    <div className="app">
      <TopBar title="Orders to Ship" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm">These orders are waiting for their pair. An order leaves this list when its pair is scanned out on Scan Out, or when it is cancelled. If an order was cancelled, press <b>Cancelled order</b> on its line.</p>
        <OrdersToShipList onSignOut={onSignOut} />
      </div>
    </div>
  );
}
