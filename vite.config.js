import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: '/pc/' 是硬要求 —— 本站与天气站共用同一台服务器的 80 端口，
// 天气站占用 `/`，本站挂在 `/pc/` 子路径下。
// 开发期访问地址因此是 http://localhost:5173/pc/ ，直接访问根路径会 404（预期行为）。
export default defineConfig({
  base: '/pc/',
  plugins: [react()],
  server: {
    host: true,
    port: 5174,
    // 静态数据放在 public/data 下，dev 时也想拿到最新快照就别让浏览器缓存
    headers: { 'Cache-Control': 'no-store' },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // echarts 单独成块：主包只有业务代码，首屏 JS 体积可控
        manualChunks(id) {
          if (id.includes('node_modules/echarts') || id.includes('node_modules/zrender')) {
            return 'echarts';
          }
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
            return 'react';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    // src 是应用代码；scripts/lib 是抓取脚本的纯函数层（涨跌计算 / specs 映射 / 品牌推断），
    // 这两处都要跑单测 —— 后者是「改错就静默产出错数据」的高风险区，不能只靠肉眼
    include: ['src/**/*.test.js', 'scripts/**/*.test.js'],
    // 组件测试用 jsdom（文件头 @vitest-environment jsdom 声明），
    // 这份 setup 只负责在每例结束后卸载 DOM，避免多次 render 互相污染
    setupFiles: ['./src/test-setup.js'],
    reporters: 'default',
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,jsx}'],
      exclude: ['src/**/*.test.js', 'src/main.jsx', 'src/test-setup.js'],
      reporter: ['text'],
    },
  },
});
