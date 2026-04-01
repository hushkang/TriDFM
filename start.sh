#!/bin/bash
echo "🚀 启动 TriDFM 3D打印工厂管理平台..."
echo ""

# 启动后端
echo "📦 启动后端服务 (端口 5389)..."
cd "$(dirname "$0")/backend" && npm run dev &
BACKEND_PID=$!
echo "后端 PID: $BACKEND_PID"

sleep 2

# 启动前端
echo ""
echo "🌐 启动前端服务 (端口 5388)..."
cd "$(dirname "$0")/frontend" && npm run dev &
FRONTEND_PID=$!
echo "前端 PID: $FRONTEND_PID"

echo ""
echo "✅ 启动完成!"
echo "   前端地址: http://localhost:5388"
echo "   后端地址: http://localhost:5389"
echo "   默认账号: admin / admin123"
echo ""
echo "按 Ctrl+C 停止服务..."

wait $BACKEND_PID $FRONTEND_PID
