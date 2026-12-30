// Orders to Ship (docs/context/order-ledger.md) — Home → Sell & Ship. Warehouse + admin.
// The list of orders waiting for a pair, and where the floor says "this order was cancelled".
// Scanning pairs out stays on Scan Out; this page changes no pair.
import React, { useState } from 'react';
import { TopBar } from '../components/common.jsx';
import { OrdersToShipList } from '../components/OrdersToShipList.jsx';
import { isAdminRole } from '../lib/constants.js';
import { PageGuide } from '../components/PageGuide.jsx';
import { ordersToShipHelpFor, ordersToShipHelpKey, ordersToShipTourFor } from '../lib/help/ordersToShip.js';

export function OrdersToShip({ user, onHome, onSignOut }) {
  const admin = isAdminRole(user?.role);
  const [guide, setGuide] = useState({});     // what the list shows, for the "?" guide
  return (
    <div className="app">
      <TopBar title="Orders to Ship" onHome={onHome} onSignOut={onSignOut} />
      <div className="card">
        <p className="muted sm" data-guide="ots-intro">These orders are waiting for their pair. An order leaves this list when its pair is scanned out on Scan Out, or when it is cancelled. If an order was cancelled, press <b>Cancelled order</b> on its line.</p>
        <OrdersToShipList onSignOut={onSignOut} onGuide={setGuide} />
      </div>
      {/* The "?" guide (docs/context/page-guide.md). One help object per reader: warehouse / admin. */}
      <PageGuide name="Orders to Ship" help={ordersToShipHelpFor(admin)} tour={ordersToShipTourFor(admin)} helpKey={ordersToShipHelpKey(guide)} />
    </div>
  );
}
