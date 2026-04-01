import React from 'react';
import { Tabs } from 'antd';
import TaskScheduler from './TaskScheduler';
import GanttChart from './GanttChart';

export default function Production() {
  return (
    <Tabs
      items={[
        { key: 'tasks', label: '任务调度', children: <TaskScheduler /> },
        { key: 'gantt', label: '甘特图',   children: <GanttChart /> },
      ]}
    />
  );
}
