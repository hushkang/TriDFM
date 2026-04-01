import React, { useEffect, useState } from 'react';
import { Tabs, Badge } from 'antd';
import InventoryOverview from './InventoryOverview';
import InventoryList from './InventoryList';
import InventoryTransactions from './InventoryTransactions';
import PurchaseOrders from './PurchaseOrders';

export default function Inventory() {
  const [lowStockCount, setLowStockCount] = useState(0);

  // 低库存数量由 Overview 子组件上报
  return (
    <Tabs
      type="card"
      items={[
        {
          key: 'overview',
          label: '库存总览',
          children: <InventoryOverview onLowStock={setLowStockCount} />,
        },
        {
          key: 'product',
          label: '成品库存',
          children: <InventoryList type="product" />,
        },
        {
          key: 'consumable',
          label: '耗材库存',
          children: <InventoryList type="consumable" />,
        },
        {
          key: 'component',
          label: '配件库存',
          children: <InventoryList type="component" />,
        },
        {
          key: 'material',
          label: '物料库存',
          children: <InventoryList type="material" />,
        },
        {
          key: 'transactions',
          label: '出入库记录',
          children: <InventoryTransactions />,
        },
        {
          key: 'purchase',
          label: (
            <Badge count={lowStockCount} size="small" offset={[6, -2]}>
              采购管理
            </Badge>
          ),
          children: <PurchaseOrders />,
        },
      ]}
    />
  );
}
