
let __unconfig_data;
let __unconfig_stub = function (data = {}) { __unconfig_data = data };
__unconfig_stub.default = (data = {}) => { __unconfig_data = data };
import { defineConfig } from 'vite'

// https://vitejs.dev/config/
const __unconfig_default =  defineConfig({
  plugins: [],
  server: {
    host: true,
    port: 5090,
    proxy: {
      '/TTB': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/TTB/, '')
      }
    }

  }
})

if (typeof __unconfig_default === "function") __unconfig_default(...[{"command":"serve","mode":"development"}]);export default __unconfig_data;