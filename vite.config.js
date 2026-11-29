import { defineConfig } from 'vite';
export default defineConfig({base:'./',server:{host:'127.0.0.1',port:5173,strictPort:true,watch:{ignored:['**/src-tauri/**','**/release/**','**/Tauri rewrite/**']}},build:{target:'es2022',rollupOptions:{input:{main:'index.html',export:'export.html'}}}});
