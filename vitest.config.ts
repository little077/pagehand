import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.test.ts'],
    // happy-dom 每个测试文件一个环境，进程占用随文件数增长；本机可用内存有限，串行跑最稳。
    maxWorkers: 1,
  },
});
