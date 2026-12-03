import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// 应用入口：挂载根组件
const container = document.getElementById('root');

if (!container) {
  throw new Error('未找到根节点 #root，请检查 index.html');
}

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
