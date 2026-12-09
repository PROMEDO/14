/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import type { OrderAlertDetail } from '../utils/orderBell';
import '../styles/order-alerts.css';

/**
 * In-dashboard card for a new order of the menu that is on screen.
 * Fed by the `menuplus_order_alert` event from checkAndNotifyPendingOrders.
 */
export const OrderArrivalPopup: React.FC = () => {
  const [alert, setAlert] = useState<OrderAlertDetail | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onAlert = (event: Event) => {
      const detail = (event as CustomEvent<OrderAlertDetail>).detail;
      if (!detail) return;
      setAlert(detail);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => setAlert(null), 15_000);
    };
    window.addEventListener('menuplus_order_alert', onAlert);
    return () => {
      window.removeEventListener('menuplus_order_alert', onAlert);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  if (!alert) return null;

  const openOrder = () => {
    window.dispatchEvent(
      new CustomEvent('menuplus_open_orders', { detail: { rid: alert.rid, url: alert.url } })
    );
    setAlert(null);
  };

  return (
    <div className="mp-order-alert" role="alert" aria-live="assertive">
      <button type="button" className="mp-order-alert-main" onClick={openOrder}>
        <span className="mp-order-alert-ico">
          <BellRing size={20} />
        </span>
        <span className="mp-order-alert-text">
          <strong>{alert.title.replace(/^🔔\s*/, '')}</strong>
          {alert.body && <small>{alert.body}</small>}
        </span>
        <span className="mp-order-alert-cta">{alert.count > 1 ? 'عرض الطلبات' : 'عرض الطلب'}</span>
      </button>
      <button type="button" className="mp-order-alert-close" aria-label="إغلاق" onClick={() => setAlert(null)}>
        <X size={16} />
      </button>
    </div>
  );
};

export default OrderArrivalPopup;
